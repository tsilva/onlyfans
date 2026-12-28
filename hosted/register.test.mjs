import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,rmSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {join,resolve} from 'node:path'
import {once} from 'node:events'
import http from 'node:http'
import {Pool} from 'pg'
import {localCatalogue} from '../catalogue.mjs'
import {createHandler} from './handler.mjs'
import {prepare} from './store.mjs'
import {sessions} from './session.mjs'

const sample=await localCatalogue(new URL('../sample',import.meta.url).pathname)
const guard={siteKey:'fixture',verify:async token=>token==='ok'}
const hostname='fans.example'
const portrait=sample.data.portraits
const data={...sample.data,roster:{first:3,interval:2,through:3,laterInterval:4,
  historicalOrder:[portrait[3].key,portrait[1].key]}}

test('disposable PostgreSQL register across workers',async t=>{
  const bin=execFileSync('pg_config',['--bindir'],{encoding:'utf8'}).trim()
  const root=mkdtempSync(resolve('.register-test-'))
  const cluster=join(root,'db')
  const pg=(name,...args)=>execFileSync(join(bin,name),args,{stdio:'pipe'})
  let running=false
  t.after(()=>{
    if(running)pg('pg_ctl','-D',cluster,'-w','stop')
    rmSync(root,{recursive:true})
  })
  pg('initdb','-D',cluster,'--auth-local=trust','--auth-host=reject','--username=fixture','--no-locale','--encoding=UTF8')
  pg('pg_ctl','-D',cluster,'-l',join(root,'pg.log'),'-o',"-c listen_addresses='' -k "+root,'-w','start')
  running=true
  const pools=[1,2].map(()=>new Pool({host:root,user:'fixture',database:'postgres',port:5432}))
  const stores=await Promise.all(pools.map(p=>prepare(p,data)))
  let now=1000
  const [a,b]=pools.map((p,i)=>sessions(p,data,stores[i],guard,()=>now))
  const connect=async(owner=randomUUID())=>{
    const channel=randomUUID()
    const {sid}=await a(owner,null,channel,'open','fixture')
    return (op,arg,worker=b)=>worker(owner,sid,channel,op,arg)
  }
  try{
    const first=await connect(),second=await connect()
    for(const visit of [first,second]){
      await visit('resume')
      await visit('start')
    }
    await assert.rejects(first('claim'),{status:409})
    now+=5000
    assert.equal((await first('pulse',null,a)).blown,5000)
    await second('pulse')
    now+=5000
    const device='a'.repeat(32)
    const claims=await Promise.all([first,second].map(async (visit,i)=>{
      const {challenge}=await visit('claim')
      return (await visit('verified',{device,challenge},i?a:b)).id
    }))
    assert.deepEqual(claims.filter(Boolean),[1])
    const [winner,other]=claims[0]?[first,second]:[second,first]
    assert.equal((await other('pulse')).id,0)
    await assert.rejects(other('message','wrong owner'),{status:403})
    assert.equal((await winner('pulse')).events.assigned.id,1)
    await winner('message','Hello')
    now+=5000
    const {events:{repair}}=await winner('pulse',null,a)
    assert.ok(repair.ticket)
    now+=300
    await winner('shown/'+repair.ticket)
    now+=3000
    await winner('pulse',null,a)
    now+=3000
    assert.ok((await winner('pulse')).events.ready)
    const idle=await connect()
    await idle('resume')
    await idle('start')
    now+=20000
    assert.equal((await idle('pulse')).blown,6000)
    await assert.rejects(idle('claim'),{status:409})
    const servers=await Promise.all(pools.map(async pool=>{
      const server=http.createServer(await createHandler({pool,guard,hostname,catalogue:{...sample,data},clock:()=>now}))
      server.listen(0,'127.0.0.1')
      await once(server,'listening')
      return server
    }))
    const request=(i,path,options={})=>new Promise((resolve,reject)=>{
      const req=http.request({hostname:'127.0.0.1',port:servers[i].address().port,path,
        method:options.method,headers:{Host:hostname,...options.headers}},resolve)
      req.on('error',reject)
      req.end(options.body)
    })
    try{
      const events=await request(0,'/events')
      assert.equal(events.statusCode,200)
      const cookie=events.headers['set-cookie'][0].split(';')[0]
      let block=''
      for await(const chunk of events.iterator({destroyOnReturn:false})){
        block+=chunk
        if(block.includes('event: session')&&block.endsWith('\n\n'))break
      }
      const state=JSON.parse(block.match(/^data: (.+)$/m)[1])
      const headers={cookie,'X-Play':state.channel}
      const get=path=>request(1,'/events/'+state.sid+'/'+path,{headers})
      const read=async r=>{const chunks=[];for await(const c of r)chunks.push(c);return Buffer.concat(chunks)}
      assert.equal((await request(1,'/events/'+state.sid+'/roster')).statusCode,404)
      assert.deepEqual(JSON.parse(await read(await get('roster'))),{size:3,ids:[1]})
      assert.equal((await get('portrait/2')).statusCode,404)
      assert.equal((await get('portrait/1')).statusCode,200)
      assert.equal((await get('verified')).statusCode,404)
      assert.equal((await request(1,state.model.src,{headers})).statusCode,200)
      assert.equal((await request(1,'/events/'+state.sid+'/verified',{method:'POST',headers})).statusCode,404)
      const post=(path,body='')=>request(1,'/events/'+state.sid+'/'+path,{headers,method:'POST',body})
      await post('resume')
      await post('start')
      now+=5000
      await post('stop')
      await post('resume')
      await post('start')
      now+=5000
      const claim=token=>post('claim',JSON.stringify({device:'b'.repeat(32),token}))
      assert.equal((await claim('wrong')).statusCode,422)
      now+=2000
      assert.deepEqual(JSON.parse(await read(await claim('ok'))),{id:2})
      assert.deepEqual(JSON.parse(await read(await get('roster'))),{size:3,ids:[1,2]})
      events.destroy()
    }finally{
      for(const server of servers){
        server.closeAllConnections()
        await new Promise(resolve=>server.close(resolve))
      }
    }
  }finally{await Promise.all(pools.map(p=>p.end()))}
})
