import {Pool} from 'pg'
import {readFile} from 'node:fs/promises'
import {readR2,r2} from '../r2.mjs'
import {turnstile} from '../turnstile.mjs'
import {createHandler} from './handler.mjs'
import {registrySnapshot} from './store.mjs'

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
    const [catalogue,snapshot,home]=await Promise.all([
      readR2(r2(env)),registrySnapshot(pool),readFile(new URL('../home.html',import.meta.url),'utf8')
    ])
    return await createHandler({pool,catalogue,snapshot,guard,home,hostname:env.TURNSTILE_HOSTNAME})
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
