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
  assert.equal(objects.length,21)
  const expected=new Set(['play.js','allocation.mjs','fans.mjs','layout.mjs','motion.mjs','resolution.mjs',
    'speech.mjs','world.mjs','crowd.css','neoprint.js','art/eye.webp','art/hand.webp','art/hat.webp',
    'art/of.png','art/share.png','art/sky-portrait.webp','art/title-750.webp','art/title-1125.webp',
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
  const stage=html.match(/<script type="module" src="([^"]+\/world.mjs)"/)[1]
  assert(html.indexOf(stage)<html.indexOf('/play.js'))
  assert.deepEqual([...modules,stage].sort(),[...urls].filter(url=>url.endsWith('.mjs')).sort())
  assert(!html.includes('/neoprint.js'))
  assert.match(html,/<img src="[^"]+\/title.webp"[^>]+fetchpriority="high"/)
  assert.match(html,/<button id="count"[^>]+aria-label="Open fan registry"/)
  const {routes}=JSON.parse(await readFile(join(output,'config.json')))
  const route=path=>routes.find(r=>new RegExp(r.src).test(path))
  assert.equal(route('/typesetter').dest,'/game')
  assert.equal(route('/typesetter/').dest,'/game')
  assert.equal(route('/screen.html').status,404)
  const personal=route('/')
  assert.equal(personal.dest,'/game')
  assert.deepEqual(personal.has,[{type:'cookie',key:'__Host-variant'}])
  assert.equal(personal.headers['Cache-Control'],'private, no-store')
  assert.equal(personal.headers['Cloudflare-CDN-Cache-Control'],undefined)
  const {headers}=routes[1]
  const inline=html.match(/<script>([^]*?)<\/script>/)[1]
  assert(html.indexOf(inline)<html.indexOf('rel="stylesheet"'))
  assert(html.indexOf(inline)<html.indexOf('type="module"'))
  const hashSource="'sha256-"+createHash('sha256').update(inline).digest('base64')+"'"
  for(const route of routes.slice(0,3)){
    const scripts=route.headers['Content-Security-Policy'].split(';').find(part=>part.includes('script-src'))
    assert(scripts.includes(hashSource))
    assert(!scripts.includes("'unsafe-inline'"))
  }
  assert.equal(routes[1].src,'^/$')
  assert.equal(headers['Cache-Control'],'public, max-age=0, must-revalidate')
  assert.equal(headers['Cloudflare-CDN-Cache-Control'],'public, max-age=86400')
  assert.equal(routes[2].headers['Cache-Control'],'private, no-store')
  assert(!routes.slice(2).some(r=>r.headers?.['Cloudflare-CDN-Cache-Control']))
  assert(!headers.Link.includes('as=image'))
  const sets=[...html.matchAll(/srcset="([^"]+)"/g)].map(m=>m[1])
  assert.equal(sets.length,3)
  assert.equal(sets[0],sets[2])
  assert.equal(sets[0].split(', ').length,3)
  for(const set of sets)for(const item of set.split(', '))assert(urls.has(item.split(' ')[0]))
  const image=name=>objects.find(o=>o.key.endsWith('/art/'+name)).url
  assert(html.includes('rel="icon" type="image/png" sizes="96x96" href="'+image('of.png')+'"'))
  for(const property of ['og:image','twitter:image'])assert(html.includes('"'+property+'" content="'+image('share.png')+'"'))
  const title=html.match(/<title>([^<]+)<\/title>/)[1]
  const description=html.match(/<meta name="description" content="([^"]+)">/)[1]
  for(const prefix of ['og','twitter']){
    assert(html.includes('"'+prefix+':title" content="'+title+'"'))
    assert(html.includes('"'+prefix+':description" content="'+description+'"'))
    assert(html.includes('"'+prefix+':image:alt" content="White OF monogram on a blue circle."'))
  }
  assert(html.includes('<link rel="canonical" href="https://onlyfans.tsilva.eu/">'))
  assert(html.includes('<meta property="og:url" content="https://onlyfans.tsilva.eu/">'))
  const style=objects.find(o=>o.key.endsWith('/crowd.css'))
  const css=await readFile(join(publication,style.key),'utf8')
  assert.doesNotMatch(css,/data:image\/(?!svg\+xml)/i)
  assert(!css.includes('/events/'))
  assert(headers.Link.includes('<'+style.url+'>; rel=preload'))
  assert(html.includes(style.url))
  const sizes=[...html.matchAll(/sizes="([^"]+)"/g)].map(m=>m[1]).filter(value=>value.includes('vw'))
  assert.equal(sizes.length,2)
  assert.equal(sizes[0],sizes[1])
  for(const [name,width,height] of [['of.png',96,96],['share.png',1200,630]]){
    const file=objects.find(o=>o.url===image(name))
    assert.equal(file.contentType,'image/png')
    const bytes=await readFile(join(publication,file.key))
    assert.equal(bytes.readUInt32BE(16),width)
    assert.equal(bytes.readUInt32BE(20),height)
    // Both the favicon and the card must keep their white background.
    assert.equal(bytes[25]&4,0,name+' has a PNG alpha channel')
    for(let offset=8;offset<bytes.length;offset+=12+bytes.readUInt32BE(offset)){
      assert.notEqual(bytes.toString('ascii',offset+4,offset+8),'tRNS',name+' has PNG transparency')
    }
  }
  const fn=join(output,'functions/game.func')
  assert.equal(await readFile(join(fn,'home.html'),'utf8'),html)
  const config=JSON.parse(await readFile(join(fn,'.vc-config.json')))
  assert.equal(config.supportsResponseStreaming,undefined)
  assert.equal(config.maxDuration,60)
  assert.equal(typeof (await import(pathToFileURL(join(fn,config.handler)))).default,'function')
  assert(!(await readdir(fn,{recursive:true})).some(name=>/\.webp$|catalogue\.json$|\.sqlite$|\.env$/.test(name)))
  await assert.rejects(build(options),{code:'EEXIST'})
})
