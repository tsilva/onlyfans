import {randomBytes,createHmac} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {discoveryOrder} from '../roster.mjs'

export const sessionLifetime=120000

// Lock before computing the token balance so parallel image requests and
// game transitions cannot spend the same credit or overwrite each other.
// Only stream/control transitions advance play or renew the session.
export async function readContent(pool,owner,sid,now,{media,portrait,roster,portraits,collection}){
  const {rows}=await pool.query(`WITH visitor AS (
    SELECT owner, greatest($3::bigint,(session->>'updated')::bigint) AS stamp,
      least(120,(session->>'credits')::numeric+
        greatest(0,$3::bigint-(session->>'updated')::bigint)/50.0) AS balance
    FROM fan_game.players
    WHERE owner=$1 AND session#>>'{live,sid}'=$2 AND session#>>'{live,version}'='2'
      AND (session->>'last')::bigint >= $3::bigint-$4::bigint
    FOR UPDATE
  ), charged AS (
    UPDATE fan_game.players p SET session=p.session ||
      jsonb_build_object('credits',v.balance-$8::int,'updated',v.stamp)
    FROM visitor v WHERE p.owner=v.owner AND v.balance>=$8::int
    RETURNING p.session#>'{live,assets}' AS assets, p.progress->'messageOffset' AS offset_read,
      p.progress->'priorityAt' AS priority_at,
      CASE WHEN $10::boolean THEN p.session#>'{live,collection}' END AS collection
  )
  SELECT c.assets IS NOT NULL AS allowed,
    c.offset_read AS "messageOffset", c.priority_at AS "priorityAt", c.collection,
    CASE WHEN $5::text IS NOT NULL THEN
      (SELECT entry->>1 FROM jsonb_array_elements(c.assets) entry WHERE entry->>0=$5) END AS media,
    CASE WHEN $6::int IS NOT NULL AND c.assets IS NOT NULL THEN
      (SELECT json_build_object('portrait',portrait,'slot',slot) FROM fan_game.claims WHERE id=$6) END AS face,
    CASE WHEN $9::int[] IS NOT NULL AND c.assets IS NOT NULL THEN
      (SELECT json_agg(json_build_object('id',id,'portrait',portrait,'slot',slot))
        FROM fan_game.claims WHERE id=ANY($9::int[])) END AS faces,
    CASE WHEN $7::boolean AND c.assets IS NOT NULL THEN
      ARRAY(SELECT id FROM fan_game.claims WHERE slot IS NOT NULL ORDER BY slot) END AS ids,
    CASE WHEN $7::boolean AND c.assets IS NOT NULL THEN
      (SELECT json_object_agg(id,username) FROM fan_game.usernames JOIN fan_game.claims USING(id)
        WHERE slot IS NOT NULL) END AS usernames
  FROM visitor LEFT JOIN charged c ON true`,[owner,sid,now,sessionLifetime,media,portrait,roster,portraits?.length??1,portraits,Boolean(roster||collection)])
  return rows[0]
}

