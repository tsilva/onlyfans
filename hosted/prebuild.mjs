import {gamePage,openingHash} from '../opening.mjs'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {cp,lstat,mkdir,readFile,realpath,writeFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'

const root=fileURLToPath(new URL('../',import.meta.url))
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const types={mjs:'text/javascript',js:'text/javascript',webp:'image/webp',png:'image/png',css:'text/css'}
const client=['play.js','allocation.mjs','fans.mjs','layout.mjs','motion.mjs','resolution.mjs',
  'speech.mjs','world.mjs','crowd.css','art/of.png','art/share.png',
  ...['title-750','title-1125','sky-portrait','eye','hand','hat','sky','soot','title'].map(n=>'art/'+n+'.webp')]
const server=['milestones.mjs','screens.mjs','screen.html','keys.wav','catalogue.mjs','debug.mjs','game.mjs','r2.mjs','roster.mjs','turnstile.mjs','public/layout.mjs',
  'public/speech.mjs','identity.mjs','hosted/handler.mjs','hosted/runtime.mjs','hosted/session.mjs','hosted/store.mjs','hosted/schema.sql']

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
    if(!contentType.startsWith('image/'))assert(!/sourceMappingURL\s*=\s*data:/i.test(bytes.toString()))
    await put(join(publication,key),bytes)
    objects.push({key,contentType,sha256,size:bytes.length,url:cdn+'/'+key,
      cacheControl:'public, max-age=31536000, immutable'})
  }
  const manifest=JSON.stringify({objects})+'\n'
  await put(join(publication,'publication.json'),manifest)
  // Discover the static module graph alongside play.js. The fingerprinting
  // library remains a dynamic import, only after the player earns a face.
  const modules=client.filter(name=>name.endsWith('.mjs')&&!['world.mjs','layout.mjs','resolution.mjs'].includes(name))
    .map(name=>'<link rel="modulepreload" href="/'+name+'">').join('\n')
  function asset(name){
    assert(files.has(name),'Unregistered interface asset')
    return cdn+'/'+prefix+name
  }
  const html=gamePage((await read('public/index.html')).toString())
    .replace('<html ','<html data-dpl-id="'+release+'" ')
    .replace('<head>','<head>\n<meta name="release" content="'+release+'">\n<link rel="preconnect" href="'+cdn+'" crossorigin>')
    .replace('</head>',modules+'\n</head>')
    .replace(/(src|href|content)="\/([^"]+)"/g,(_,attr,name)=>attr+'="'+asset(name)+'"')
    .replace(/srcset="([^"]+)"/g,(_,candidates)=>'srcset="'+
      candidates.replace(/(^|,\s*)\/([^,\s]+)/g,(_,separator,name)=>separator+asset(name))+'"')
  await put(join(output,'static/index.html'),html)
  const fn=join(output,'functions/game.func')
  await put(join(fn,'home.html'),html)
  for(const path of server)await put(join(fn,path),await read(path))
  for(const path of ['node_modules/aws4fetch','hosted/node_modules']){
    await cp(join(root,path),join(fn,path),{recursive:true,filter:path=>!path.endsWith('.map')})
  }
  await put(join(fn,'.vc-config.json'),JSON.stringify({
    runtime:'nodejs24.x',handler:'hosted/runtime.mjs',launcherType:'Nodejs',
    shouldAddHelpers:false,maxDuration:60
  }))
  const challenge='https://challenges.cloudflare.com'
  const tags=sentry?' https://www.googletagmanager.com':''
  const analytics=sentry?' https://static.cloudflareinsights.com':''
  const metrics=sentry?' '+sentry+' https://*.google-analytics.com https://*.analytics.google.com'+tags:''
  const links=['<'+cdn+'>; rel=preconnect; crossorigin',
    '<'+asset('crowd.css')+'>; rel=preload; as=style; crossorigin']
  const policy=JSON.parse(await read('hosted/cache.json'))
  const home=Object.fromEntries(policy.headers.find(rule=>rule.source==='/').headers.map(({key,value})=>[key,value]))
  const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer',
    'X-Content-Type-Options':'nosniff','Link':links.join(', '),
    'Content-Security-Policy':"default-src 'self'; base-uri 'none'; frame-ancestors 'self'; form-action 'none'; "+
      "script-src 'self' "+openingHash+' '+cdn+' '+challenge+tags+analytics+"; frame-src "+challenge+"; img-src 'self' data: blob: "+cdn+metrics+
      "; connect-src 'self' "+challenge+metrics+"; style-src 'self' 'unsafe-inline' "+cdn}
  await put(join(output,'config.json'),JSON.stringify({version:3,routes:[
    {src:'^/(?:index[.]html)?$',has:[{type:'cookie',key:'__Host-variant'}],headers,dest:'/game'},
    {src:'^/$',headers:{...headers,...home},dest:'/index.html'},
    {src:'^/index[.]html$',headers,dest:'/index.html'},
    {src:'^/events(?:/.*)?$',dest:'/game'},
    {src:'^/[a-z][a-z0-9-]{0,62}/?$',dest:'/game'},
    {src:'^/.*$',status:404}
  ]}))
  return digest(manifest)
}
