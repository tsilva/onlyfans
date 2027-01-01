import {AwsClient} from 'aws4fetch'
import {createHash} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import {checkArt,validate} from './catalogue.mjs'

const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const hash=/^[a-f0-9]{64}$/
const active='catalogue/current.json'

// Separate read-only runtime and publisher bindings. Never sign arbitrary URLs.
export function r2(env,writer=false,send=fetch){
  const account=env.R2_ACCOUNT_ID,bucket=env.R2_PRIVATE_BUCKET
  const prefix=writer?'R2_PUBLISH_':'R2_READ_'
  const accessKeyId=env[prefix+'ACCESS_KEY_ID'],secretAccessKey=env[prefix+'SECRET_ACCESS_KEY']
  if(!/^[a-f0-9]{32}$/.test(account)||!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)||
    !accessKeyId||!secretAccessKey)throw Error('Missing private R2 configuration')
  const client=new AwsClient({accessKeyId,secretAccessKey,service:'s3',region:'auto'})
  const base='https://'+account+'.r2.cloudflarestorage.com/'+bucket+'/'
  return async (key,body,etag)=>{
    if(key!==active&&!/^catalogue\/objects\/[a-f0-9]{64}$/.test(key))throw Error('Invalid object')
    if(body&&!writer)throw Error('Read-only client')
    const headers=body?{'cache-control':'private, no-store',
      'x-amz-content-sha256':digest(body),...(etag?{'if-match':etag}:{'if-none-match':'*'})}:etag?{'if-none-match':etag}:{}
    const request=await client.sign(base+key,{method:body?'PUT':'GET',headers,body,
      redirect:'error',signal:AbortSignal.timeout(20000)})
    const response=await send(request)
    if(!body&&etag&&response.status===304)return {unchanged:true}
    if(!body&&response.status===404)return null
    if(!response.ok)throw Error('Private R2 request failed ('+response.status+')')
    return {bytes:Buffer.from(await response.arrayBuffer()),etag:response.headers.get('etag')}
  }
}

async function object(store,id,body){
  if(!hash.test(id))throw Error('Invalid artwork digest')
  const key='catalogue/objects/'+id
  let result=await store(key)
  if(!result&&body){
    await store(key,body)
    result=await store(key)
  }
  if(!result||digest(result.bytes)!==id)throw Error('Artwork verification failed')
  return result.bytes
}

export async function readR2(store,expected,previous){
  const tag=expected===undefined?previous?.etag:undefined
  const current=tag?await store(active,undefined,tag):await store(active)
  if(tag&&current?.unchanged)return previous
  if(!current)throw Error('Private catalogue unavailable')
  if(expected!==undefined&&digest(current.bytes)!==expected)throw Error('Unexpected active catalogue revision')
  const {data,media}=JSON.parse(current.bytes)
  const files=validate(data)
  for(const key of files)if(!hash.test(media[key]))throw Error('Incomplete private catalogue')
  return {data,files,etag:current.etag,read(key){
    if(!files.has(key))throw Error('Unknown artwork')
    return object(store,media[key])
  }}
}

// Verify the publisher's receipt independently, with no access to local originals.
export async function verifyR2(store,revision){
  if(!hash.test(revision))throw Error('Expected catalogue revision')
  await checkArt(await readR2(store,revision))
  const current=await store(active)
  if(!current||digest(current.bytes)!==revision)throw Error('Catalogue changed during verification')
}

export async function manifest(catalogue){
  const media={}
  for(const key of validate(catalogue.data))media[key]=digest(await catalogue.read(key))
  const bytes=Buffer.from(JSON.stringify({data:catalogue.data,media}))
  return {media,bytes,revision:digest(bytes)}
}

// A receipt protects the previous catalogue. Never silently detach progress
// from its original identity or insert an earned letter before an old receipt.
export function checkContinuity(previous,next){
  if(!previous.milestones)return
  const flags=new Map(next.milestones?.map(m=>[m.id,m]))
  const old=new Set(previous.milestones.map(m=>m.id))
  for(const m of previous.milestones){
    const n=flags.get(m.id)
    if(!n||(n.scope??'personal')!==(m.scope??'personal')||!isDeepStrictEqual(n.legacy,m.legacy))
      throw Error('Restore permanent milestone definitions')
  }
  const mail=data=>data.screens?.flatMap(s=>s.program?.mail??[])??[]
  const before=mail(previous),after=mail(next)
  for(const [i,m] of before.entries()){
    if(m.id!==after[i]?.id||!isDeepStrictEqual(m.requires,after[i].requires))
      throw Error('Preserve delivered letter identities and conditions')
  }
  function possible(c){
    if(typeof c==='string')return old.has(c)
    if(Array.isArray(c))return c.every(possible)
    return c.any?c.any.some(possible):possible(c.all)
  }
  if(before.length&&after.slice(before.length).some(m=>possible(m.requires)))
    throw Error('Gate new mail on a new milestone to preserve existing receipts')
}

// A failed upload cannot activate a partial set. Replacements require the
// operator's previous revision and the ETag observed before uploading.
export async function publish(catalogue,store,previous,expected){
  const current=await store(active)
  const {media,bytes,revision}=await manifest(catalogue)
  if(expected!==undefined&&expected!==revision)throw Error('Local catalogue changed before upload')
  const unchanged=current&&digest(current.bytes)===revision
  if(!unchanged&&(current?(!current.etag||previous!==digest(current.bytes)):previous!==undefined))
    throw Error('Unexpected active catalogue revision')
  if(current&&!unchanged)checkContinuity(JSON.parse(current.bytes).data,catalogue.data)
  for(const [key,id] of Object.entries(media)){
    const body=await catalogue.read(key)
    if(digest(body)!==id)throw Error('Local artwork changed during upload')
    await object(store,id,body)
  }
  if(!unchanged)await store(active,bytes,current?.etag)
  if(!(await store(active))?.bytes.equals(bytes))throw Error('Activation verification failed')
  return revision
}
