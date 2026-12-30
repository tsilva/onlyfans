import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,rmSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {join,resolve} from 'node:path'
import {EventEmitter,once} from 'node:events'
import http from 'node:http'
import {Pool} from 'pg'
import {localCatalogue} from '../catalogue.mjs'
import {artworkReader,createHandler,pulseDelay,stream} from './handler.mjs'
import {prepare,readContent} from './store.mjs'
import {portraitFrames} from '../public/resolution.mjs'
import {sessions} from './session.mjs'

const sample=await localCatalogue(new URL('../sample',import.meta.url).pathname)
const guard={siteKey:'fixture',verify:async token=>token==='ok'}
const hostname='fans.example'
const portrait=sample.data.portraits
const data={...sample.data,rules:{...sample.data.rules,clock:'input'},roster:{bands:[{start:3,end:3,every:2},{start:7,every:4}],order:[portrait[3].key,portrait[1].key]}}

test('each stream backs off quietly but reacts to events and active play',()=>{
  const next=pulseDelay(),other=pulseDelay()
  const idle={visible:true,fast:false},active={visible:true,fast:true}
  assert.deepEqual([next(idle),next(idle),next(idle),next(idle)],[2000,2000,3000,3000])
  assert.equal(other(idle),2000)
  assert.equal(next(idle,true),2000)
  assert.equal(next({visible:false}),4000)
  assert.equal(next(active),700)
  assert.equal(next(idle),2000)
  assert.equal(next(active,true),700)
})

