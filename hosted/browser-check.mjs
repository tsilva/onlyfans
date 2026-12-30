import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'

// The final job checks out only hosted/. Load the same isolated Lighthouse
// observer as the publisher and verify all its inputs before importing it.
const revision='cbc84570984d3ba3920cc2432f95222eba693910'
const files={
  'publish-r2-assets/observer.mjs':'cd1f9bfd3e3d48d8651f113826bf526e5fd3a7ec3253cf06a28bb4b34c795d2d',
  'publish-r2-assets/delivery.mjs':'9c37cd2ee81928b36d3777e1aee345736148d2dc31d2eb4132e32d20f40a13f3',
  'publish-r2-assets/assets.mjs':'a67c46fd84fd97c00f557dc3ab0a4b0fd5a25d7166061afbe59a68178dec4e64',
  'publish-r2-assets/unfinished/policy.mjs':'1cf59932a358f44f438241257ea9f4640e5d6b1d65b9810c144653fc8e904ca3',
  'release-audit/verify/pages.mjs':'2febc39fcec682d7cd50ecdae604396bf797a9f62cc07ce3967a0e227a449a5e',
  'release-audit/browser/package.json':'234200648456d115bd7887b5c158609484e3bd16b1a533f65e723b6f767ef979',
  'release-audit/browser/pnpm-lock.yaml':'4fd9e590a6e88eb51cafbdd0504d53a6e0a544538c197d2cec8b37a81eb195f6',
  'release-audit/browser/pnpm-workspace.yaml':'d49a9bfa64038a83e4481b0689a62ea82f64b45360b2d5b7b4663da325833e0d',
}

export async function observerInput(name,pause=delay){
  assert(Object.hasOwn(files,name))
  const url='https://raw.githubusercontent.com/tsilva/.github/'+revision+'/.github/actions/'+name
  for(let attempt=0;;attempt++){
    try{
      const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(10000)})
      if(response.status===200){
        const bytes=Buffer.from(await response.arrayBuffer())
        assert.equal(createHash('sha256').update(bytes).digest('hex'),files[name],'Changed observer input '+name)
        return bytes
      }
      await response.body?.cancel()
      if(attempt===3||![408,429,500,502,503,504].includes(response.status))
        throw Error('Missing shared observer input '+name+' HTTP '+response.status)
    }catch(error){
      if(attempt===3||!['TypeError','TimeoutError'].includes(error.name))throw error
    }
    await pause(500*2**attempt)
  }
}

export async function loadObserver(root){
  const paths=Object.keys(files)
  for(let i=0;i<paths.length;i+=3){
    const group=paths.slice(i,i+3)
    const inputs=await Promise.all(group.map(name=>observerInput(name)))
    for(const [index,name] of group.entries()){
      const path=join(root,name)
      await mkdir(dirname(path),{recursive:true})
      await writeFile(path,inputs[index],{flag:'wx'})
    }
  }
  return import(pathToFileURL(join(root,'publish-r2-assets/observer.mjs')))
}

export async function withObserver(run){
  assert.equal(process.env.GITHUB_ACTIONS,'true')
  assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted')
  const root=await mkdtemp(join(process.env.RUNNER_TEMP,'game-check-'))
  try{
    const {start}=await loadObserver(root)
    const runtime=await start()
    try{await run(runtime)}
    finally{await runtime.close()}
  }finally{await rm(root,{recursive:true,force:true})}
}

export function validSessionCookie(cookies,site){
  return cookies.some(c=>c.name==='__Host-fan'&&c.domain===new URL(site).hostname&&c.path==='/'&&
    c.secure&&c.httpOnly&&c.sameSite==='Lax'&&/^[a-f0-9]{64}$/.test(c.value))
}

// Limit the disposable browser to public reads and idle session bookkeeping.
export function permitRequest(site,cdn,url,method){
  const {origin,pathname}=new URL(url)
  if(origin===cdn)return method==='GET'&&pathname.startsWith('/site-assets/')
  if(origin!==site)return false
  if(method==='GET')return pathname==='/'||pathname==='/events'||pathname.startsWith('/events/')||
    pathname.startsWith('/cdn-cgi/')
  return method==='POST'&&/^\/events\/[a-f0-9-]{36}\/(?:resume|pause|sync|nearby|shown\/[a-f0-9-]{36})$/.test(pathname)
}

// Apply the publisher's verification order. Only a confirmed Cloudflare
// challenge can request a second observation in the hosted browser.
export async function readManifest(runtime,site,cdn,url){
  const target=new URL(url)
  const match=/^\/site-assets\/([a-f0-9]{64})\/publication[.]json$/.exec(target.pathname)
  assert(match&&url===cdn+target.pathname+'?v='+match[1])
  const response=await fetch(url,{headers:{Origin:site},redirect:'error',signal:AbortSignal.timeout(15000)})
  if(response.status===403&&response.headers.get('cf-mitigated')==='challenge'){
    await response.body?.cancel()
    return isolatedManifest(runtime,site,url)
  }
  checkManifestHeaders(response,site)
  return response
}

