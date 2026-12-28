import test from 'node:test'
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
  const objects=Array.from({length:16},(_,i)=>i?{key:'unused-'+i}:{key,url,sha256:sha('fixture')})
  const manifest=JSON.stringify({objects}),digest=sha(manifest)
  const release='gha-123-1'
  const html='<meta name="release" content="'+release+'"><script src="'+url+'"></script>'
  const cookie='__Host-fan='+'b'.repeat(64)+'; Path=/; HttpOnly; Secure; SameSite=Lax'
  const session='retry: 1500\nid: fixture\nevent: session\ndata: {}\n\n'
  let fixture
  const calls=[]
  t.mock.method(globalThis,'fetch',async (path,options)=>{
    calls.push(path)
    assert.equal(options.redirect,'error')
    assert.equal(options.method,undefined)
    assert.equal(options.headers['User-Agent'],'OnlyFans-Release-Verification/1.0 (+https://github.com/tsilva/onlyfans)')
    if(path.startsWith(cdn+'/'))assert.equal(options.headers.Origin,site)
    if(fixture.challenge===path)return new Response('Challenge',{status:403,headers:{'cf-mitigated':'challenge'}})
    if(path===site+'/')return new Response(fixture.html??html,{headers:{'cache-control':'private, no-store','cf-cache-status':fixture.page??'DYNAMIC'}})
    if(path===cdn+'/site-assets/'+digest+'/publication.json?v='+digest)return new Response(fixture.manifest??manifest)
    if(path===url)return new Response(fixture.js??'fixture',{headers:{
      'access-control-allow-origin':fixture.origin??site,'cf-cache-status':fixture.cache??'HIT'}})
    assert.equal(path,site+'/events')
    assert.equal(options.headers.Accept,'text/event-stream')
    return new Response(fixture.body??session,{headers:{'cache-control':'private, no-store',
      'content-type':'text/event-stream','set-cookie':fixture.cookie??cookie,'cf-cache-status':fixture.stream??'DYNAMIC'}})
  })
  fixture={}
  await verifyRelease(release,digest)
  assert.equal(calls.length,4)
  for(const challenge of calls.slice()){
    fixture={challenge}
    await assert.rejects(verifyRelease(release,digest),/HTTP 403 .*Cloudflare challenge/)
  }
  for(fixture of [{page:'HIT'},{html:'old'},{manifest:'{}'},{js:'other'},{cache:'MISS'},{origin:'*'},
    {stream:'HIT'},{cookie:cookie.replace('Secure','')},{body:'event: other\n\n'}])
    await assert.rejects(verifyRelease(release,digest))
})
