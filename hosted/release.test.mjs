import test from 'node:test'
import {observerInput,readManifest,permitRequest,validSessionCookie,observe} from './browser-check.mjs'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {browserSettings,verifyRelease} from './release.mjs'

const sha=bytes=>createHash('sha256').update(bytes).digest('hex')

test('browser configuration accepts only the two public values without line breaks',()=>{
  const id='G-AB12345678',dsn='https://'+'a'.repeat(32)+'@o1.ingest.de.sentry.io/9'
  const encoded=overrides=>Buffer.from(JSON.stringify({settings:{},public:{
    PUBLIC_GA_MEASUREMENT_ID:id,PUBLIC_SENTRY_DSN:dsn,...overrides
  }})).toString('base64')
  assert.equal(browserSettings(encoded()),'PUBLIC_GA_MEASUREMENT_ID='+id+'\nPUBLIC_SENTRY_DSN='+dsn+'\n')
  assert.throws(()=>browserSettings('invalid'),/unreadable/)
  for(const invalid of [{DATABASE_URL:'fixture'},{PUBLIC_GA_MEASUREMENT_ID:id+'\nX=1'},
    {PUBLIC_SENTRY_DSN:undefined},{PUBLIC_SENTRY_DSN:dsn+'.example.org'}])
    assert.throws(()=>browserSettings(encoded(invalid)))
})

test('release proof requires current HTML, verified CDN bytes and a private session',async t=>{
  const site='https://onlyfans.tsilva.eu',cdn='https://assets-onlyfans.tsilva.eu'
  const key='site-assets/bundle/'+sha('fixture')+'/play.js',url=cdn+'/'+key
  const objects=Array.from({length:21},(_,i)=>i?{key:'unused-'+i}:{key,url,sha256:sha('fixture')})
  const manifest=JSON.stringify({objects}),digest=sha(manifest)
  const release='gha-123-1'
  const html='<meta name="release" content="'+release+'"><script src="'+url+'"></script>'
  const cookie='__Host-fan='+'b'.repeat(64)+'; Path=/; HttpOnly; Secure; SameSite=Lax'
  const session=JSON.stringify({sid:'a'.repeat(36),channel:'b'.repeat(36),viewId:'c'.repeat(36),total:0,model:{src:'fixture'}})
  let fixture
  const calls=[]
  t.mock.method(globalThis,'fetch',async (path,options)=>{
    calls.push(path)
    assert.equal(options.redirect,'error')
    assert.equal(options.method,undefined)
    assert.equal(options.headers['User-Agent'],'OnlyFans-Release-Verification/1.0 (+https://github.com/tsilva/onlyfans)')
    if(path.startsWith(cdn+'/'))assert.equal(options.headers.Origin,site)
    if(fixture.challenge===path)return new Response('Challenge',{status:403,headers:{'cf-mitigated':'challenge'}})
    if(path===site+'/')return new Response(fixture.html??html,{headers:{'cache-control':'public, max-age=0, must-revalidate','cf-cache-status':fixture.page??'HIT'}})
    if(path===cdn+'/site-assets/'+digest+'/publication.json?v='+digest)return new Response(fixture.manifest??manifest,
      {headers:{'cf-cache-status':fixture.manifestCache??'HIT'}})
    if(path===url)return new Response(fixture.js??'fixture',{headers:{
      'access-control-allow-origin':fixture.origin??site,'cf-cache-status':fixture.cache??'HIT'}})
    assert.equal(path,site+'/events')
    assert.equal(options.headers.Accept,'application/json')
    return new Response(fixture.body??session,{headers:{'cache-control':'private, no-store',
      'content-type':'application/json','set-cookie':fixture.cookie??cookie,'cf-cache-status':fixture.sessionCache??'DYNAMIC'}})
  })
  fixture={}
  await verifyRelease(release,digest)
  assert.equal(calls.length,4)
  for(const challenge of calls.slice()){
    fixture={challenge}
    await assert.rejects(verifyRelease(release,digest),error=>/HTTP 403 .*Cloudflare challenge/.test((error.cause??error).message))
  }
  for(fixture of [{page:'MISS'},{manifestCache:'MISS'},{html:'old'},{manifest:'{}'},{js:'other'},{cache:'MISS'},{origin:'*'},
    {sessionCache:'HIT'},{body:'{}'},{cookie:cookie.replace('Secure','')},{body:'event: other\n\n'}])
    await assert.rejects(verifyRelease(release,digest))
})

test('hosted checks allow public reads and idle session controls but never a face claim',()=>{
  const site='https://example.org',cdn='https://cdn.example.org'
  const permitted=(url,method='GET')=>permitRequest(site,cdn,url,method)
  assert(permitted(site+'/'))
  assert(permitted(site+'/events'))
  assert(permitted(cdn+'/site-assets/bundle/a/play.js'))
  assert(permitted(site+'/events/'+'a'.repeat(36)+'/resume','POST'))
  assert(permitted(site+'/events/'+'a'.repeat(36)+'/sync','POST'))
  assert(!permitted(site+'/events/'+'a'.repeat(36)+'/claim','POST'))
  assert(!permitted(site+'/events/'+'a'.repeat(36)+'/start','POST'))
  assert(!permitted(cdn+'/site-assets/file','POST'))
  assert(!permitted('https://unrelated.example/'))
  const cookie={name:'__Host-fan',value:'a'.repeat(64),path:'/',domain:'example.org',secure:true,httpOnly:true,sameSite:'Lax'}
  assert(validSessionCookie([cookie],'https://example.org'))
  for(const bad of [{httpOnly:false},{secure:false},{path:'/sub'},{sameSite:'None'},{domain:'.example.org'},{value:'short'}])
    assert(!validSessionCookie([{...cookie,...bad}],'https://example.org'))
})

