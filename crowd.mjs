import {createHash,randomBytes} from 'node:crypto'
import {mkdirSync,readFileSync,existsSync,chmodSync} from 'node:fs'
import {join} from 'node:path'
import {isIP} from 'node:net'
import {DatabaseSync} from 'node:sqlite'
import {portraitFor} from './catalogue.mjs'
import {messageLimit} from './public/speech.mjs'

function canonical(address){
  const family=isIP(address)
  if(family===4)return address
  if(family!==6)throw Error('Missing or invalid peer address')
  const ip=new URL('http://['+address+']/').hostname.slice(1,-1)
  if(!ip.startsWith('::ffff:'))return ip
  return ip.slice(7).split(':').flatMap(part=>{
    const n=parseInt(part,16)
    return [n>>8,n&255]
  }).join('.')
}

export function openCrowd(dir,portraits){
  const portraitKey=id=>portraitFor(portraits,id).key
  const byKey=new Map(portraits.map(p=>[p.key,p]))
  const byIndex=new Map(portraits.map(p=>[p.index,p]))
  function resolve(key,id){
    if(byKey.has(key))return byKey.get(key)
    const match=/^rosette:(\d+):(\d+)$/.exec(key)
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
  let salt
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
      CREATE TABLE IF NOT EXISTS fan_seeds (
        id INTEGER PRIMARY KEY REFERENCES claims(id),
        seed INTEGER NOT NULL CHECK(seed BETWEEN 0 AND 4294967295)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS progress (
        id INTEGER PRIMARY KEY REFERENCES claims(id),
        state TEXT NOT NULL CHECK(json_valid(state))
      ) STRICT;
      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY REFERENCES claims(id),
        text TEXT NOT NULL CHECK(length(text) BETWEEN 1 AND ${messageLimit})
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
        rows.forEach((key,i)=>insert.run(i+1,key,portraitKey(i+1)))
      }
      // Never silently remap a claimed character when artwork is added.
      let expected=1
      for(const {id,portrait} of db.prepare('SELECT id,portrait FROM claims ORDER BY id').iterate()){
        if(id!==expected++||(!resolve(portrait,id).decoration&&portrait!==portraitKey(id)))throw Error('Restore the original claimed portraits')
      }
    })
  }catch(error){db.close();throw error}
  const lookup=db.prepare('SELECT id FROM claims WHERE fingerprint=?')
  const face=db.prepare('SELECT portrait FROM claims WHERE id=?')
  const seed=db.prepare('SELECT seed FROM fan_seeds WHERE id=?')
  const progress=db.prepare('SELECT state FROM progress WHERE id=?')
  const message=db.prepare('SELECT text FROM messages WHERE id=?')
  const nearby=db.prepare('SELECT id,text FROM messages WHERE id IN (SELECT value FROM json_each(?))')
  const say=db.prepare('INSERT INTO messages VALUES (?,?) ON CONFLICT(id) DO UPDATE SET text=excluded.text')
  const clear=db.prepare('DELETE FROM messages WHERE id=?')
  const save=db.prepare(`INSERT INTO progress VALUES (?,?)
    ON CONFLICT(id) DO UPDATE SET state=excluded.state`)
  const count=db.prepare('SELECT coalesce(max(id),0) AS total FROM claims')
  const insert=db.prepare('INSERT INTO claims VALUES (?,?,?)')
  const adopt=db.prepare('UPDATE claims SET fingerprint=? WHERE id=?')
  const fingerprint=value=>createHash('sha256').update(salt+'|'+value).digest('hex')
  return {
    get total(){return count.get().total},
    portrait(id){
      const row=face.get(id)
      return row&&resolve(row.portrait,id)
    },
    fanSeed(id){return seed.get(id)?.seed},
    message(id){return message.get(id)?.text??''},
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
    join(address,cookie){
      if(/^[a-f0-9]{64}$/.test(cookie)){
        const previous=lookup.get(fingerprint('browser:'+cookie))
        if(previous)return {id:previous.id,cookie}
      }
      // Only a pre-upgrade claim can match an address. Replace its old
      // fingerprint once, so another browser on the same Wi-Fi gets its own seat.
      const legacy=fingerprint(canonical(address))
      cookie=randomBytes(32).toString('hex')
      const key=fingerprint('browser:'+cookie)
      const id=transaction(()=>{
        const existing=lookup.get(legacy)
        if(existing){
          adopt.run(key,existing.id)
          return existing.id
        }
        const next=count.get().total+1
        insert.run(next,key,portraitKey(next))
        return next
      })
      return {id,cookie}
    }
  }
}
