import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {cp,lstat,mkdir,readFile,realpath,writeFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'

const root=fileURLToPath(new URL('../',import.meta.url))
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const types={mjs:'text/javascript',js:'text/javascript',webp:'image/webp',css:'text/css'}
const client=['play.js','allocation.mjs','fans.mjs','layout.mjs','motion.mjs','resolution.mjs',
  'speech.mjs','world.mjs','crowd.css',...['eye','hand','hat','sky','soot','title'].map(n=>'art/'+n+'.webp')]
const server=['catalogue.mjs','game.mjs','r2.mjs','roster.mjs','turnstile.mjs','public/layout.mjs',
  'public/speech.mjs','hosted/handler.mjs','hosted/runtime.mjs','hosted/session.mjs','hosted/store.mjs','hosted/schema.sql']

async function read(path){
  const source=join(root,path)
  assert.equal(await realpath(source),source)
  assert((await lstat(source)).isFile())
  return readFile(source)
}
async function put(file,bytes){
  await mkdir(dirname(file),{recursive:true})
  await writeFile(file,bytes,{flag:'wx'})
}

// Build a fresh Vercel output and separate, immutable public asset package.
// Only public browser settings enter this step. It has no upload or deployment access.
export async function build({output,publication,cdn,release,sentry}){
  assert.match(release,/^gha-[1-9]\d*-[1-9]\d*$/)
  assert.match(cdn,/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+$/)
  if(sentry)assert.match(sentry,/^https:\/\/o\d+\.ingest(?:\.(?:us|de))?\.sentry\.io$/)
  await mkdir(output)
  await mkdir(publication)
  const files=new Map()
  for(const name of client)files.set(name,await read('public/'+name))
  const license=await read('node_modules/@neoprintjs/core/LICENSE')
  const module=await read('node_modules/@neoprintjs/core/dist/index.js')
  files.set('neoprint.js',Buffer.concat([Buffer.from('/*! '+license+' */\n'),module]))
  const pairs=[...files].map(([name,bytes])=>[name,digest(bytes)]).sort(([a],[b])=>a<b?-1:a>b?1:0)
  const prefix='site-assets/bundle/'+digest(JSON.stringify(pairs))+'/'
  const objects=[]
  for(const [name,sha256] of pairs){
    const bytes=files.get(name),key=prefix+name
    const contentType=types[name.split('.').at(-1)]
    if(contentType!=='image/webp')assert(!/sourceMappingURL\s*=\s*data:/i.test(bytes.toString()))
    await put(join(publication,key),bytes)
    objects.push({key,contentType,sha256,size:bytes.length,url:cdn+'/'+key,
      cacheControl:'public, max-age=31536000, immutable'})
  }
  const manifest=JSON.stringify({objects})+'\n'
  await put(join(publication,'publication.json'),manifest)
  // Discover the static module graph alongside play.js. The fingerprinting
  // library remains a dynamic import, only after the player earns a face.
  const modules=client.filter(name=>name.endsWith('.mjs'))
    .map(name=>'<link rel="modulepreload" href="/'+name+'">').join('\n')
  const html=(await read('public/index.html')).toString()
    .replace('<html ','<html data-dpl-id="'+release+'" ')
    .replace('<head>','<head>\n<meta name="release" content="'+release+'">\n<link rel="preconnect" href="'+cdn+'" crossorigin>')
    .replace('</head>',modules+'\n</head>')
    .replace(/(src|href)="\/([^"]+)"/g,(_,attr,name)=>{
      assert(files.has(name),'Unregistered interface asset')
      return attr+'="'+cdn+'/'+prefix+name+'"'
    })
  await put(join(output,'static/index.html'),html)
  const fn=join(output,'functions/game.func')
  for(const path of server)await put(join(fn,path),await read(path))
  for(const path of ['node_modules/aws4fetch','hosted/node_modules']){
    await cp(join(root,path),join(fn,path),{recursive:true,filter:path=>!path.endsWith('.map')})
  }
  await put(join(fn,'.vc-config.json'),JSON.stringify({
    runtime:'nodejs24.x',handler:'hosted/runtime.mjs',launcherType:'Nodejs',
    shouldAddHelpers:false,supportsResponseStreaming:true,maxDuration:270
  }))
  const challenge='https://challenges.cloudflare.com'
  const tags=sentry?' https://www.googletagmanager.com':''
  const analytics=sentry?' https://static.cloudflareinsights.com':''
  const metrics=sentry?' '+sentry+' https://*.google-analytics.com https://*.analytics.google.com'+tags:''
  const links=['<'+cdn+'>; rel=preconnect; crossorigin',
    '<'+cdn+'/'+prefix+'crowd.css>; rel=preload; as=style; crossorigin',
    '<'+cdn+'/'+prefix+'art/title.webp>; rel=preload; as=image; crossorigin; fetchpriority=high']
  const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer',
    'X-Content-Type-Options':'nosniff','Link':links.join(', '),
    'Content-Security-Policy':"default-src 'self'; base-uri 'none'; frame-ancestors 'self'; form-action 'none'; "+
      "script-src 'self' "+cdn+' '+challenge+tags+analytics+"; frame-src "+challenge+"; img-src 'self' data: blob: "+cdn+metrics+
      "; connect-src 'self' "+challenge+metrics+"; style-src 'self' 'unsafe-inline' "+cdn}
  await put(join(output,'config.json'),JSON.stringify({version:3,routes:[
    {src:'^/(?:index[.]html)?$',headers,dest:'/index.html'},
    {src:'^/events(?:/.*)?$',dest:'/game'},
    {src:'^/.*$',status:404}
  ]}))
  return digest(manifest)
}
