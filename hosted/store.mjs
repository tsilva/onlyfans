import {randomBytes,createHmac} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {discoveryOrder} from '../roster.mjs'

export async function transaction(pool,work){
  const db=await pool.connect()
  try{
    await db.query('BEGIN')
    const result=await work(db)
    await db.query('COMMIT')
    return result
  }catch(error){
    await db.query('ROLLBACK').catch(()=>{})
    throw error
  }finally{db.release()}
}

export async function prepare(pool,data){
  const schema=await readFile(new URL('./schema.sql',import.meta.url),'utf8')
  return transaction(pool,async db=>{
    // Serialize first boot and allocation, including concurrent cold starts.
    await db.query('SELECT pg_advisory_xact_lock(86421893)')
    if(!(await db.query("SELECT to_regclass('fan_game.registry') AS installed")).rows[0].installed)
      await db.query(schema)
    const {salt}=(await db.query('SELECT salt FROM fan_game.registry')).rows[0]
    const digest=(kind,value)=>createHmac('sha256',salt).update(kind+'|'+value).digest('hex')
    const byKey=new Map(data.portraits.map(p=>[p.key,p]))
    const pinned=(await db.query('SELECT slot,portrait FROM fan_game.claims WHERE slot IS NOT NULL ORDER BY slot')).rows
    const order=discoveryOrder(data.portraits,data.roster,pinned.map(({slot,portrait},i)=>{
      if(slot!==i+1||!byKey.has(portrait))throw Error('Restore the original register')
      return byKey.get(portrait)
    }))
    return {digest,byKey,order}
  })
}

export async function admit(db,bucket){
  const result=await db.query(`INSERT INTO fan_game.limits AS l VALUES ($1,now()+interval '1 minute',1)
    ON CONFLICT (bucket) DO UPDATE SET
      hits=CASE WHEN l.expires<=now() THEN 1 ELSE l.hits+1 END,
      expires=CASE WHEN l.expires<=now() THEN excluded.expires ELSE l.expires END
    RETURNING hits`,[bucket])
  if(result.rows[0].hits===1){
    await db.query('DELETE FROM fan_game.limits WHERE expires<now()')
    await db.query(`DELETE FROM fan_game.players p WHERE touched<now()-interval '1 day'
      AND progress='{}' AND NOT EXISTS (SELECT FROM fan_game.claims c WHERE c.owner=p.owner)`)
  }
  return result.rows[0].hits<=12
}

export async function player(db,owner,create){
  if(create)await db.query('INSERT INTO fan_game.players(owner,seed) VALUES ($1,$2) ON CONFLICT DO NOTHING',
    [owner,randomBytes(4).readUInt32LE()])
  // Wait for this player's previous transition before reading their claim.
  const row=(await db.query('SELECT * FROM fan_game.players WHERE owner=$1 FOR UPDATE',[owner])).rows[0]
  if(!row)return
  const claim=(await db.query('SELECT id,unread,message FROM fan_game.claims WHERE owner=$1',[owner])).rows[0]
  return {id:0,message:'',...row,...claim}
}

export async function allocate(db,store,owner,device){
  await db.query('SELECT pg_advisory_xact_lock(86421893)')
  const {total,slots}=(await db.query(`SELECT coalesce(max(id),0) AS total,
    coalesce(max(slot),0) AS slots FROM fan_game.claims`)).rows[0]
  const id=total+1,slot=slots<store.order.length?slots+1:null
  const portrait=store.order[slot===null?total%store.order.length:slot-1]
  const result=await db.query(`INSERT INTO fan_game.claims(id,owner,device,slot,portrait)
    VALUES ($1,$2,$3,$4,$5) ON CONFLICT (device) DO NOTHING RETURNING id`,
    [id,owner,store.digest('device',device),slot,portrait.key])
  return result.rows[0]?.id??null
}
