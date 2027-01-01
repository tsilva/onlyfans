import {storyHandler} from './runtime.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,rmSync} from 'node:fs'
import {createHash,generateKeyPairSync,randomUUID,sign} from 'node:crypto'
import {join,resolve} from 'node:path'
import {once} from 'node:events'
import http from 'node:http'
import {Pool} from 'pg'
import {localCatalogue} from '../catalogue.mjs'
import {createHandler} from './handler.mjs'
import {artworkReader} from '../roster.mjs'
import {discover,storyProgress,prepare,readContent,registrySnapshot,transaction} from './store.mjs'
import {portraitFrames} from '../public/resolution.mjs'
import {sessions} from './session.mjs'

const sample=await localCatalogue(new URL('../sample',import.meta.url).pathname)
const guard={siteKey:'fixture',verify:async token=>token==='ok'}
const hostname='fans.example'
const portrait=sample.data.portraits
const data={...sample.data,rules:{...sample.data.rules,clock:'input',rotate:true},roster:{bands:[{start:3,end:3,every:2},{start:7,every:4}],order:[portrait[3].key,portrait[1].key]}}

test('warm workers coalesce checks and switch only after a new story validates',async t=>{
  let now=0,loads=0
  const warnings=t.mock.method(console,'error',()=>{})
  const serve=storyHandler(1,()=>1,async current=>{loads++;return loads===1?current:loads},
    async next=>{if(next===3)throw Error('Rejected');return ()=>next},()=>now)
  const open=()=>serve({url:'/events'})
  const read=()=>serve({url:'/proof'})
  now+=60001
  assert.equal(await open(),1)
  assert.equal(loads,0)
  assert.deepEqual(await Promise.all([read(),read()]),[1,1])
  assert.equal(loads,1)
  now+=60001
  assert.deepEqual(await Promise.all([read(),read()]),[2,2])
  assert.equal(await open(),2)
  now+=60001
  assert.equal(await read(),2)
  assert.equal(warnings.mock.callCount(),1)
  now+=60001
  assert.equal(await read(),4)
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
  const connect=async(owner=stores[0].digest('owner',randomUUID()))=>{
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
    assert.equal((await a(owner,session.sid,channel,'sync')).events.mailbox.messageOffset,1)
    const send=action=>a(owner,session.sid,channel,action)
    await send('resume')
    await send('shown/'+session.bannerId)
    await sibling('resume')
    await sibling('start')
    const hit='peel/'+session.bannerId
    assert.equal(await send(hit),undefined)
    const newBanner=await sibling(hit)
    assert.notEqual(newBanner.phrase,session.phrase)
    assert.deepEqual((await send('sync')).events.phrase,newBanner)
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
    assert.equal((await paused('sync')).visible,true)
    await paused('pause')
    now+=4000
    const hidden=await paused('sync',null,a)
    assert.equal(hidden.visible,false)
    assert.equal(hidden.blown,0)
    await paused('resume')
    await paused('start')
    now+=700
    const active=await paused('sync',null,a)
    assert.equal(active.blowing,true)
    assert.equal(active.blown,700)
    await paused('close')
    // No browser callback is needed to expire a lost motor command.
    const short=await connect()
    await short('resume')
    await short('start')
    now+=9000
    const late=await short('sync',0,a)
    assert.equal(late.blown,6000)
    assert.equal(late.blowing,false)
    now+=3000
    assert.equal((await short('sync',0,b)).blown,6000)
    await short('pause')
    now+=60000
    await short('resume')
    assert.equal((await short('sync',0,a)).events.sync.allocation.blown,6000)
    await short('close')
    await assert.rejects(short('sync'),{status:403})
    const first=await connect(),second=await connect()
    for(const visit of [first,second]){
      await visit('resume')
      await visit('start')
    }
    await assert.rejects(first('claim'),{status:409})
    now+=5000
    assert.equal((await first('sync',null,a)).blown,5000)
    await second('sync')
    now+=5000
    const device='a'.repeat(32)
    const claims=await Promise.all([first,second].map(async (visit,i)=>{
      const {challenge}=await visit('claim')
      return visit('verified',{device,challenge},i?a:b)
    }))
    assert.deepEqual(claims.map(c=>c.id).filter(Boolean),[1])
    const [winner,other]=claims[0].id?[first,second]:[second,first]
    const restoredKey=stores[0].cookies.resolve(claims.find(c=>!c.id).restoreCookie)
    assert.ok(restoredKey)
    const duplicate=await other('sync',0)
    assert.deepEqual(duplicate.events.roster,{size:3,ids:[1]})
    assert.equal(duplicate.id,0)
    assert.equal(duplicate.events.ownership,undefined)
    const recovered=await connect(restoredKey)
    assert.equal((await recovered('sync')).id,1)
    await recovered('close')
    await assert.rejects(other('message','wrong owner'),{status:403})
    const {ownership:assigned}=(await winner('sync')).events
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
    const community=await other('sync',1,a)
    assert.equal(community.events.roster,undefined)
    assert.equal(community.total,1)
    assert.deepEqual(community.nearby,[{id:1,text:'Hello',username:'North'}])
    now+=5000
    const {events:{transition}}=await winner('sync',null,a)
    assert.ok(transition.ticket)
    assert.equal(transition.model,undefined)
    assert.equal(transition.note,undefined)
    now+=data.rules.delay
    const revealed=(await winner('sync',null,b)).events.transition
    assert.ok(revealed.note.sprite)
    assert.equal(revealed.ticket,transition.ticket)
    await winner('shown/'+transition.ticket)
    assert.equal(revealed.spanMs,(data.rules.wait-data.rules.delay)/data.rules.rate)
    now+=revealed.spanMs-1
    assert.equal((await winner('sync',null,a)).events.ready,undefined)
    now+=1
    const foundAt=now
    const found=(await winner('sync')).events.ready
    assert.notEqual(found.displayName,data.models[0].displayName)
    const idle=await connect()
    await idle('resume')
    await idle('start')
    now+=20000
    assert.equal((await idle('sync')).blown,6000)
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
    // A delayed request from before a reload cannot use a replaced channel,
    // even without an explicit close or a clock advance.
    const reloader=randomUUID(),viewId=randomUUID()
    const reloadView=worker=>worker(reloader,null,randomUUID(),'open','tabs',viewId)
    const siblingTab=await a(reloader,null,randomUUID(),'open','tabs')
    const attempts=[]
    for(let i=0;i<20;i++)attempts.push(await reloadView(i%2?a:b))
    const current=attempts.at(-1)
    assert.equal(current.sid,siblingTab.sid)
    assert.equal(new Set(attempts.map(t=>t.channel)).size,20)
    for(const old of attempts.slice(0,-1)){
      await assert.rejects(a(reloader,old.sid,old.channel,'sync'),{status:403})
      await assert.rejects(b(reloader,old.sid,old.channel,'close'),{status:403})
    }
    for(const tab of [siblingTab,current]){
      await a(reloader,tab.sid,tab.channel,'resume')
      assert.equal((await b(reloader,tab.sid,tab.channel,'sync')).visible,true)
    }
    // An idle close releases only this channel. After all views sleep past
    // session expiry the same owner gets saved progress on a fresh session.
    await b(reloader,current.sid,current.channel,'close')
    assert.equal((await a(reloader,siblingTab.sid,siblingTab.channel,'sync')).visible,true)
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
    assert.equal((await a(reloader,awake.sid,awake.channel,'sync')).visible,true)
    const requests=[]
    const reporter=generateKeyPairSync('ec',{namedCurve:'prime256v1'})
    const publicDer=reporter.publicKey.export({format:'der',type:'spki'})
    const reportPin=createHash('sha256').update(publicDer).digest('hex')
    function authorization(time=now,host=hostname){
      const stamp=String(Math.floor(time/1000)).padStart(10,'0')
      const payload=Buffer.from(['POST',host,'/events/report',stamp].join('\n'))
      const signature=sign('sha256',payload,reporter.privateKey)
      return 'Report '+stamp+'.'+publicDer.toString('base64')+'.'+signature.toString('base64')
    }
    const servers=await Promise.all(pools.map(async pool=>{
      const effectMp3=Buffer.from('ID3 test sound').toString('base64')
      const program={id:'proofs',modes:[{from:0,prompt:'Ink?'}],rules:[
        {on:['blue'],step:1,text:'Dipped.'},{on:['roll'],from:1,step:2,text:'Printed.'}],
        views:[{title:'Studio',path:'/studio',step:2,scene:{requiresFace:true,src:portrait[0].src,
          alt:'Press',action:'Roll',area:[10,10,20,20]},idle:{period:2000,effectMp3},
          sequence:{image:portrait[1].src,effectMp3,closeMp3:effectMp3,close:'Done',lines:[{text:'Blue ink.',mirror:false}]}}],
        mail:[{from:2,letter:{subject:'Invoice proof',lines:['Check the margins.']}}],
        annotation:{from:1,until:2,text:'Wet paint'}}
      const screens=data.screens.map(s=>({...s,program,scene:{src:portrait[0].src,alt:'Dot',action:'Print',area:[0,0,50,50],
        requiresFace:true,dialogues:[{action:'Proofread',area:[50,0,50,50],lines:['A missing comma.']},
          {action:'Inspect',area:[0,50,50,50],lines:['Proof.'],conversation:{id:'sheet',speaker:'Press',
            outline:[[0,0],[4,0],[0,4]],exchanges:[{question:'Ink?',reply:'Red.'},{reply:'Blue.'}]}}]}}))
      const handle=await createHandler({pool,guard,hostname,reportPin,home:'<head></head>',snapshot:await registrySnapshot(pool),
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
        assert.equal(events.headers['content-type'],'application/json')
        assert.match(events.headers['cache-control'],/private, no-store/)
        const chunks=[]
        for await(const chunk of events)chunks.push(chunk)
        const opened=JSON.parse(Buffer.concat(chunks))
        assert.ok(Number.isSafeInteger(opened.total))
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
      const report=async()=>{
        const res=await request(0,'/events/report',{method:'POST',headers:{authorization:authorization()}})
        assert.equal(res.statusCode,200)
        assert.equal(res.headers['cache-control'],'private, no-store')
        assert.equal(res.headers['set-cookie'],undefined)
        const value=JSON.parse(await read(res))
        assert.deepEqual(Object.keys(value).sort(),['order','rows'])
        assert.match(value.order,/^[a-f0-9]{64}$/)
        return value.rows
      }
      const valid={authorization:authorization()}
      for(const options of [
        {},{method:'GET',headers:valid},{headers:{...valid,cookie}},{headers:valid,body:'extra'},
        {headers:{authorization:authorization(now-32000)}},{headers:{authorization:authorization(now+32000)}},
        {headers:{authorization:authorization(now,'other.example')}}
      ]){
        const denied=await request(0,'/events/report',{method:'POST',...options})
        assert.equal(denied.statusCode,404)
        assert.equal((await read(denied)).length,0)
      }
      assert.notEqual((await request(0,'/events/report?filter=1',{method:'POST',headers:valid})).statusCode,200)
      assert.deepEqual(await report(),[0,0,0,0].map(players=>({players,migrated:0})))
      const register=async worker=>{
        const response=await get('roster',worker)
        assert.equal(response.statusCode,200,'Register HTTP status on worker '+worker)
        assert.match(response.headers['content-type'],/^application\/json/)
        assert.match(response.headers['cache-control'],/no-store/)
        const {collection,...people}=JSON.parse(await read(response))
        assert.equal(state.model.displayName,data.models[0].displayName)
        assert.deepEqual(collection.map(m=>m.displayName),[found.displayName,state.model.displayName])
        assert.deepEqual(collection[0].discovery,{id:1,username:'North',at:foundAt})
        assert.equal(collection[1].discovery,null)
        return people
      }
      assert.equal((await request(1,'/events/'+state.sid+'/roster')).statusCode,404)
      assert.equal((await request(1,'/events/'+randomUUID()+'/roster',{headers})).statusCode,404)
      // Register reads use the session cookie and ID, even on another worker.
      for(const roster of await Promise.all([register(0),register(1)]))
        assert.deepEqual(roster,{size:3,ids:[1],usernames:{1:'North'}})
      assert.equal((await get('portrait/2')).statusCode,404)
      assert.equal((await get('collection/2')).statusCode,200)
      assert.equal((await get('collection/3')).statusCode,404)
      assert.equal((await get('collection/1',1)).statusCode,200)
      assert.equal((await get('collection/1/rotor',0)).statusCode,200)
      assert.equal((await request(1,'/events/'+state.sid+'/collection/1')).statusCode,404)
      assert.equal((await get('portrait/2/profile')).statusCode,404)
      const profile=await get('portrait/1/profile')
      assert.equal(profile.headers['cache-control'],'private, no-store')
      assert.deepEqual(JSON.parse(await read(profile)),portrait[0].profile)
      const firstPortrait=await get('portrait/1')
      assert.equal(firstPortrait.statusCode,200)
      const firstBytes=await read(firstPortrait)
      const warm=await opening(await request(1,'/events',{headers:{cookie,'X-Opening-View':'0,6,4,0'}}))
      const lookup=await request(0,'/events/'+warm.sid+'/device',{method:'POST',
        headers:{cookie,'X-Play':warm.channel},body:device})
      assert.match(lookup.headers['cache-control'],/no-store/)
      assert.deepEqual(JSON.parse(await read(lookup)),{restored:true})
      const restoredCookie=lookup.headers['set-cookie'][0].split(';')[0]
      assert.match(lookup.headers['set-cookie'][0],/HttpOnly; Secure; SameSite=Lax/)
      assert.notEqual(restoredCookie,cookie)
      const returned=await opening(await request(1,'/events',{headers:{cookie:restoredCookie}}))
      assert.equal(returned.id,1)
      assert.equal(returned.username,'North')
      assert.equal(returned.message,'Hello')
      assert.equal(returned.total,1)
      const altered=restoredCookie.slice(0,-1)+(restoredCookie.endsWith('0')?'1':'0')
      await redirected({cookie:altered})
      assert.equal((await request(0,screen.path,{headers:{cookie:restoredCookie}})).statusCode,200)
      const recoveredPost=action=>request(0,'/events/'+returned.sid+'/'+action,{
        method:'POST',headers:{cookie:restoredCookie,'X-Play':returned.channel}})
      assert.equal((await recoveredPost('read/1')).statusCode,204)
      const resumed=await opening(await request(1,'/events',{headers:{cookie:restoredCookie}}))
      assert.equal(resumed.messageOffset,1)
      assert.equal((await recoveredPost('close')).statusCode,204)
      assert.deepEqual(warm.opening.ids,[1])
      assert.equal(warm.opening.images.length,1)
      assert.deepEqual(Buffer.from(warm.opening.images[0].webp,'base64'),firstBytes)
      assert.equal(warm.opening.images[0].flip,Boolean(firstPortrait.headers['x-flip']))
      assert.equal((await request(1,'/events/'+warm.sid+'/close',{method:'POST',
        headers:{cookie,'X-Play':warm.channel}})).statusCode,204)
      assert.equal((await get('verified')).statusCode,404)
      const art=await request(1,state.model.src,{headers})
      assert.equal(art.statusCode,200)
      assert.equal(art.headers['cache-control'],'private, no-store')
      assert.equal((await request(1,state.model.src)).statusCode,404)
      assert.equal((await get('media/'+randomUUID())).statusCode,404)
      assert.equal((await request(1,'/events/'+state.sid+'/verified',{method:'POST',headers})).statusCode,404)
      const post=(path,body='')=>request(1,'/events/'+state.sid+'/'+path,{headers,method:'POST',body})
      assert.equal((await post('device','invalid')).statusCode,400)
      assert.equal((await post('device',device+'a')).statusCode,413)
      assert.deepEqual(JSON.parse(await read(await post('device','b'.repeat(32)))),{duplicate:false})
      assert.equal((await post('device',device)).statusCode,429)
      assert.equal((await post('message','wrong owner')).statusCode,403)
      assert.equal(state.messageCount,data.inbox.length)
      assert.deepEqual(JSON.parse(await read(await get('inbox'))),[data.inbox[0].subject])
      assert.equal((await get('inbox/2')).statusCode,404)
      assert.equal((await post('read/2')).statusCode,409)
      assert.equal((await post('read/1')).statusCode,204)
      assert.deepEqual(JSON.parse(await read(await get('inbox/2',0))),data.inbox[1])
      assert.deepEqual(JSON.parse(await read(await get('inbox/1',1))),data.inbox[0])
      const combined=(action,body='',population='1')=>request(0,'/events/'+state.sid+'/'+action,{
        method:'POST',headers:{...headers,'X-Population':population},body})
      assert.equal((await combined('stop')).statusCode,409)
      await post('resume')
      await post('start')
      now+=5000
      assert.equal((await combined('stop','fake')).statusCode,400)
      assert.equal((await combined('stop','','-1')).statusCode,400)
      const stopped=await combined('stop')
      assert.equal(stopped.statusCode,200)
      assert.match(stopped.headers['cache-control'],/no-store/)
      const afterStop=JSON.parse(await read(stopped))
      assert.equal(afterStop.blowing,false)
      assert.ok(afterStop.events.sync)
      assert.equal(afterStop.events.roster,undefined)
      assert.equal(JSON.parse(await read(await post('sync'))).events.sync,undefined)
      assert.equal((await combined('nearby','2147483648')).statusCode,400)
      assert.equal((await combined('nearby',Array(145).fill('1').join(','))).statusCode,400)
      assert.equal((await post('nearby','2')).statusCode,204)
      assert.equal((await combined('nearby','1')).statusCode,429)
      now+=100
      const nearby=JSON.parse(await read(await combined('nearby','1')))
      assert.deepEqual(nearby.nearby,[{id:1,text:'Hello',username:'North'}])
      assert.equal(nearby.events.roster,undefined)
      assert.deepEqual(JSON.parse(await read(await post('sync'))).nearby,nearby.nearby)
      await post('resume')
      await post('start')
      now+=5000
      const claim=token=>post('claim',JSON.stringify({device:'b'.repeat(32),token}))
      assert.equal((await claim('wrong')).statusCode,422)
      now+=2000
      assert.deepEqual(JSON.parse(await read(await claim('ok'))),{id:2})
      assert.equal((await post('device',device)).statusCode,403)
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
      assert.equal((await post('read/2')).statusCode,204)
      assert.equal((await get('inbox/3')).statusCode,404)
      assert.equal((await input(1,'roll')).text,'Printed.')
      assert.deepEqual(await report(),[1,1,0,0].map(players=>({players,migrated:0})))
      assert.equal(JSON.parse(await read(await get('inbox/3',0))).subject,'Invoice proof')
      assert.equal(JSON.parse(await read(await post('sync'))).events.mailbox.messageCount,3)
      assert.equal((await post('read/3')).statusCode,204)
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
      assert.deepEqual(await report(),[1,1,1,1].map(players=>({players,migrated:0})))
      // Simulate an earlier save for another player without changing the active session.
      await pools[0].query(`INSERT INTO fan_game.achievements(owner,flag,shared)
        SELECT c.owner,a.flag,false FROM fan_game.claims c CROSS JOIN fan_game.achievements a
        WHERE c.id=1 ORDER BY a.seq LIMIT 1`)
      assert.deepEqual(await report(),[2,1,1,1].map(players=>({players,migrated:players-1})))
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
      // A completed HTTP response leaves only the player's short lease.
      assert.equal((await post('sync',JSON.stringify({elapsed:100000,blown:100000}))).statusCode,400)
      const polled=await post('sync')
      assert.equal(polled.statusCode,200)
      assert.match(polled.headers['cache-control'],/no-store/)
      const update=JSON.parse(await read(polled))
      assert.equal(update.id,2)
      assert.equal(update.username,'West')
      assert.equal(update.sid,undefined)
      assert.equal(update.channel,undefined)
      assert.equal((await request(0,'/events/'+state.sid+'/sync',{method:'POST',
        headers:{...headers,'X-Population':'-1'}})).statusCode,400)
      assert.equal((await request(0,'/events/'+state.sid+'/sync',{method:'POST',
        headers:{...headers,'X-Play':randomUUID()}})).statusCode,403)
      assert.equal((await post('close')).statusCode,204)
      assert.equal((await post('resume')).statusCode,403)
      await Promise.all(requests)
      // Exercise the public reader across workers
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
      assert.equal(initial.portraitBatch,4)
      assert.equal(initial.sid,undefined)
      assert.equal(initial.channel,undefined)
      assert.equal(initial.allocation,undefined)
      assert.equal(JSON.parse(await debug(1,'next/1',{headers})).number,2)
      assert.equal(JSON.parse(await debug(0,'roster/all',{headers})).collection.length,data.models.length)
      const sorted=stores[0].order.toSorted((a,b)=>a.index-b.index)
      const batch=await debug(1,'portraits/2,1',{headers})
      const previews=portraitFrames(Uint8Array.from(batch).buffer,2)
      for(const [index,face] of [sorted[1],sorted[0]].entries()){
        assert.deepEqual(Buffer.from(await previews[index].blob.arrayBuffer()),await sample.read(face.src))
      }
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
        assert.equal(back.messageOffset,3)
        assert.equal(back.messageCount,3)
        assert.equal(back.sid,state.sid)
        assert.notEqual(back.channel,state.channel)
        assert.equal((await request(i%2,'/events/'+back.sid+'/close',{method:'POST',headers:{cookie,'X-Play':back.channel}})).statusCode,204)
        await requests.at(-1)
      }
      // Reusing a view invalidates only the prior channel.
      let prior
      for(let i=0;i<12;i++){
        const reply=await request(i%2,'/events?view='+state.viewId,{headers:{cookie}})
        const restored=await opening(reply)
        if(prior)assert.equal((await request(1,'/events/'+state.sid+'/sync',{
          method:'POST',headers:{cookie,'X-Play':prior}})).statusCode,403)
        prior=restored.channel
        assert.equal(restored.viewId,state.viewId)
        assert.equal(restored.sid,state.sid)
        assert.equal(restored.id,2)
      }
      await Promise.all(requests)
      // The guest and the resumed, previously expired owner used two admissions.
      for(let i=0;i<10;i++)await a(randomUUID(),null,randomUUID(),'open','127.0.0.1')
      assert.equal((await request(1,'/events')).statusCode,429)
      const back=await request(0,'/events',{headers:{cookie}})
      assert.equal((await opening(back)).id,2)
      await requests.at(-1)
      now+=120001
      assert.equal((await request(0,'/events',{headers:{cookie}})).statusCode,429)
    }finally{
      for(const server of servers){
        server.closeAllConnections()
        await new Promise(resolve=>server.close(resolve))
      }
      await Promise.all(requests)
    }
    // Import all old owners, including inactive ones. Two workers can upgrade together.
    const people=(await pools[0].query('SELECT owner FROM fan_game.claims ORDER BY id LIMIT 2')).rows
    const [left,right]=people.map(p=>p.owner)
    await pools[0].query("INSERT INTO fan_game.interactions VALUES ($1,'binding',2),($2,'binding',1)",[left,right])
    const earlier=await storyProgress(pools[0],left,new Set(),()=>now)
    const previous=await storyProgress(pools[0],right,new Set(),()=>now)
    const upgraded={...data,legacyFlags:[1,2].map(step=>({item:'binding',step,flag:'page'+step}))}
    await Promise.all(pools.map(p=>prepare(p,upgraded)))
    const shared=new Set(['shelf'])
    const progress=(i,who,fn)=>storyProgress(pools[i],who,shared,()=>now,fn)
    assert.deepEqual(await progress(0,left),new Set([...earlier,'page1','page2']))
    assert.deepEqual(await progress(1,right),new Set([...previous,'page1']))
    await Promise.all([progress(0,left,()=>['shelf','stamp']),progress(1,right,()=>['shelf'])])
    await Promise.all(pools.map((p,i)=>progress(i,left,()=>['stamp'])))
    await prepare(pools[0],upgraded)
    const awards=(await pools[0].query('SELECT flag,earned_at FROM fan_game.achievements WHERE flag=ANY($1)',
      [['page1','page2','shelf','stamp']])).rows
    assert.equal(awards.filter(r=>r.earned_at===null).length,3)
    assert.equal(awards.filter(r=>Number(r.earned_at)===now).length,2)
    assert.deepEqual(await progress(1,right),new Set([...previous,'page1','shelf']))
    // Both workers upgrade a legacy database, then race for the same entries.
    await pools[0].query('DROP TABLE fan_game.discoveries')
    await Promise.all(pools.map(p=>prepare(p,data)))
    const entries=async()=>(await pools[0].query('SELECT * FROM fan_game.discoveries ORDER BY number')).rows
    assert.deepEqual(await entries(),[{number:1,model:0,finder:null,discovered_at:null}])
    const install=(model,i)=>transaction(pools[i],db=>discover(db,model,'visitor'+i,now+i))
    await Promise.all([install(2,0),install(2,1),install(1,1),install(1,0)])
    const results=await entries()
    assert.deepEqual(results.map(r=>r.number),[1,2,3])
    assert.deepEqual(results.map(r=>r.model).sort(),[0,1,2])
    for(const entry of results.slice(1)){
      assert.match(entry.finder,/^visitor[01]$/)
      assert.equal(Number(entry.discovered_at),now+Number(entry.finder.at(-1)))
    }
    now+=1000
    await Promise.all([install(0,0),install(1,1),install(2,0)])
    assert.deepEqual(await entries(),results)
  }finally{
    await Promise.all(pools.map(p=>p.end()))
    await Promise.all(closed)
  }
})
