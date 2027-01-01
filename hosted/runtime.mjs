import {Pool} from 'pg'
import {readFile} from 'node:fs/promises'
import {readR2,r2} from '../r2.mjs'
import {turnstile} from '../turnstile.mjs'
import {createHandler} from './handler.mjs'
import {registrySnapshot} from './store.mjs'

// Warm workers check for authoring updates on demand. Share one refresh,
// keep the current handler on failure and never put a timer in the background.
export function storyHandler(current,handle,load,build,clock=Date.now){
  let due=clock()+60000,pending
  async function refresh(){
    try{
      const next=await load(current)
      if(next!==current){
        const replacement=await build(next)
        handle=replacement
        current=next
      }
    }catch{
      console.error('Catalogue refresh failed')
    }finally{
      due=clock()+60000
      pending=undefined
    }
  }
  return async(req,res)=>{
    const opening=/^\/events(?:\?|$)/.test(req.url)
    if(!opening&&clock()>=due)await (pending??=refresh())
    return handle(req,res)
  }
}

let ready
async function start(env){
  if(env.VERCEL_ENV!=='production')throw Error('Production bindings required')
  const url=new URL(env.DATABASE_URL)
  if(!['postgres:','postgresql:'].includes(url.protocol)||!url.hostname.endsWith('.neon.tech')||
    !url.hostname.includes('-pooler.')||!url.password)throw Error('Pooled Neon database required')
  const guard=turnstile(env)
  // Set explicit TLS options instead of accepting arbitrary URI parameters.
  url.search=''
  const pool=new Pool({connectionString:url.href,ssl:{rejectUnauthorized:true},max:3,
    idleTimeoutMillis:10000,connectionTimeoutMillis:5000,allowExitOnIdle:true})
  pool.on('error',()=>console.error('Database connection interrupted'))
  try{
    const store=r2(env)
    const [catalogue,snapshot,home]=await Promise.all([
      readR2(store),registrySnapshot(pool),readFile(new URL('../home.html',import.meta.url),'utf8')
    ])
    const build=(next,registry)=>createHandler({pool,catalogue:next,snapshot:registry,guard,home,hostname:env.TURNSTILE_HOSTNAME})
    return storyHandler(catalogue,await build(catalogue,snapshot),previous=>readR2(store,undefined,previous),build)
  }
  catch(error){await pool.end();throw error}
}

export default async function runtime(req,res){
  try{
    ready??=start(process.env).catch(error=>{ready=undefined;throw error})
    const handle=await ready
    await handle(req,res)
  }catch{
    if(!res.headersSent)res.writeHead(503,{'Cache-Control':'private, no-store'})
    res.end()
  }
}
