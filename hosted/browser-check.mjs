import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {pathToFileURL} from 'node:url'

// The final job checks out only hosted/. Load the same isolated Lighthouse
// observer as the publisher and verify all its inputs before importing it.
const revision='623bff50d789a446da2c4dfe18c9252e52af13af'
const files={
  'publish-r2-assets/observer.mjs':'cd1f9bfd3e3d48d8651f113826bf526e5fd3a7ec3253cf06a28bb4b34c795d2d',
  'publish-r2-assets/delivery.mjs':'9c37cd2ee81928b36d3777e1aee345736148d2dc31d2eb4132e32d20f40a13f3',
  'publish-r2-assets/assets.mjs':'a67c46fd84fd97c00f557dc3ab0a4b0fd5a25d7166061afbe59a68178dec4e64',
  'publish-r2-assets/unfinished/policy.mjs':'f429721d7e9e3eae4ac7c413165fc0ae94126786d36b22ec3c4bfb05406071bd',
  'release-audit/verify/pages.mjs':'24e9e69490fc70f355c361e64e4457fa8f538e94fa203093498fd1897ecd4379',
  'release-audit/browser/package.json':'234200648456d115bd7887b5c158609484e3bd16b1a533f65e723b6f767ef979',
  'release-audit/browser/pnpm-lock.yaml':'4fd9e590a6e88eb51cafbdd0504d53a6e0a544538c197d2cec8b37a81eb195f6',
  'release-audit/browser/pnpm-workspace.yaml':'d49a9bfa64038a83e4481b0689a62ea82f64b45360b2d5b7b4663da325833e0d',
}

export async function loadObserver(root){
  await Promise.all(Object.entries(files).map(async ([name,digest])=>{
    const url='https://raw.githubusercontent.com/tsilva/.github/'+revision+'/.github/actions/'+name
    const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(15000)})
    assert.equal(response.status,200,'Missing shared observer input '+name)
    const bytes=Buffer.from(await response.arrayBuffer())
    assert.equal(createHash('sha256').update(bytes).digest('hex'),digest,'Changed observer input '+name)
    const path=join(root,name)
    await mkdir(dirname(path),{recursive:true})
    await writeFile(path,bytes,{flag:'wx'})
  }))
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

// Run in the browser. The event body stays there. Only the framing check
// crosses the boundary, with no player state or messages in the result.
export async function measure({url,accept,stream}){
  const res=await fetch(url,{redirect:'error',headers:{Accept:accept},signal:AbortSignal.timeout(20000)})
  if(res.status!==200)throw Error('Browser check returned HTTP '+res.status)
  if(!stream){
    await res.arrayBuffer()
    return
  }
  const reader=res.body.getReader()
  try{
    let block=''
    while(!block.includes('\n\n')&&block.length<65536){
      const next=await reader.read()
      if(next.done)break
      block+=new TextDecoder().decode(next.value)
    }
    return block.includes('event: session\n')&&block.includes('\n\n')
  }finally{await reader.cancel()}
}

export function validSessionCookie(cookies,site){
  return cookies.some(c=>c.name==='__Host-fan'&&c.domain===new URL(site).hostname&&c.path==='/'&&
    c.secure&&c.httpOnly&&c.sameSite==='Lax'&&/^[a-f0-9]{64}$/.test(c.value))
}

// Use an empty, isolated page as the request origin, as in the shared
// publisher. Every response under test must come from the public network.
export async function observe(runtime,site,cdn,check){
  const context=await runtime.browser.createBrowserContext()
  try{
    const page=await context.newPage()
    const fixture=site+'/__release_check__'
    let pending=null
    await page.setCacheEnabled(false)
    await page.setRequestInterception(true)
    page.on('request',req=>{
      if(req.method()==='GET'&&!req.redirectChain().length){
        if(req.url()===fixture)return void req.respond({status:200,contentType:'text/html',body:'<title>Release</title><p>Public interface check</p>'})
        if(req.url()===pending)return void req.continue()
      }
      void req.abort()
    })
    await runtime.navigate(page,fixture)
    assert.equal(page.url(),fixture)
    const read=async(url,{Accept:accept='*/*'}={})=>{
      const stream=url===site+'/events'
      assert(stream||url===site+'/'||url.startsWith(cdn+'/site-assets/'))
      pending=url
      let reply
      const record=res=>{if(res.url()===url&&res.statusText()!=='Internal Redirect')reply=res}
      page.on('response',record)
      try{
        const session=await page.evaluate(measure,{url,accept,stream})
        assert(reply&&!reply.fromCache()&&!reply.fromServiceWorker()&&reply.status()===200,'Missing public network response')
        const headers=new Headers(reply.headers())
        assert(!headers.has('cf-mitigated'))
        if(stream){
          if(!session||!validSessionCookie(await context.cookies(),site))throw Error('Invalid browser session')
          return {headers,sessionVerified:true}
        }
        return new Response(await reply.buffer(),{headers})
      }finally{
        page.off('response',record)
        pending=null
      }
    }
    await check(read)
  }finally{await context.close()}
}