test('hosted observation rejects unrelated origins, local cache and missing network evidence',async()=>{
  const site='https://example.org',cdn='https://cdn.example.org'
  let record,closed=false,cached=true
  const page={
    url:()=>site+'/',async setCacheEnabled(value){assert.equal(value,false)},
    async setRequestInterception(value){assert.equal(value,true)},
    on(event,fn){if(event==='response')record=fn},
    async waitForFunction(){}
  }
  const context={newPage:async()=>page,async close(){closed=true},cookies:async()=>[]}
  const recordURL=url=>record({url:()=>url,statusText:()=>'OK',status:()=>200,headers:()=>({}),
    fromCache:()=>cached,fromServiceWorker:()=>false,buffer:async()=>Buffer.from('test')})
  const runtime={browser:{createBrowserContext:async()=>context},navigate:async(_,url)=>recordURL(url)}
  await observe(runtime,site,cdn,async read=>{
    await assert.rejects(read('https://unrelated.example/'))
    await assert.rejects(read(site+'/events/claim'))
    await assert.rejects(read(site+'/'),/Missing public/)
    cached=false
    assert.equal(await (await read(site+'/')).text(),'test')
    recordURL(site+'/events')
    await assert.rejects(read(site+'/events'),/Invalid browser session/)
    context.cookies=async()=>[{name:'__Host-fan',value:'a'.repeat(64),path:'/',domain:'example.org',secure:true,httpOnly:true,sameSite:'Lax'}]
    let code=403
    record({url:()=>site+'/events/'+'a'.repeat(36)+'/sync',request:()=>({method:()=>'POST'}),
      statusText:()=>'OK',status:()=>code,fromCache:()=>false,fromServiceWorker:()=>false,
      headers:()=>({'content-type':'application/json','cache-control':'private, no-store'})})
    await assert.rejects(read(site+'/events'),/Missing private game update/)
    code=200
    assert.equal((await read(site+'/events')).sessionVerified,true)
    await assert.rejects(read(cdn+'/site-assets/bundle/a/play.js'),/Missing public/)
  })
  assert(closed)
})

test('a manifest needs verified headers and only a confirmed challenge allows a browser observation',async t=>{
  const site='https://example.org',cdn='https://cdn.example.org',digest=sha('fixture')
  const url=cdn+'/site-assets/'+digest+'/publication.json?v='+digest
  const headers={'content-type':'application/json','access-control-allow-origin':site}
  let closed=0,reply,options={headers}
  t.mock.method(globalThis,'fetch',async (target,init)=>{
    assert.equal(target,url)
    assert.equal(init.redirect,'error')
    assert.equal(init.headers.Origin,site)
    return new Response('fixture',options)
  })
  const page={setCacheEnabled(){},setRequestInterception(){},on(event,fn){if(event==='response')reply=fn},
    url:()=>site+'/__release_check__',evaluate:async()=>Array.from(Buffer.from('fixture'))}
  const browser={createBrowserContext:async()=>({newPage:async()=>page,async close(){closed++}})}
  const runtime={browser,navigate:async()=>reply({url:()=>url,statusText:()=>'OK',status:()=>200,headers:()=>headers,
    fromCache:()=>false,fromServiceWorker:()=>false})}
  const read=()=>readManifest(runtime,site,cdn,url)
  await assert.rejects(readManifest(runtime,site,cdn,url+'1'))
  assert.equal(await (await read()).text(),'fixture')
  for(options of [{status:403},{status:404},{headers:{...headers,'content-type':'text/html'}},{headers:{}}])
    await assert.rejects(read())
  assert.equal(closed,0)
  options={status:403,headers:{'cf-mitigated':'challenge'}}
  assert.equal(await (await read()).text(),'fixture')
  assert.equal(closed,1)
})

test('observer retries temporary GitHub outages but never accepts a modified input',async t=>{
  const name='publish-r2-assets/delivery.mjs'
  const pauses=[]
  let statuses=[503,502,200]
  t.mock.method(globalThis,'fetch',async()=>new Response('changed',{status:statuses.shift()}))
  const get=()=>observerInput(name,ms=>pauses.push(ms))
  await assert.rejects(get(),/Changed observer input/)
  assert.deepEqual(pauses,[500,1000])
  statuses=[404]
  await assert.rejects(get(),/HTTP 404/)
  assert.equal(pauses.length,2)
  statuses=[503,503,503,503]
  await assert.rejects(get(),/HTTP 503/)
  assert.equal(pauses.length,5)
})
