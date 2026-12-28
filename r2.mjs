import {AwsClient} from 'aws4fetch'
import {createHash} from 'node:crypto'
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
      'x-amz-content-sha256':digest(body),...(etag?{'if-match':etag}:{'if-none-match':'*'})}:{}
    const request=await client.sign(base+key,{method:body?'PUT':'GET',headers,body,
      redirect:'error',signal:AbortSignal.timeout(20000)})
    const response=await send(request)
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

export async function readR2(store,expected){
  const current=await store(active)
  if(!current)throw Error('Private catalogue unavailable')
  if(expected!==undefined&&digest(current.bytes)!==expected)throw Error('Unexpected active catalogue revision')
  const {data,media}=JSON.parse(current.bytes)
  const files=validate(data)
  for(const key of files)if(!hash.test(media[key]))throw Error('Incomplete private catalogue')
  return {data,files,read(key){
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

// A failed upload cannot activate a partial set. Replacements require the
// operator's previous revision and the ETag observed before uploading.
export async function publish(catalogue,store,previous,expected){
  const current=await store(active)
  const {media,bytes,revision}=await manifest(catalogue)
  if(expected!==undefined&&expected!==revision)throw Error('Local catalogue changed before upload')
  const unchanged=current&&digest(current.bytes)===revision
  if(!unchanged&&(current?(!current.etag||previous!==digest(current.bytes)):previous!==undefined))
    throw Error('Unexpected active catalogue revision')
  for(const [key,id] of Object.entries(media)){
    const body=await catalogue.read(key)
    if(digest(body)!==id)throw Error('Local artwork changed during upload')
    await object(store,id,body)
  }
  if(!unchanged)await store(active,bytes,current?.etag)
  if(!(await store(active))?.bytes.equals(bytes))throw Error('Activation verification failed')
  return revision
}
