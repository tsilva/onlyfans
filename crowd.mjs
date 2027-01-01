import {ownerCookies} from './identity.mjs'
import {createHash,randomBytes} from 'node:crypto'
import {mkdirSync,readFileSync,existsSync,chmodSync} from 'node:fs'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {portraitFor} from './catalogue.mjs'
import {messageLimit} from './public/speech.mjs'
import {discoveryOrder} from './roster.mjs'

export function openCrowd(dir,portraits,schedule){
  const byKey=new Map(portraits.map(p=>[p.key,p]))
  const byIndex=new Map(portraits.map(p=>[p.index,p]))
  function resolve(key,id){
    if(byKey.has(key))return byKey.get(key)
    const match=/^[a-z]+:(\d+):(\d+)$/.exec(key)
    const face=match&&Number(match[1])===id&&byIndex.get(Number(match[2]))
    if(face)return {...face,decoration:true}
    throw Error('Restore the original claimed portraits')
  }
  mkdirSync(dir,{recursive:true,mode:0o700})
  const file=join(dir,'claims.sqlite')
  const db=new DatabaseSync(file)
  chmodSync(file,0o600)
  db.exec('PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL')
  function transaction(fn){
    db.exec('BEGIN IMMEDIATE')
    try{
      const result=fn()
      db.exec('COMMIT')
      return result
    }catch(error){
      if(db.isTransaction)db.exec('ROLLBACK')
      throw error
    }
  }
  let salt,active
  try{
    transaction(()=>{
      db.exec(`CREATE TABLE IF NOT EXISTS registry (
        singleton INTEGER PRIMARY KEY CHECK(singleton=1), salt TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS claims (
        id INTEGER PRIMARY KEY CHECK(id>0),
        fingerprint TEXT UNIQUE NOT NULL,
        portrait TEXT UNIQUE NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS applicants (
        fingerprint TEXT PRIMARY KEY, seed INTEGER NOT NULL,
        state TEXT NOT NULL CHECK(json_valid(state))
      ) STRICT;
      CREATE TABLE IF NOT EXISTS devices (
        digest TEXT PRIMARY KEY, fan INTEGER UNIQUE NOT NULL REFERENCES claims(id),
        unread INTEGER NOT NULL DEFAULT 1
      ) STRICT;
      CREATE TABLE IF NOT EXISTS roster (
        slot INTEGER PRIMARY KEY, portrait TEXT UNIQUE NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS fan_seeds (
        id INTEGER PRIMARY KEY REFERENCES claims(id),
        seed INTEGER NOT NULL CHECK(seed BETWEEN 0 AND 4294967295)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS progress (
        id INTEGER PRIMARY KEY REFERENCES claims(id),
        state TEXT NOT NULL CHECK(json_valid(state))
      ) STRICT;
      CREATE TABLE IF NOT EXISTS interactions (
        id INTEGER REFERENCES claims(id), item TEXT, step INTEGER NOT NULL,
        PRIMARY KEY(id,item)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY REFERENCES claims(id),
        text TEXT NOT NULL CHECK(length(text) BETWEEN 1 AND ${messageLimit})
      ) STRICT;
      CREATE TABLE IF NOT EXISTS usernames (
        id INTEGER PRIMARY KEY REFERENCES claims(id),
        username TEXT NOT NULL UNIQUE COLLATE NOCASE
      ) STRICT;
      CREATE TRIGGER IF NOT EXISTS seed_new_fan AFTER INSERT ON claims
      BEGIN
        INSERT INTO fan_seeds (id,seed) VALUES (NEW.id,random() & 4294967295);
      END;
      -- Give pre-existing characters a seed once, without changing their claims.
      INSERT INTO fan_seeds (id,seed)
        SELECT id,random() & 4294967295 FROM claims
        WHERE id NOT IN (SELECT id FROM fan_seeds);`)
      const existing=db.prepare('SELECT salt FROM registry').get()
      if(existing)salt=existing.salt
      else{
        // Import the original append-only register once, keeping its salt and order.
        const legacy=join(dir,'fans.txt')
        const rows=existsSync(legacy)?readFileSync(legacy,'utf8').trimEnd().split(/\r?\n/):[randomBytes(32).toString('hex')]
        if(!rows.every(s=>/^[0-9a-f]{64}$/.test(s)))throw Error('Invalid crowd file')
        salt=rows.shift()
        db.prepare('INSERT INTO registry VALUES (1,?)').run(salt)
        const insert=db.prepare('INSERT INTO claims VALUES (?,?,?)')
        rows.forEach((key,i)=>insert.run(i+1,key,portraitFor(portraits,i+1).key))
      }
      // Keep the revealed prefix fixed, even if a later catalogue adds
      // grouped portraits. Additional copies don't consume new roster slots.
      const pinned=db.prepare('SELECT portrait FROM roster ORDER BY slot').all().map(row=>row.portrait)
      if(pinned.some(key=>!byKey.has(key)))throw Error('Restore the original roster')
      const claimed=[]
      let expected=1
      for(const {id,portrait} of db.prepare('SELECT id,portrait FROM claims ORDER BY id').iterate()){
        if(id!==expected++)throw Error('Restore the original claimed portraits')
        const face=resolve(portrait,id)
        if(face.decoration)continue
        if(pinned.length&&pinned[claimed.length]!==portrait)throw Error('Restore the original roster')
        claimed.push(face)
      }
      active=schedule===undefined&&pinned.length===portraits.length
        ?pinned.map(key=>byKey.get(key)):discoveryOrder(portraits,schedule,claimed)
      if(pinned.length!==active.length||active.some((p,i)=>p.key!==pinned[i])){
        const keep=pinned.length?claimed.length:0
        db.prepare('DELETE FROM roster WHERE slot>?').run(keep)
        const append=db.prepare('INSERT INTO roster (portrait) VALUES (?)')
        for(const face of active.slice(keep))append.run(face.key)
      }
    })
  }catch(error){db.close();throw error}
  const lookup=db.prepare('SELECT id FROM claims WHERE fingerprint=?')
  const advance=db.prepare(`INSERT INTO interactions(id,item,step) VALUES (?,?,0)
    ON CONFLICT(id,item) DO UPDATE SET step=min(step+1,?) RETURNING step`)
  const current=db.prepare('SELECT step FROM interactions WHERE id=? AND item=?')
  const reach=db.prepare(`INSERT INTO interactions(id,item,step) VALUES (?,?,?)
    ON CONFLICT(id,item) DO UPDATE SET step=max(step,excluded.step) RETURNING step`)
  const face=db.prepare('SELECT portrait FROM claims WHERE id=?')
  const seed=db.prepare('SELECT seed FROM fan_seeds WHERE id=?')
  const progress=db.prepare('SELECT state FROM progress WHERE id=?')
  const message=db.prepare('SELECT text FROM messages WHERE id=?')
  const username=db.prepare('SELECT username FROM usernames WHERE id=?')
  const rename=db.prepare(`INSERT INTO usernames VALUES (?,?)
    ON CONFLICT(id) DO UPDATE SET username=excluded.username`)
  const reset=db.prepare('DELETE FROM usernames WHERE id=?')
  const names=db.prepare('SELECT id,username FROM usernames WHERE id IN (SELECT value FROM json_each(?))')
  const nearby=db.prepare(`SELECT id,coalesce(text,'') AS text,coalesce(username,'') AS username
    FROM claims LEFT JOIN messages USING(id) LEFT JOIN usernames USING(id)
    WHERE id IN (SELECT value FROM json_each(?)) AND (text IS NOT NULL OR username IS NOT NULL)`)
  const say=db.prepare('INSERT INTO messages VALUES (?,?) ON CONFLICT(id) DO UPDATE SET text=excluded.text')
  const clear=db.prepare('DELETE FROM messages WHERE id=?')
  const save=db.prepare(`INSERT INTO progress VALUES (?,?)
    ON CONFLICT(id) DO UPDATE SET state=excluded.state`)
  const count=db.prepare('SELECT coalesce(max(id),0) AS total FROM claims')
  const insert=db.prepare('INSERT INTO claims VALUES (?,?,?)')
  const firstFree=db.prepare(`SELECT roster.portrait FROM roster LEFT JOIN claims USING(portrait)
    WHERE claims.id IS NULL ORDER BY slot LIMIT 1`)
  const revealed=db.prepare('SELECT id FROM roster JOIN claims USING(portrait) ORDER BY slot')
  const candidate=db.prepare('SELECT seed,state FROM applicants WHERE fingerprint=?')
  const draft=db.prepare(`INSERT INTO applicants VALUES (?,?,?)
    ON CONFLICT(fingerprint) DO UPDATE SET state=excluded.state`)
  const clearDraft=db.prepare('DELETE FROM applicants WHERE fingerprint=?')
  const used=db.prepare('SELECT fingerprint FROM devices JOIN claims ON claims.id=devices.fan WHERE digest=?')
  const mark=db.prepare('INSERT INTO devices(digest,fan) VALUES (?,?)')
  const updateSeed=db.prepare('UPDATE fan_seeds SET seed=? WHERE id=?')
  const unread=db.prepare('SELECT unread FROM devices WHERE fan=?')
  const acknowledge=db.prepare('UPDATE devices SET unread=0 WHERE fan=?')
  const fingerprint=value=>createHash('sha256').update(salt+'|'+value).digest('hex')
  const cookies=ownerCookies(salt,cookie=>fingerprint('browser:'+cookie))
  return {
    ownerKey:cookies.resolve,
    get size(){return active.length},
    preview(id){return portraitFor(active,id)},
    get total(){return count.get().total},
    assigned(cookie){
      const owner=lookup.get(cookies.resolve(cookie)??null)
      return owner&&{...this.portrait(owner.id),id:owner.id}
    },
    interact(cookie,item,last){
      const owner=lookup.get(cookies.resolve(cookie)??null)
      return advance.get(owner.id,item,last).step
    },
    milestone(cookie,item,step){
      const owner=lookup.get(cookies.resolve(cookie)??null)
      if(!owner)return 0
      return step===undefined?current.get(owner.id,item)?.step??0:reach.get(owner.id,item,step).step
    },
    portrait(id){
      const row=face.get(id)
      return row&&resolve(row.portrait,id)
    },
    fanSeed(id){return seed.get(id)?.seed},
    message(id){return message.get(id)?.text??''},
    username(id){return username.get(id)?.username??''},
    usernames(ids){return Object.fromEntries(names.all(JSON.stringify(ids)).map(row=>[row.id,row.username]))},
    setUsername(id,name){
      try{
        if(name)rename.run(id,name)
        else reset.run(id)
        return true
      }catch(error){
        if(error.errcode===2067)return false // SQLITE_CONSTRAINT_UNIQUE
        throw error
      }
    },
    messages(ids){return nearby.all(JSON.stringify(ids))},
    setMessage(id,text){
      if(text)say.run(id,text)
      else clear.run(id)
    },
    progress(id){
      const row=progress.get(id)
      return row&&JSON.parse(row.state)
    },
    saveProgress(id,state){save.run(id,JSON.stringify(state))},
    close(){db.close()},
    roster(){return revealed.all().map(row=>row.id)},
    unread(id){return Boolean(unread.get(id)?.unread)},
    acknowledge(id){acknowledge.run(id)},
    restoreDevice(device){
      const match=used.get(fingerprint('device:'+device))
      if(match)return cookies.issue(match.fingerprint)
    },
    visit(cookie){
      const key=cookies.resolve(cookie)
      if(key){
        const owner=lookup.get(key)
        if(owner)return {cookie,id:owner.id,seed:this.fanSeed(owner.id),state:this.progress(owner.id)}
        const pending=candidate.get(key)
        if(pending)return {cookie,id:0,seed:pending.seed,state:JSON.parse(pending.state)}
      }
      cookie=randomBytes(32).toString('hex')
      return {id:0,cookie,seed:randomBytes(4).readUInt32LE()}
    },
    saveApplicant(cookie,seed,state){
      draft.run(fingerprint('browser:'+cookie),seed,JSON.stringify(state))
    },
    assign(cookie,seed,state,device){
      const key=fingerprint('browser:'+cookie)
      const digest=fingerprint('device:'+device)
      return transaction(()=>{
        const previous=lookup.get(key)
        if(previous)return previous.id
        if(used.get(digest))return null
        const id=count.get().total+1
        const portrait=firstFree.get()?.portrait??portraitFor(active,id).key
        insert.run(id,key,portrait)
        updateSeed.run(seed,id)
        mark.run(digest,id)
        save.run(id,JSON.stringify(state))
        clearDraft.run(key)
        return id
      })
    }
  }
}