// Renew only a solitary, paused, event-free channel. PostgreSQL rechecks
// the predicates on concurrent updates, so a resume, replacement or queued
// event sends this pulse through the normal locked transition instead.
export async function renewPaused(pool,owner,sid,channel,now,lease){
  const {rowCount}=await pool.query(`UPDATE fan_game.players
    SET session=jsonb_set(jsonb_set(session,'{last}',to_jsonb($4::bigint)),
      ARRAY['tabs',$3::text,'until'],to_jsonb($4::bigint+$5::bigint))
    WHERE owner=$1 AND session#>>'{live,sid}'=$2 AND session#>>'{live,version}'='2'
      AND (session->>'last')::bigint BETWEEN $4::bigint-$6::bigint AND $4::bigint
      AND (session->'tabs')-$3::text='{}'::jsonb
      AND session->'tabs'->$3::text @> '{"visible":false,"blowing":false}'
      AND session->'tabs'->$3::text->'events'='{}'::jsonb
      AND (session->'tabs'->$3::text->>'until')::bigint >= $4::bigint`,
    [owner,sid,channel,now,lease,sessionLifetime])
  return rowCount===1
}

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
  // Bootstrap missing tables under the allocation lock.
  const installed="to_regclass('fan_game.usernames') IS NOT NULL AND to_regclass('fan_game.interactions') IS NOT NULL"
  const snapshot=()=>pool.query(`SELECT salt,slot,portrait,${installed} AS installed
    FROM fan_game.registry
    LEFT JOIN fan_game.claims ON slot IS NOT NULL ORDER BY slot`)
  let result=await snapshot().catch(error=>{
    if(error.code!=='42P01')throw error
  })
  if(!result?.rows[0]?.installed){
    const schema=await readFile(new URL('./schema.sql',import.meta.url),'utf8')
    await transaction(pool,async db=>{
      await db.query('SELECT pg_advisory_xact_lock(86421893)')
      if(!(await db.query('SELECT '+installed+' AS installed')).rows[0].installed)
        await db.query(schema)
    })
    result=await snapshot()
  }
  const {rows}=result
  const {salt}=rows[0]
  const digest=(kind,value)=>createHmac('sha256',salt).update(kind+'|'+value).digest('hex')
  const byKey=new Map(data.portraits.map(p=>[p.key,p]))
  const pinned=rows.filter(row=>row.slot!==null)
  const order=discoveryOrder(data.portraits,data.roster,pinned.map(({slot,portrait},i)=>{
    if(slot!==i+1||!byKey.has(portrait))throw Error('Restore the original register')
    return byKey.get(portrait)
  }))
  return {digest,byKey,order}
}

export async function admit(db,bucket,owner,now){
  // A fresh document has no Last-Event-ID. Only a live session for the
  // cookie's owner can rejoin without consuming a new admission.
  const result=await db.query(`INSERT INTO fan_game.limits AS l
    SELECT $1,now()+interval '1 minute',1
    WHERE NOT EXISTS (SELECT FROM fan_game.players WHERE owner=$2
      AND (session->>'last')::bigint >= $3::bigint)
    ON CONFLICT (bucket) DO UPDATE SET
      hits=CASE WHEN l.expires<=now() THEN 1 ELSE l.hits+1 END,
      expires=CASE WHEN l.expires<=now() THEN excluded.expires ELSE l.expires END
    RETURNING hits`,[bucket,owner,now-sessionLifetime])
  if(!result.rowCount)return true
  if(result.rows[0].hits===1){
    await db.query(`WITH expired AS (DELETE FROM fan_game.limits WHERE expires<now())
      DELETE FROM fan_game.players p WHERE touched<now()-interval '1 day'
      AND progress='{}' AND NOT EXISTS (SELECT FROM fan_game.claims c WHERE c.owner=p.owner)`)
  }
  return result.rows[0].hits<=12
}

export async function player(db,owner,create,pulseChannel,lastCount){
  if(create)await db.query('INSERT INTO fan_game.players(owner,seed) VALUES ($1,$2) ON CONFLICT DO NOTHING',
    [owner,randomBytes(4).readUInt32LE()])
  // Wait for this player's previous transition before reading their claim.
  const row=(await db.query('SELECT * FROM fan_game.players WHERE owner=$1 FOR UPDATE',[owner])).rows[0]
  if(!row)return
  if(create||pulseChannel){
    const ids=row.session?.tabs[pulseChannel]?.nearby??[]
    // Take the register and count from the same snapshot. Quiet heartbeats
    // only need the indexed count, even for a large register.
    const {rows:[current]}=await db.query(`SELECT total,
      CASE WHEN total IS DISTINCT FROM $3::int THEN
        ARRAY(SELECT id FROM fan_game.claims WHERE slot IS NOT NULL ORDER BY slot) END AS roster,
      (SELECT json_agg(json_build_object('id',id,'text',message,'username',coalesce(username,'')) ORDER BY id)
        FROM fan_game.claims LEFT JOIN fan_game.usernames USING(id)
        WHERE id=ANY($2::int[]) AND (message<>'' OR username IS NOT NULL)) AS nearby,
      (SELECT row_to_json(c) FROM (SELECT id,unread,message,coalesce(username,'') AS username
        FROM fan_game.claims LEFT JOIN fan_game.usernames USING(id) WHERE owner=$1) c) AS claim
      FROM (SELECT coalesce(max(id),0) AS total FROM fan_game.claims) population`,
      [owner,ids,lastCount])
    return {id:0,message:'',username:'',...row,...current.claim,total:current.total,roster:current.roster,nearby:current.nearby??[]}
  }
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
