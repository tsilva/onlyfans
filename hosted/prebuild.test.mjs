import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {join,resolve} from 'node:path'
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import {build} from './prebuild.mjs'

const hash=bytes=>createHash('sha256').update(bytes).digest('hex')

test('a fixture build keeps the game, catalogue and artwork off the public CDN',async t=>{
  const dir=await mkdtemp(resolve('.register-test-'))
  t.after(()=>rm(dir,{recursive:true}))
  const output=join(dir,'output'),publication=join(dir,'assets')
  const options={output,publication,cdn:'https://assets.example.org',release:'gha-123-1'}
  const digest=await build(options)
  const manifest=await readFile(join(publication,'publication.json'))
  assert.equal(hash(manifest),digest)
  const {objects}=JSON.parse(manifest)
  assert.equal(objects.length,16)
  const expected=new Set(['play.js','allocation.mjs','fans.mjs','layout.mjs','motion.mjs','resolution.mjs',
    'speech.mjs','world.mjs','crowd.css','neoprint.js','art/eye.webp','art/hand.webp','art/hat.webp',
    'art/sky.webp','art/soot.webp','art/title.webp'])
  const graph=new Set()
  const urls=new Set(objects.map(o=>o.url))
  for(const file of objects){
    const [,id,name]=/^site-assets\/bundle\/([a-f0-9]{64})\/(.*)$/.exec(file.key)
    graph.add(id)
    assert(expected.delete(name))
    assert.equal(file.url,options.cdn+'/'+file.key)
    assert.equal(file.cacheControl,'public, max-age=31536000, immutable')
    const bytes=await readFile(join(publication,file.key))
    assert.equal(hash(bytes),file.sha256)
    assert.equal(bytes.length,file.size)
    if(name.endsWith('js')){
      for(const [,path] of bytes.toString().matchAll(/(?:from |import\()['"](\.\/[^'"]+)['"]/g))
        assert(urls.has(new URL(path,file.url).href))
    }
  }
  assert.equal(graph.size,1)
  assert.equal(expected.size,0)
  assert.deepEqual(await readdir(join(output,'static')),['index.html'])
  const html=await readFile(join(output,'static/index.html'),'utf8')
  assert(html.includes('data-dpl-id="gha-123-1"'))
  assert(!/(?:src|href)="\//.test(html))
  for(const [,url] of html.matchAll(/(?:src|href)="(https:\/\/assets[.]example[.]org\/[^"]+)"/g))assert(urls.has(url))
  const modules=Array.from(html.matchAll(/rel="modulepreload" href="([^"]+)"/g),m=>m[1])
  assert.deepEqual(modules.sort(),[...urls].filter(url=>url.endsWith('.mjs')).sort())
  assert(!html.includes('/neoprint.js'))
  assert.match(html,/<img src="[^"]+\/title.webp"[^>]+fetchpriority="high"/)
  assert.match(html,/<button id="count"[^>]+aria-label="Open fan register"/)
  const {routes}=JSON.parse(await readFile(join(output,'config.json')))
  const {headers}=routes[0]
  assert.equal(headers['Cache-Control'],'private, no-store')
  for(const name of ['crowd.css','art/title.webp']){
    const file=objects.find(o=>o.key.endsWith('/'+name))
    assert(headers.Link.includes('<'+file.url+'>; rel=preload'))
    assert(html.includes(file.url))
  }
  const fn=join(output,'functions/game.func')
  const config=JSON.parse(await readFile(join(fn,'.vc-config.json')))
  assert.equal(typeof (await import(pathToFileURL(join(fn,config.handler)))).default,'function')
  assert(!(await readdir(fn,{recursive:true})).some(name=>/\.webp$|catalogue\.json$|\.sqlite$|\.env$/.test(name)))
  await assert.rejects(build(options),{code:'EEXIST'})
})
