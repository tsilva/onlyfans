import assert from 'node:assert/strict'
import {appendFile,mkdir,readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'

const site='https://onlyfans.tsilva.eu'
const cdn='https://assets-onlyfans.tsilva.eu'
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')

export function browserSettings(encoded){
  let values
  try{values=JSON.parse(Buffer.from(encoded,'base64').toString('utf8')).public}
  catch{throw Error('Missing or unreadable public configuration')}
  if(!values||Object.keys(values).length!==2||!Object.hasOwn(values,'PUBLIC_GA_MEASUREMENT_ID')||
    !Object.hasOwn(values,'PUBLIC_SENTRY_DSN'))
    throw Error('Unexpected public configuration keys')
  const {PUBLIC_GA_MEASUREMENT_ID:id,PUBLIC_SENTRY_DSN:dsn}=values
  if(typeof id!=='string'||!/^G-[A-Z0-9]{8,16}$/.test(id)||
    typeof dsn!=='string'||!/^https:\/\/[a-f0-9]{32}@o\d+\.ingest(?:\.(?:us|de))?\.sentry\.io\/\d+$/.test(dsn))
    throw Error('Invalid public browser settings')
  return 'PUBLIC_GA_MEASUREMENT_ID='+id+'\nPUBLIC_SENTRY_DSN='+dsn+'\n'
}

// Identify public deployment checks consistently across the site and CDN.
const verifier='OnlyFans-Release-Verification/1.0 (+https://github.com/tsilva/onlyfans)'
async function probe(url,headers={}){
  const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(20000),
    headers:{'User-Agent':verifier,...headers}})
  if(response.status!==200||response.headers.has('cf-mitigated')){
    await response.body?.cancel()
    const detail=response.headers.has('cf-mitigated')?' (Cloudflare challenge)':''
    throw Error('Release check for '+new URL(url).pathname+' returned HTTP '+response.status+detail)
  }
  return response
}

export async function verifyRelease(release,manifest,read=probe){
  assert.match(manifest,/^[a-f0-9]{64}$/)
  assert.match(release,/^gha-[1-9]\d*-1$/)
  const headers={Origin:site}
  const index=await read(site+'/',{Accept:'text/html'})
  const html=await index.text()
  if(!html.includes('<meta name="release" content="'+release+'">'))throw Error('Stale game page')
  assert.match(index.headers.get('cache-control')||'',/\bmax-age=0\b/i)
  assert(!index.headers.has('set-cookie'))
  assert.equal(index.headers.get('cf-cache-status'),'HIT')
  // Check all three resources even if another check fails. Report only
  // fixed check names, never the contents of a session or request headers.
  const source=html.match(/<script[^>]+src="([^"]+\/play[.]js)"/)?.[1]
  assert(source?.startsWith(cdn+'/site-assets/bundle/'))
  assert(/^site-assets\/bundle\/[a-f0-9]{64}\/play[.]js$/.test(source.slice(cdn.length+1)))
  const checks=[
    ['manifest',async()=>{
      const data=await read(cdn+'/site-assets/'+manifest+'/publication.json?v='+manifest,headers)
      assert.equal(data.headers.get('cf-cache-status'),'HIT')
      const bytes=new Uint8Array(await data.arrayBuffer())
      assert.equal(sha(bytes),manifest)
      const {objects}=JSON.parse(new TextDecoder().decode(bytes))
      assert.equal(objects.length,21)
      const script=objects.find(o=>o.key.endsWith('/play.js'))
      assert.equal(source,cdn+'/'+script.key)
      assert.equal(script.url,source)
      return script.sha256
    }],
    ['script',async()=>{
      const js=await read(source,headers)
      assert.equal(js.headers.get('access-control-allow-origin'),site)
      assert.equal(js.headers.get('cf-cache-status'),'HIT')
      return sha(new Uint8Array(await js.arrayBuffer()))
    }],
    ['session',()=>verifySession(read)]
  ]
  const results=await Promise.allSettled(checks.map(([,run])=>run()))
  const failed=results.flatMap((r,i)=>r.status==='rejected'?[checks[i][0]]:[])
  if(failed.length)throw Error('Failed live checks: '+failed.join(', '),{cause:results.find(r=>r.status==='rejected').reason})
  assert.equal(results[0].value,results[1].value,'Wrong JavaScript bytes')
}

async function verifySession(read){
  const stream=await read(site+'/events',{Accept:'text/event-stream'})
  assert.match(stream.headers.get('content-type')||'',/^text\/event-stream/)
  assert.match(stream.headers.get('cache-control')||'',/no-store/)
  assert(!['HIT','STALE','UPDATING'].includes(stream.headers.get('cf-cache-status')))
  if(stream.sessionVerified===true)return
  const reader=stream.body.getReader()
  try{
    const cookie=stream.headers.get('set-cookie')||''
    if(!/^__Host-fan=[a-f0-9]{64};/.test(cookie)||!cookie.includes('HttpOnly')||
      !cookie.includes('Secure')||!cookie.includes('SameSite=Lax')||!cookie.includes('Path=/'))
      throw Error('Missing secure session cookie')
    let block=''
    while(!block.includes('\n\n')&&block.length<65536){
      const next=await reader.read()
      if(next.done)break
      block+=new TextDecoder().decode(next.value)
    }
    if(!block.includes('event: session\n')||!block.includes('\n\n'))throw Error('No session established')
  }finally{await reader.cancel()}
}

async function main(mode,env){
  assert.equal(env.GITHUB_REPOSITORY,'tsilva/onlyfans')
  assert.equal(env.GITHUB_EVENT_NAME,'workflow_dispatch')
  assert.equal(env.GITHUB_REF,'refs/heads/main')
  assert.equal(env.GITHUB_RUN_ATTEMPT,'1')
  const release='gha-'+env.GITHUB_RUN_ID+'-1'
  if(mode==='settings')return appendFile(env.GITHUB_ENV,browserSettings(env.SETTINGS))
  if(mode==='build'){
    const {build}=await import('./prebuild.mjs')
    await mkdir('.vercel',{recursive:true})
    const publication=join(env.RUNNER_TEMP,'interface')
    const manifest=await build({output:'.vercel/output',publication,cdn,release,sentry:new URL(env.PUBLIC_SENTRY_DSN).origin})
    const {objects}=JSON.parse(await readFile(join(publication,'publication.json')))
    const play=objects.find(o=>o.key.endsWith('/play.js'))
    const entry=await readFile(join(publication,play.key),'utf8')
    if(!entry.includes(env.PUBLIC_GA_MEASUREMENT_ID)||!entry.includes(env.PUBLIC_SENTRY_DSN)||!entry.includes('//# debugId='))
      throw Error('Incomplete browser instrumentation')
    return appendFile(env.GITHUB_OUTPUT,'manifest='+manifest+'\n')
  }
  assert.equal(mode,'verify')
  assert.equal(env.RELEASE,release)
  assert.match(env.DEPLOYMENT_ID,/^dpl_[a-zA-Z0-9]+$/)
  const {withObserver,observe}=await import('./browser-check.mjs')
  await withObserver(async runtime=>{
    for(let attempt=0;;attempt++){
      try{
        await observe(runtime,site,cdn,read=>verifyRelease(release,env.PUBLIC_MANIFEST,read))
        break
      }catch(error){
        if(attempt===3)throw error
        console.warn('Release checks pending',attempt+1,error.message.startsWith('Failed live checks:')?error.message:'navigation')
        await delay(2000)
      }
    }
  })
  console.log('Verified '+release+' on '+site+' with a fresh game session and cached interface.')
}
if(import.meta.main)await main(process.argv[2],process.env)