test('artwork cache coalesces reads, retries failures and evicts by byte size',async()=>{
  const reads=[]
  const read=artworkReader({async read(key){
    reads.push(key)
    if(reads.length===1)throw Error('offline')
    return Buffer.from(key)
  }},4)
  await assert.rejects(read('aa'),/offline/)
  const [first,second]=await Promise.all([read('aa'),read('aa')])
  assert.equal(first,second)
  for(const key of ['bb','aa','cc','bb','large','large'])assert.equal((await read(key)).toString(),key)
  assert.deepEqual(reads,['aa','aa','bb','cc','bb','large','large'])
})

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
  // Pool.end() may resolve while idle clients are still closing their sockets.
  // Wait for the driver to finish before the disposable cluster is stopped.
  const closed=[]
  for(const pool of pools)pool.on('connect',client=>closed.push(once(client,'end')))
  const stores=await Promise.all(pools.map(p=>prepare(p,data)))
  let now=1000
  const [a,b]=pools.map((p,i)=>sessions(p,data,stores[i],guard,()=>now))
  const connect=async(owner=randomUUID())=>{
    const channel=randomUUID()
    const {sid}=await a(owner,null,channel,'open','fixture')
    return (op,arg,worker=b)=>worker(owner,sid,channel,op,arg)
  }
  try{
    const owner=randomUUID(),channel=randomUUID()
    const session=await a(owner,null,channel,'open','fixture')
    assert.deepEqual(session.roster,{size:3,ids:[]})
    assert.equal(session.registryNotice,data.registryNotice)
    assert.equal(session.allocation.letter,undefined)
    assert.equal(session.messageOffset,0)
    const sibling=await connect(owner)
    await sibling('read/1')
    assert.equal((await a(owner,session.sid,channel,'pulse')).events.mailbox.messageOffset,1)
    const send=action=>a(owner,session.sid,channel,action)
    await send('resume')
    await send('shown/'+session.bannerId)
    await sibling('resume')
    await sibling('start')
    const hit='peel/'+session.bannerId
    assert.equal(await send(hit),undefined)
    const newBanner=await sibling(hit)
    assert.notEqual(newBanner.phrase,session.phrase)
    assert.deepEqual((await send('pulse')).events.phrase,newBanner)
    assert.equal(await sibling(hit),undefined)
    await sibling('close')
    const media=session.model.src.split('/').at(-1)
    const access=(pool,index=0)=>readContent(pool,owner,session.sid,now+index,{media})
    assert.equal(await readContent(pools[0],owner,randomUUID(),now,{media}),undefined)
    assert.equal(await readContent(pools[1],randomUUID(),session.sid,now,{media}),undefined)
    const batch=await Promise.all(Array.from({length:125},(_,i)=>access(pools[i%2])))
    assert.equal(batch.filter(r=>r.allowed).length,120)
    assert(batch.every(r=>r.allowed?Boolean(r.media):r.media===null))
    assert.equal((await access(pools[0],49)).allowed,false)
    assert.equal((await access(pools[1],50)).allowed,true)
    const packet=stamp=>readContent(pools[1],owner,session.sid,now+stamp,{portraits:[1,2,3,4]})
    assert.equal((await packet(249)).allowed,false)
    assert.equal((await packet(250)).allowed,true)
    assert.equal((await access(pools[0],251)).allowed,false)
    assert.equal(await packet(120001),undefined)
    assert.equal(await access(pools[0],120001),undefined)
    const paused=await connect()
    await paused('resume')
    assert.equal((await paused('pulse')).visible,true)
    await paused('pause')
    now+=4000
    const hidden=await paused('pulse',null,a)
    assert.equal(hidden.visible,false)
    assert.equal(hidden.blown,0)
    await paused('resume')
    await paused('start')
    now+=700
    const active=await paused('pulse',null,a)
    assert.equal(active.fast,true)
    assert.equal(active.blown,700)
    await paused('close')
    // Two workers can receive the same native retry before its first
    // controls arrive. Exactly one must own the replacement channel.
    const browser=randomUUID()
    const previous=await a(browser,null,randomUUID(),'open','race')
    const otherView=await b(browser,null,randomUUID(),'open','race')
    const native=worker=>worker(browser,null,randomUUID(),'open','race',previous.viewId,previous.sid)
    const firstRetry=await native(a)
    const delayedCopy=await native(b)
    await b(browser,firstRetry.sid,firstRetry.channel,'pause')
    assert.deepEqual(delayedCopy,{overlap:true})
    const marker=previous.sid+'.'+previous.viewId+'.'+randomUUID()
    const reopen=(worker,last=marker,view)=>worker(browser,null,randomUUID(),'open','race',view,last)
    const race=await Promise.all([reopen(a),reopen(b)])
    assert.equal(race.filter(t=>t.overlap).length,1)
    const accepted=race.find(t=>!t.overlap)
    assert.equal(accepted.viewId,previous.viewId)
    await b(browser,accepted.sid,accepted.channel,'pause')
    await a(browser,accepted.sid,accepted.channel,'nearby','1')
    await b(browser,accepted.sid,accepted.channel,'resume')
    assert.deepEqual(await reopen(a),{overlap:true})
    for(const tab of [accepted,otherView])await a(browser,tab.sid,tab.channel,'pulse')
    await assert.rejects(b(browser,previous.sid,previous.channel,'resume'),{status:403})
    now+=1500
    const recovered=await reopen(b)
    assert.equal(recovered.viewId,previous.viewId)
    const distinct=await reopen(a,previous.sid+'.'+previous.viewId+'.'+randomUUID())
    assert.equal(distinct.viewId,previous.viewId)
    const alternate=randomUUID()
    assert.equal((await reopen(b,marker,alternate)).viewId,alternate)
    assert.notEqual((await reopen(a,randomUUID()+'.'+previous.viewId+'.'+randomUUID())).viewId,previous.viewId)
    // An old, unlabelled session can cover independent tabs.
    const bare=await reopen(a,previous.sid)
    assert.notEqual((await reopen(b,previous.sid)).viewId,bare.viewId)
    await a(browser,distinct.sid,distinct.channel,'pulse')
    // A native retry from an older tab immediately pauses and subscribes.
    // Reproduce several minutes across independent workers without real waits.
    const idleOwner=randomUUID(),originalView=randomUUID()
    const {sid:originalSid}=await a(idleOwner,null,originalView,'open','retry-test')
    await a(idleOwner,originalSid,originalView,'close')
    const retry=async(last=originalSid)=>{
      const key=randomUUID()
      const state=await a(idleOwner,null,key,'open','retry-test',undefined,last)
      assert.equal(state.sid,originalSid)
      const act=(op,arg)=>b(idleOwner,state.sid,key,op,arg)
      await act('pause')
      await act('nearby','1')
      return act
    }
    const sent=[],counts={},began=now
    const response=Object.assign(new EventEmitter(),{
      writeHead(status){assert.equal(status,200)},
      write(chunk){sent.push(chunk)},
      end(){sent.push('end')}
    })
    let oldChannel
    await stream(response,async(sid,key,op,...args)=>{
      const result=await a(idleOwner,sid,key,op,...args)
      counts[op]=(counts[op]??0)+1
      if(op==='open'){
        oldChannel=key
        await b(idleOwner,result.sid,key,'pause')
        await b(idleOwner,result.sid,key,'nearby','1')
      }
      if(op==='renew')assert.deepEqual(result,{renewed:true})
      return result
    },'retry-test','fixture',undefined,originalSid,async ms=>{
      now+=ms
      assert.ok(now-began<180000)
    })
    assert.deepEqual(counts,{open:1,pulse:7,renew:18})
    assert.deepEqual(sent.slice(-2),['retry: 100000\n\n','end'])
    assert.equal(now-began,96700)
    await assert.rejects(b(idleOwner,originalSid,oldChannel,'resume'),{status:403})
    now+=100000
    const retryLabel=sent[0].match(/^id: (.+)$/m)[1]
    const returning=await retry(retryLabel)
    await returning('resume')
    assert.ok((await returning('renew',0)).events.sync)
    await returning('pause')
    for(let i=0;i<41;i++){
      now+=4000
      assert.equal((await returning('pulse',0)).visible,false)
    }
    await returning('close')
    const fresh=await retry(randomUUID())
    const peer=await connect(idleOwner)
    await peer('resume')
    const shared=await fresh('renew',0)
    assert.equal(shared.visible,false)
    assert.equal(shared.renewable,false)
    await peer('close')
    for(let i=0;i<41;i++){
      now+=4000
      assert.equal((await fresh('pulse',0)).visible,false)
    }
    await fresh('close')
    await assert.rejects(fresh('renew',0),{status:403})
    const delayedChannel=randomUUID()
    await a(idleOwner,null,delayedChannel,'open','retry-test',undefined,originalSid)
    const delayed=(op,arg)=>b(idleOwner,originalSid,delayedChannel,op,arg)
    for(let i=1;i<=41;i++){
      now+=4000
      if(i===4){
        await delayed('pause')
        await delayed('nearby','1')
      }
      assert.equal((await delayed('pulse',0)).visible,false)
    }
    await delayed('close')
    const pending=await retry()
    await pending('read/1')
    assert.ok((await pending('renew',0)).events.mailbox)
    await pending('close')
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
    const duplicate=await other('pulse',0)
    assert.deepEqual(duplicate.events.roster,{size:3,ids:[1]})
    assert.equal(duplicate.id,0)
    assert.equal(duplicate.events.ownership.id,null)
    assert.equal(duplicate.events.ownership.allocation.duplicate,true)
    await assert.rejects(other('message','wrong owner'),{status:403})
    const {ownership:assigned}=(await winner('pulse')).events
    assert.equal(assigned.id,1)
    assert.deepEqual(assigned.allocation.letter,data.assignment)
    await assert.rejects(other('username','test'),{status:403})
    // Reopen a register from before usernames, with a claim already present.
    await pools[0].query('DROP TABLE fan_game.usernames,fan_game.interactions')
    await Promise.all(pools.map(p=>prepare(p,data)))
    await assert.rejects(winner('username','fan002'),{status:400})
    await winner('username','North')
    await assert.rejects(winner('username','spam'),{status:429})
    await winner('message','Hello')
    await other('nearby','1,2')
    const pulse=await other('pulse',1,a)
    assert.equal(pulse.events.roster,undefined)
    assert.equal(pulse.total,1)
    assert.deepEqual(pulse.nearby,[{id:1,text:'Hello',username:'North'}])
    now+=5000
    const {events:{transition}}=await winner('pulse',null,a)
    assert.ok(transition.ticket)
    assert.equal(transition.model,undefined)
    assert.equal(transition.note,undefined)
    now+=data.rules.delay
    const revealed=(await winner('pulse',null,b)).events.transition
    assert.ok(revealed.note.sprite)
    assert.equal(revealed.ticket,transition.ticket)
    await winner('shown/'+transition.ticket)
    assert.equal(revealed.spanMs,(data.rules.wait-data.rules.delay)/data.rules.rate)
    now+=revealed.spanMs-1
    assert.equal((await winner('pulse',null,a)).events.ready,undefined)
    now+=1
    assert.ok((await winner('pulse')).events.ready)
    const idle=await connect()
    await idle('resume')
    await idle('start')
    now+=20000
    assert.equal((await idle('pulse')).blown,6000)
    await assert.rejects(idle('claim'),{status:409})
    // Disconnect notifications can arrive late. Keep the eight-tab cap
    // while allowing a reload to take the place of an expired lease.
    const visitor=randomUUID()
    const openTab=()=>a(visitor,null,randomUUID(),'open','tabs')
    const original=await openTab()
    for(let i=1;i<8;i++)await openTab()
    await assert.rejects(openTab(),{status:429})
    const replacement=await b(visitor,null,randomUUID(),'open','tabs',original.viewId)
    assert.equal(replacement.sid,original.sid)
    assert.equal(replacement.viewId,original.viewId)
    assert.notEqual(replacement.channel,original.channel)
    await assert.rejects(openTab(),{status:429})
    now+=6001
    assert.equal((await openTab()).sid,original.sid)
    // During fast reloads the old worker can keep pulsing long after its
    // browser has gone away. No disconnect, lease expiry or clock advance.
    const reloader=randomUUID(),viewId=randomUUID()
    const reloadView=worker=>worker(reloader,null,randomUUID(),'open','tabs',viewId)
    const siblingTab=await a(reloader,null,randomUUID(),'open','tabs')
    const attempts=[]
    for(let i=0;i<20;i++)attempts.push(await reloadView(i%2?a:b))
    const current=attempts.at(-1)
    assert.equal(current.sid,siblingTab.sid)
    assert.equal(new Set(attempts.map(t=>t.channel)).size,20)
    for(const old of attempts.slice(0,-1)){
      await assert.rejects(a(reloader,old.sid,old.channel,'pulse'),{status:403})
      await assert.rejects(b(reloader,old.sid,old.channel,'close'),{status:403})
    }
    for(const tab of [siblingTab,current]){
      await a(reloader,tab.sid,tab.channel,'resume')
      assert.equal((await b(reloader,tab.sid,tab.channel,'pulse')).visible,true)
    }
    // An idle close releases only this channel. After all views sleep past
    // session expiry the same owner gets saved progress on a fresh stream.
    await b(reloader,current.sid,current.channel,'close')
    assert.equal((await a(reloader,siblingTab.sid,siblingTab.channel,'pulse')).visible,true)
    await a(reloader,siblingTab.sid,siblingTab.channel,'start')
    now+=700
    await b(reloader,siblingTab.sid,siblingTab.channel,'stop')
    await a(reloader,siblingTab.sid,siblingTab.channel,'read/1')
    await b(reloader,siblingTab.sid,siblingTab.channel,'close')
    now+=120001
    const awake=await reloadView(a)
    assert.notEqual(awake.sid,current.sid)
    assert.notEqual(awake.channel,current.channel)
    assert.equal(awake.allocation.blown,700)
    assert.equal(awake.messageOffset,1)
    await b(reloader,awake.sid,awake.channel,'resume')
    assert.equal((await a(reloader,awake.sid,awake.channel,'pulse')).visible,true)
    const requests=[]
    const servers=await Promise.all(pools.map(async pool=>{
      const effectMp3=Buffer.from('ID3 test sound').toString('base64')
      const program={id:'proofs',modes:[{from:0,prompt:'Ink?'}],rules:[
        {on:['blue'],step:1,text:'Dipped.'},{on:['roll'],from:1,step:2,text:'Printed.'}],
        views:[{title:'Studio',path:'/studio',step:2,scene:{requiresFace:true,src:portrait[0].src,
          alt:'Press',action:'Roll',area:[10,10,20,20]},idle:{period:2000,effectMp3},
          sequence:{image:portrait[1].src,effectMp3,closeMp3:effectMp3,close:'Done',lines:[{text:'Blue ink.',mirror:false}]}}],
        annotation:{from:1,until:2,text:'Wet paint'}}
      const screens=data.screens.map(s=>({...s,program,scene:{src:portrait[0].src,alt:'Dot',action:'Print',area:[0,0,50,50],
        requiresFace:true,dialogues:[{action:'Proofread',area:[50,0,50,50],lines:['A missing comma.']},
          {action:'Inspect',area:[0,50,50,50],lines:['Proof.'],conversation:{id:'sheet',speaker:'Press',
            outline:[[0,0],[4,0],[0,4]],exchanges:[{question:'Ink?',reply:'Red.'},{reply:'Blue.'}]}}]}}))
      const handle=await createHandler({pool,guard,hostname,home:'<head></head>',
        catalogue:{...sample,data:{...data,screens}},clock:()=>now})
      const server=http.createServer((req,res)=>requests.push(handle(req,res)))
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
      async function opening(events){
        assert.equal(events.statusCode,200)
        let block=''
        for await(const chunk of events.iterator({destroyOnReturn:false})){
          block+=chunk
          if(block.includes('event: session')&&block.endsWith('\n\n'))break
        }
        const opened=JSON.parse(block.match(/^data: (.+)$/m)[1])
        events.retryLabel=block.match(/^id: (.+)$/m)[1]
        const [session,view,nonce]=events.retryLabel.split('.')
        assert.equal(session,opened.sid)
        assert.equal(view,opened.viewId)
        assert.match(nonce,/^[a-f0-9-]{36}$/)
        return opened
      }
      const [screen]=data.screens
      const link={'Sec-Fetch-Site':'cross-site','Sec-Fetch-Mode':'navigate','Sec-Fetch-Dest':'document'}
      async function redirected(headers){
        const res=await request(0,screen.path,{headers})
        assert.equal(res.statusCode,302)
        assert.equal(res.headers.location,'/')
        assert.match(res.headers['cache-control'],/no-store/)
        assert.equal(res.headers['set-cookie'],undefined)
        res.resume()
      }
      await redirected(link)
      await redirected({cookie:'__Host-fan='+'f'.repeat(64)})
      assert.equal((await request(0,screen.path+'?image')).statusCode,403)
      assert.equal((await request(0,screen.path,{method:'POST',headers:{'X-Interact':'1'}})).statusCode,403)
      assert.equal((await request(0,screen.path+'-other')).statusCode,404)
      const events=await request(0,'/events')
      const state=await opening(events)
      const cookie=events.headers['set-cookie'][0].split(';')[0]
      assert.deepEqual(state.roster,{size:3,ids:[1]})
      await redirected({...link,cookie})
      const headers={cookie,'X-Play':state.channel}
      const get=(path,worker=1)=>request(worker,'/events/'+state.sid+'/'+path,{headers})
      const read=async r=>{const chunks=[];for await(const c of r)chunks.push(c);return Buffer.concat(chunks)}
      const register=async worker=>{
        const response=await get('roster',worker)
        assert.equal(response.statusCode,200,'Register HTTP status on worker '+worker)
        assert.match(response.headers['content-type'],/^application\/json/)
        assert.match(response.headers['cache-control'],/no-store/)
        const {collection,...people}=JSON.parse(await read(response))
        assert.deepEqual(collection.map(m=>m.displayName),[state.model.displayName])
        return people
      }
      assert.equal((await request(1,'/events/'+state.sid+'/roster')).statusCode,404)
      assert.equal((await request(1,'/events/'+randomUUID()+'/roster',{headers})).statusCode,404)
      // Register reads use the session cookie and ID, even on another worker.
      for(const roster of await Promise.all([register(0),register(1)]))
        assert.deepEqual(roster,{size:3,ids:[1],usernames:{1:'North'}})
      assert.equal((await get('portrait/2')).statusCode,404)
      assert.equal((await get('collection/2')).statusCode,404)
      assert.equal((await get('collection/1',1)).statusCode,200)
      assert.equal((await get('collection/1/rotor',0)).statusCode,200)
      assert.equal((await request(1,'/events/'+state.sid+'/collection/1')).statusCode,404)
      assert.equal((await get('portrait/2/profile')).statusCode,404)
      const profile=await get('portrait/1/profile')
      assert.equal(profile.headers['cache-control'],'private, no-store')
      assert.deepEqual(JSON.parse(await read(profile)),portrait[0].profile)
      assert.equal((await get('portrait/1')).statusCode,200)
      assert.equal((await get('verified')).statusCode,404)
      const art=await request(1,state.model.src,{headers})
      assert.equal(art.statusCode,200)
      assert.equal(art.headers['cache-control'],'private, no-store')
      assert.equal((await request(1,state.model.src)).statusCode,404)
      assert.equal((await get('media/'+randomUUID())).statusCode,404)
      assert.equal((await request(1,'/events/'+state.sid+'/verified',{method:'POST',headers})).statusCode,404)
      const post=(path,body='')=>request(1,'/events/'+state.sid+'/'+path,{headers,method:'POST',body})
      assert.equal(state.messageCount,data.inbox.length)
      assert.deepEqual(JSON.parse(await read(await get('inbox'))),[data.inbox[0].subject])
      assert.equal((await get('inbox/2')).statusCode,404)
      assert.equal((await post('read/2')).statusCode,409)
      assert.equal((await post('read/1')).statusCode,204)
      assert.deepEqual(JSON.parse(await read(await get('inbox/2',0))),data.inbox[1])
      assert.deepEqual(JSON.parse(await read(await get('inbox/1',1))),data.inbox[0])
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
      const navigation={...link,cookie}
      const page=await request(0,screen.path,{headers:navigation})
      assert.equal(page.statusCode,200)
      assert.match(page.headers['cache-control'],/no-store/)
      assert.equal(page.headers['set-cookie'],undefined)
      const html=(await read(page)).toString()
      assert.ok(html.includes('Proofread')&&!html.includes('A missing comma.'))
      for(const [path,method,extra] of [
        [screen.path+'?image','GET',{}],[screen.path,'POST',{'X-Interact':'1'}],
        [screen.path,'GET',{'Sec-Fetch-Dest':'iframe'}],[screen.path,'GET',{'Sec-Fetch-Mode':'cors'}],
        [screen.path,'GET',{Origin:'https://other.example'}],[screen.path,'GET',{Host:'other.example'}],
        ['/events','GET',{}]
      ])assert.equal((await request(1,path,{method,headers:{...navigation,...extra}})).statusCode,403)
      const picture=await request(1,screen.path+'?image',{headers:{cookie}})
      assert.equal(picture.headers['content-type'],'image/webp')
      picture.resume()
      const activate=id=>request(1,screen.path,{method:'POST',headers:{cookie,'X-Interact':id}})
      const active=await activate('1')
      assert.equal(active.statusCode,200)
      assert.equal(active.headers['content-type'],'application/json')
      assert.equal(JSON.parse(await read(active)).banner,screen.banner)
      const input=async(worker,line)=>JSON.parse(await read(await request(worker,screen.path,{
        method:'POST',headers:{cookie,'X-Interact':'input'},body:JSON.stringify({mode:0,line})})))
      const pageFor=async owner=>{
        const page=await request(1,'/',{headers:{cookie:owner}})
        assert.equal(page.headers['cache-control'],'private, no-store')
        return (await read(page)).toString()
      }
      assert.equal(await pageFor(cookie),'<head></head>')
      assert.equal((await input(0,'blue')).text,'Dipped.')
      assert.match(await pageFor(cookie),/Wet paint/)
      assert.equal(await pageFor('__Host-variant=1'),'<head></head>')
      const frame=()=>request(0,'/studio?image',{headers:{cookie}})
      assert.equal((await frame()).statusCode,403)
      assert.equal((await request(0,'/studio',{headers:{cookie}})).statusCode,302)
      assert.equal((await input(1,'roll')).text,'Printed.')
      assert.deepEqual(await read(await frame()),await sample.read(portrait[0].src))
      const selection=await request(0,'/studio',{method:'POST',headers:{cookie,'X-Interact':'1'}})
      assert.equal(JSON.parse(await read(selection)).lines[0].text,'Blue ink.')
      assert.equal(await pageFor(cookie),'<head></head>')
      const reply=JSON.parse(await read(await activate('2')))
      assert.deepEqual(reply.lines,['A missing comma.'])
      assert.deepEqual(Buffer.from(reply.portrait,'base64'),await read(await get('portrait/2')))
      const ask=async worker=>JSON.parse(await read(await request(worker,screen.path,
        {method:'POST',headers:{cookie,'X-Interact':'3'}})))
      const answers=await Promise.all([ask(0),ask(1)])
      assert.deepEqual(answers.map(a=>a.response.reply).sort(),['Blue.','Red.'])
      assert.equal((await ask(0)).response.reply,'Blue.')
      for(const roster of await Promise.all([register(0),register(1)]))
        assert.deepEqual(roster,{size:3,ids:[1,2],usernames:{1:'North'}})
      assert.equal((await post('username','north')).statusCode,409)
      assert.equal((await post('username','West')).statusCode,204)
      assert.deepEqual((await register(0)).usernames,{1:'North',2:'West'})
      now+=1000
      assert.equal((await post('username','')).statusCode,204)
      assert.deepEqual((await register(1)).usernames,{1:'North'})
      now+=1000
      assert.equal((await post('username','West')).statusCode,204)
      assert.equal(state.portraitBatch,4)
      for(const path of ['1','1,1','2,3','1,02','1,2147483648','1,2,3,4,5','1,2/detail'])
        assert.equal((await get('portraits/'+path)).statusCode,404)
      assert.equal((await request(0,'/events/'+state.sid+'/portraits/1,2')).statusCode,404)
      assert.equal((await request(1,'/events/'+randomUUID()+'/portraits/1,2',{headers})).statusCode,404)
      const group=await get('portraits/2,1')
      assert.equal(group.statusCode,200)
      assert.equal(group.headers['cache-control'],'private, no-store')
      assert.equal(group.headers['cross-origin-resource-policy'],'same-origin')
      const chunks=portraitFrames(Uint8Array.from(await read(group)).buffer,2)
      for(const [i,id] of [2,1].entries()){
        const single=await get('portrait/'+id,0)
        assert.deepEqual(Buffer.from(await chunks[i].blob.arrayBuffer()),await read(single))
        assert.equal(chunks[i].flip,Boolean(single.headers['x-flip']))
        assert.deepEqual(chunks[i].decoration,JSON.parse(single.headers['x-decoration']??'null'))
      }
      // The server can stop a detached stream without a socket close signal.
      assert.equal((await post('close')).statusCode,204)
      assert.equal((await post('resume')).statusCode,403)
      await read(events)
      events.destroy()
      await Promise.all(requests)
      // No live stream is running. Exercise the public reader across workers
      // with and without a real cookie, including the player's timestamp.
      const players=async()=> (await pools[0].query(
        'SELECT owner,progress,session,touched::text FROM fan_game.players ORDER BY owner')).rows
      const before=await players()
      const debug=async(worker,route,options={})=>{
        const reply=await request(worker,'/events/debug/'+route,options)
        assert.equal(reply.statusCode,200)
        assert.equal(reply.headers['set-cookie'],undefined)
        assert.match(reply.headers['cache-control'],/no-store/)
        return read(reply)
      }
      const initial=JSON.parse(await debug(0,'start'))
      assert.equal(initial.size,stores[0].order.length)
      assert.equal(initial.sid,undefined)
      assert.equal(initial.channel,undefined)
      assert.equal(initial.allocation,undefined)
      assert.equal(JSON.parse(await debug(1,'next/1',{headers})).number,2)
      assert.equal(JSON.parse(await debug(0,'roster/all',{headers})).collection.length,data.models.length)
      const sorted=stores[0].order.toSorted((a,b)=>a.index-b.index)
      for(const [index,face] of sorted.entries()){
        const path='portrait/'+(index+1)
        assert.deepEqual(await debug(1,path,{headers}),await sample.read(face.src))
        assert.deepEqual(JSON.parse(await debug(0,path+'/profile')),face.profile)
      }
      assert.equal((await request(0,'/events/debug/portrait/'+(initial.size+1))).statusCode,404)
      assert.equal((await request(1,'/events/debug/start',{headers:{'Sec-Fetch-Site':'cross-site'}})).statusCode,403)
      assert.equal((await request(1,'/events/debug/claim',{headers,method:'POST'})).statusCode,405)
      assert.deepEqual(await players(),before)
      // Repeated page loads carry only the cookie, even across workers.
      for(let i=0;i<16;i++){
        const reload=await request(i%2,'/events',{headers:{cookie}})
        const back=await opening(reload)
        assert.equal(back.id,2)
        assert.equal(back.username,'West')
        assert.equal(back.messageOffset,1)
        assert.equal(back.sid,state.sid)
        assert.notEqual(back.channel,state.channel)
        reload.destroy()
        await requests.at(-1)
      }
      // Echo the actual wire label without a view query on another worker.
      const nativeHeaders={cookie,'Last-Event-ID':events.retryLabel}
      const resumed=await request(0,'/events',{headers:nativeHeaders})
      const resumedState=await opening(resumed)
      assert.equal(resumedState.viewId,state.viewId)
      assert.notEqual(resumed.retryLabel,events.retryLabel)
      const duplicate=await request(1,'/events',{headers:nativeHeaders})
      assert.equal(duplicate.statusCode,200)
      assert.equal(duplicate.headers['content-type'],'text/event-stream')
      assert.equal(duplicate.headers['set-cookie'],undefined)
      duplicate.setTimeout(3000,()=>duplicate.destroy())
      assert.equal(String(await read(duplicate)),'retry: 1500\n: reconnect pending\n\n')
      const control=await request(1,'/events/'+state.sid+'/pause',{
        headers:{cookie,'X-Play':resumedState.channel},method:'POST'})
      assert.equal(control.statusCode,204)
      control.resume()
      resumed.destroy()
      await Promise.all(requests)
      // A hard reload can finish opening before the old response closes.
      const overlapping=[]
      for(let i=0;i<12;i++){
        const stream=await request(i%2,'/events?view='+state.viewId,{headers:{cookie}})
        overlapping.push(stream)
        const restored=await opening(stream)
        assert.equal(restored.viewId,state.viewId)
        assert.equal(restored.sid,state.sid)
        assert.equal(restored.id,2)
      }
      for(const stream of overlapping)stream.destroy()
      await Promise.all(requests)
      for(let i=0;i<11;i++)await a(randomUUID(),null,randomUUID(),'open','127.0.0.1')
      assert.equal((await request(1,'/events')).statusCode,429)
      const back=await request(0,'/events',{headers:{cookie}})
      assert.equal((await opening(back)).id,2)
      back.destroy()
      await requests.at(-1)
      now+=120001
      assert.equal((await request(0,'/events',{headers:{cookie}})).statusCode,429)
    }finally{
      for(const server of servers){
        server.closeAllConnections()
        await new Promise(resolve=>server.close(resolve))
      }
      // The event stream records its disconnect after the HTTP socket closes.
      await Promise.all(requests)
    }
  }finally{
    await Promise.all(pools.map(p=>p.end()))
    await Promise.all(closed)
  }
})