function checkManifestHeaders(reply,site){
  assert.equal(reply.status,200,'Unavailable public manifest')
  assert.equal(reply.headers.get('access-control-allow-origin'),site)
  assert(!reply.headers.has('cf-mitigated')&&!reply.headers.has('set-cookie'))
  assert.equal(reply.headers.get('content-type')?.split(';')[0],'application/json')
}

async function isolatedManifest(runtime,site,url){
  const context=await runtime.browser.createBrowserContext()
  try{
    const page=await context.newPage()
    const fixture=site+'/__release_check__'
    const body='<title>Asset check</title>Release check<script>window.checks=fetch('+
      JSON.stringify(url)+',{credentials:"omit",redirect:"error",signal:AbortSignal.timeout(15000)})'+
      '.then(res=>res.arrayBuffer()).then(buf=>Array.from(new Uint8Array(buf)))</script>'
    let reply
    await page.setCacheEnabled(false)
    await page.setRequestInterception(true)
    page.on('request',req=>{
      if(req.url()===fixture)return void req.respond({status:200,contentType:'text/html',body})
      if(req.method()==='GET'&&req.url()===url&&!req.redirectChain().length)return void req.continue()
      void req.abort()
    })
    page.on('response',res=>{if(res.url()===url&&res.statusText()!=='Internal Redirect')reply=res})
    await runtime.navigate(page,fixture)
    assert.equal(page.url(),fixture)
    const bytes=await page.evaluate(()=>window.checks)
    assert(reply&&!reply.fromCache()&&!reply.fromServiceWorker()&&bytes.length<=1048576)
    const result=new Response(Uint8Array.from(bytes),{status:reply.status(),headers:reply.headers()})
    checkManifestHeaders(result,site)
    return result
  }finally{await context.close()}
}

export async function observe(runtime,site,cdn,check){
  const context=await runtime.browser.createBrowserContext()
  try{
    const page=await context.newPage()
    const network=new Map()
    const isSync=res=>res.url().startsWith(site+'/events/')&&res.url().endsWith('/sync')&&res.request().method()==='POST'
    let synced
    await page.setCacheEnabled(false)
    await page.setRequestInterception(true)
    page.on('request',req=>{
      if(!req.redirectChain().length&&permitRequest(site,cdn,req.url(),req.method()))void req.continue()
      else void req.abort()
    })
    page.on('response',res=>{
      const url=res.url()
      if(isSync(res))synced=res
      if(res.statusText()!=='Internal Redirect'&&
        (url===site+'/'||url===site+'/events'||url.startsWith(cdn+'/site-assets/')))network.set(url,res)
    })
    // Navigate to the canonical document. Observe the actual module load and
    // session response without reading any messages or submitting an application.
    await runtime.navigate(page,site+'/')
    assert.equal(page.url(),site+'/')
    const read=async url=>{
      const session=url===site+'/events'
      assert(session||url===site+'/'||url.startsWith(cdn+'/site-assets/'))
      if(new URL(url).pathname.endsWith('/publication.json'))return readManifest(runtime,site,cdn,url)
      if(session&&!network.has(url))await page.waitForResponse(url,{timeout:10000})
      const reply=network.get(url)
      assert(reply&&!reply.fromCache()&&!reply.fromServiceWorker(),'Missing public network response for '+new URL(url).pathname)
      assert.equal(reply.status(),200,'Unexpected HTTP status for '+new URL(url).pathname)
      const headers=new Headers(reply.headers())
      assert(!headers.has('cf-mitigated'))
      if(session){
        // Only a session response supplies the private fan art. The live count
        // enables the register after the first population update.
        await page.waitForFunction(()=>document.querySelector('#count:enabled')&&
          document.querySelector('.prop > img')?.naturalWidth>0&&
          document.querySelector('.rotor img')?.naturalWidth>0,{timeout:15000})
        if(!validSessionCookie(await context.cookies(),site))throw Error('Invalid browser session')
        // An opening snapshot alone does not establish that controls work.
        const first=synced??await page.waitForResponse(isSync,{timeout:10000})
        if(first.status()!==200||first.fromCache()||first.fromServiceWorker()||
          !first.headers()['content-type']?.startsWith('application/json')||
          !first.headers()['cache-control']?.includes('no-store'))throw Error('Missing private game update')
        return {headers,sessionVerified:true}
      }
      return new Response(await reply.buffer(),{headers})
    }
    await check(read)
  }finally{await context.close()}
}
