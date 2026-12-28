import test from 'node:test'
import assert from 'node:assert/strict'
import {cpSync,existsSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {once} from 'node:events'
import {DatabaseSync} from 'node:sqlite'
import {localCatalogue,checkArt,validate} from './catalogue.mjs'
import {createServer,source} from './server.mjs'
import {manifest,publish,r2,readR2,verifyR2} from './r2.mjs'
import {sync} from './scripts/sync-catalogue.mjs'
import {game,unlockMs,checkModels} from './game.mjs'
import {characterProfile,checkNotices,checkProfiles} from './roster.mjs'
import {privateText} from './scripts/check-private.mjs'
import {protection,turnstile} from './turnstile.mjs'

const sample=await localCatalogue('sample')

test('notices are optional plain text, never arbitrary catalogue objects',()=>{
  checkNotices({})
  checkNotices(sample.data)
  for(const assignment of [null,{}, {lines:[]},{lines:[' ']},{lines:[{}]}])
    assert.throws(()=>checkNotices({assignment}),/assignment letter/)
  for(const registryNotice of [null,' ',{draft:true}])
    assert.throws(()=>checkNotices({registryNotice}),/registry notice/)
})

test('the local content check rejects copied catalogue text without quoting it',()=>{
  const {data,files}=sample
  const inspect=privateText(data,files)
  inspect('const placeholder = "Loading…"')
  for(const value of [data.registryNotice,data.assignment.lines[0],data.phrases[0],
    data.portraits[0].profile.name,data.models[0].displayName,data.events[0].caption,
    data.events[0].repeat.complaints[1],data.events[0].repeat.milestones[10][1],
    data.portraits[0].src]){
    assert.throws(()=>inspect(JSON.stringify(value.toUpperCase())),
      {message:'Private catalogue text in a tracked file'})
  }
})

test('every character has a complete profile and only public fields are served',()=>{
  checkProfiles(sample.data)
  const {profile}=sample.data.portraits[0]
  assert.deepEqual(characterProfile({profile:{...profile,private:'draft'}}),profile)
  for(const key of ['name','identity','bio']){
    for(const value of [undefined,' ',42]){
      assert.throws(()=>characterProfile({profile:{...profile,[key]:value}}),/Invalid character profile/)
    }
  }
  for(const key of ['events','portraits']){
    const data=structuredClone(sample.data)
    delete data[key][0].profile
    assert.throws(()=>checkProfiles(data),/Missing character profile/)
  }
})

test('CI loads the sample catalogue and blocks private sources',async t=>{
  const previous=process.env.CI
  t.after(()=>{
    if(previous===undefined)delete process.env.CI
    else process.env.CI=previous
  })
  process.env.CI='true'
  assert.deepEqual((await source('sample')).data,sample.data)
  for(const mode of ['local','r2']){
    await assert.rejects(source(mode),/Invalid catalogue mode/)
  }
  const result=spawnSync(process.execPath,['scripts/sync-catalogue.mjs'],{encoding:'utf8'})
  assert.notEqual(result.status,0)
  assert.match(result.stderr,/Private sync is disabled in CI/)
})

test('sync publishes only listed artwork and records independently verified revisions',async t=>{
  const local=realpathSync(mkdtempSync(join(tmpdir(),'sample-sync-')))
  t.after(()=>rmSync(local,{recursive:true,force:true}))
  const root=join(local,'catalogue'),receipt=join(local,'catalogue.revision')
  cpSync('sample',root,{recursive:true})
  const files=new Map()
  let writes=0,privateBucket=true,canRead=true
  const store=async(key,bytes,etag)=>{
    if(!bytes)return files.get(key)??null
    assert.equal(etag,files.get(key)?.etag)
    files.set(key,{bytes,etag:String(++writes)})
  }
  const execute=async(op,target,previous)=>{
    if(op==='privacy')return privateBucket?'private':'conflict'
    if(op==='publish')return publish(await localCatalogue(root),store,previous,target)
    assert.equal(op,'verify')
    if(!canRead)return 'failed'
    await verifyR2(key=>store(key),target)
    return 'verified'
  }
  writeFileSync(receipt+'.lock','busy')
  await assert.rejects(sync(local,execute),{code:'EEXIST'})
  assert.equal(readFileSync(receipt+'.lock','utf8'),'busy')
  rmSync(receipt+'.lock')
  writeFileSync(receipt,'bad receipt')
  await assert.rejects(sync(local,execute),/Invalid catalogue receipt/)
  rmSync(receipt)
  privateBucket=false
  await assert.rejects(sync(local,execute),/Private bucket/)
  assert.equal(writes,0)
  privateBucket=true
  await sync(local,execute)
  const first=(await manifest(sample)).revision
  assert.equal(readFileSync(receipt,'utf8').trim(),first)
  const initial=writes
  await sync(local,execute)
  assert.equal(writes,initial)
  const draft=join(root,'extra.webp')
  cpSync(join(root,sample.data.portraits[0].src),draft)
  await assert.rejects(sync(local,execute),/Unlisted WebP/)
  rmSync(draft)
  const data=structuredClone(sample.data)
  const missing=structuredClone(data)
  delete missing.portraits[0].profile
  writeFileSync(join(root,'catalogue.json'),JSON.stringify(missing))
  await assert.rejects(sync(local,execute),/Missing character profile/)
  assert.equal(writes,initial)
  writeFileSync(join(root,'catalogue.json'),JSON.stringify({...data,roster:{historicalOrder:[]}}))
  await assert.rejects(sync(local,execute),/Invalid roster schedule/)
  assert.equal(writes,initial)
  assert.equal(readFileSync(receipt,'utf8').trim(),first)
  data.phrases.push('An extra sample line')
  writeFileSync(join(root,'catalogue.json'),JSON.stringify(data))
  const updated=await localCatalogue(root)
  await assert.rejects(publish(updated,store,first,first),/changed before upload/)
  assert.equal(writes,initial)
  canRead=false
  await assert.rejects(sync(local,execute),/Independent verification/)
  assert.equal(readFileSync(receipt,'utf8').trim(),first)
  assert.equal(writes,initial+1)
  canRead=true
  let checks=0
  await assert.rejects(sync(local,(op,...args)=>{
    if(op==='privacy'&&++checks===2)return 'conflict'
    return execute(op,...args)
  }),/Private bucket/)
  assert.equal(readFileSync(receipt,'utf8').trim(),first)
  await sync(local,execute)
  const next=(await manifest(updated)).revision
  assert.equal(readFileSync(receipt,'utf8').trim(),next)
  assert.equal(writes,initial+1)
  await publish(sample,store,next)
  await assert.rejects(sync(local,execute),/Unexpected active/)
  assert.equal(readFileSync(receipt,'utf8').trim(),next)
  assert(!existsSync(receipt+'.lock'))
})

// Keep first-repair and legacy save tests independent of the demo schedule.
function firstRepairSample(){
  const data=structuredClone(sample.data)
  const {id,repeat,...guest}=data.events[0]
  data.events=[{...guest,after:1}]
  validate(data)
  return {...sample,data}
}

test('fixture files are valid and catalogue paths cannot escape the content root',async()=>{
  await checkArt(sample)
  for(const src of ['../test.mjs','art/../outside.webp','https://invalid/a.webp']){
    const data=structuredClone(sample.data)
    data.portraits[0].src=src
    assert.throws(()=>validate(data))
  }
  await assert.rejects(sample.read('catalogue.json'))
  await assert.rejects(source('unknown'))
  assert.throws(()=>r2({}))
})

const {wear,wait,interval,delay}=sample.data.rules
const travel=(wait-delay)/2
function finishRepair(play){
  play.advance(delay,false)
  const {ticket}=play.state().repair
  assert.ok(play.shown(ticket))
  return play.advance(travel,false).ready
}

test('every fan needs a distinct display name and a positive whole RPM',()=>{
  checkModels(sample.data)
  const [a,b]=sample.data.models
  for(const displayName of [undefined,' ',a.displayName.toUpperCase()+' '])
    assert.throws(()=>checkModels({models:[a,{...b,displayName}]}),/display name/)
  for(const rpm of [undefined,'250',0,-1,1.5])
    assert.throws(()=>checkModels({models:[{...a,rpm}]}),/RPM/)
})

test('the displayed name and specs follow the installed fan through a replacement',()=>{
  const {data}=sample
  const play=game(data,12,42,{},data.models[0])
  const check=model=>{
    const source=data.models.find(m=>m.src===play.assets.get(model.src.split('/').at(-1)))
    assert.equal(model.displayName,source.displayName)
    assert.equal(model.rpm,source.rpm)
    assert.equal(model.blades,source.blades)
    assert.equal(model.finish,source.finish)
    assert.ok(!('name' in model))
  }
  const initial=play.state().model
  check(initial)
  play.advance(wear,true)
  const live=structuredClone(play.liveSession())
  for(const model of [live.model,live.repair.model]){
    delete model.rpm
    delete model.displayName
  }
  const resumed=game(data,12,42,play.snapshot(),data.models[0],live)
  assert.deepEqual(resumed.state().model,play.state().model)
  assert.deepEqual(resumed.state().repair.model,play.state().repair.model)
  const ready=finishRepair(play)
  assert.deepEqual(finishRepair(resumed),ready)
  assert.notEqual(ready.displayName,initial.displayName)
  check(ready)
})

test('the server measures cumulative motor use, repair delay and breakdown milestones',()=>{
  const {data}=firstRepairSample()
  data.events[0].after=3
  const play=game(data,12,42)
  assert.deepEqual(play.advance(wear*10,false),{})
  play.advance(wear/2,true)
  play.advance(wear,false)
  assert.equal(play.advance(wear/2-1,true).repair,undefined)
  const {repair}=play.advance(1,true)
  assert.equal(repair.event,undefined)
  assert.equal(play.shown(repair.ticket),false)
  assert.deepEqual(play.advance(wait*2,true),{})
  assert.equal(play.state().repair.wait,travel)
  assert.ok(play.shown(repair.ticket))
  assert.equal(play.advance(travel-1,false).ready,undefined)
  assert.equal(play.advance(1,false).ready.src,repair.model.src)
  assert.equal(play.advance(wear,true).repair.event,undefined)
  finishRepair(play)
  const {event}=play.advance(wear,true).repair
  assert.equal(event.caption,data.events[0].caption)
  assert.deepEqual(event.profile,data.events[0].profile)
  assert.equal(event.after,undefined)
})

test('a resumed delivery retains the whole route and its remaining time',()=>{
  const play=game(sample.data,1,42)
  const {repair}=play.advance(wear,true)
  assert.equal(repair.delay,delay)
  assert.equal(repair.deliveryMs,travel)
  assert.equal(repair.wait,delay+travel)
  play.advance(delay,false)
  assert.ok(play.shown(repair.ticket))
  const elapsed=Math.floor(repair.deliveryMs/2)
  play.advance(elapsed,false)
  const resumed=game(sample.data,1,42,play.snapshot())
  const pending=resumed.state().repair
  assert.equal(pending.delay,0)
  assert.equal(pending.deliveryMs,repair.deliveryMs)
  assert.equal(pending.wait,repair.deliveryMs-elapsed)
  assert.equal(resumed.advance(pending.wait,false).ready.src,pending.model.src)
})

test('older delivery saves keep their position and round a partial millisecond up',()=>{
  const play=game(sample.data,1,42,{failures:1,wait:2001,letterShown:true})
  assert.equal(play.state().repair.wait,1001)
  assert.equal(play.advance(1000,false).ready,undefined)
  assert.equal(play.snapshot().wait,1)
  assert.ok(play.advance(1,false).ready)
})

test('one motor draws every notice once per shuffle and keeps the pending letter across reloads',()=>{
  const data=structuredClone(sample.data)
  data.models.length=1
  delete data.models[0].note
  validate(data)
  const pool=new Set(data.notes.map(n=>n.lines[1]))
  let play=game(data,17,42),last
  for(let round=0;round<4;round++){
    const seen=new Set()
    for(let i=0;i<pool.size;i++){
      const {note}=play.advance(wear,true).repair
      assert.equal(note.lines[0],'Hello #17')
      assert.notEqual(note.lines[1],last)
      last=note.lines[1]
      seen.add(last)
      play=game(data,17,42,play.snapshot())
      assert.deepEqual(play.state().repair.note,note)
      finishRepair(play)
    }
    assert.deepEqual(seen,pool)
  }
  data.notes=[]
  assert.throws(()=>validate(data))
})

test('a pending pre-shuffle repair keeps its model note until the replacement arrives',()=>{
  const {data}=sample
  const model=data.models[1]
  let play=game(data,1,42,{wait,failures:1},model)
  assert.equal(play.state().repair.note.lines[1],data.notes[model.note].lines[1])
  play=game(data,1,42,play.snapshot(),model)
  assert.equal(play.state().repair.note.lines[1],data.notes[model.note].lines[1])
  finishRepair(play)
  play.advance(wear,true)
  assert.equal(play.snapshot().notices.offset,0)
})

test('shuffled banners wait for display and resume across round boundaries independently of motors',()=>{
  const {data}=sample
  const continuous=game(data,1,0)
  let reloaded=game(data,1,0)
  assert.equal(reloaded.state().phrase,data.phrases[0])
  assert.deepEqual(reloaded.advance(10*interval,false),{})
  const jokes=data.phrases.slice(1)
  let last
  for(let round=0;round<6;round++){
    const seen=new Set()
    for(let i=0;i<jokes.length;i++){
      continuous.shown(continuous.state().bannerId)
      reloaded.shown(reloaded.state().bannerId)
      assert.equal(reloaded.advance(interval-1,false).phrase,undefined)
      reloaded=game(data,1,0,reloaded.snapshot())
      reloaded.shown(reloaded.state().bannerId)
      const line=reloaded.advance(1,false).phrase.phrase
      assert.equal(line,continuous.advance(interval,false).phrase.phrase)
      assert.notEqual(last,line)
      last=line
      seen.add(line)
      continuous.advance(wear,true)
      finishRepair(continuous)
    }
    assert.deepEqual(seen,new Set(jokes))
  }
})

test('appending phrases preserves the current round and includes new material in the next',()=>{
  const data=structuredClone(sample.data)
  const play=game(data,1,77)
  function next(g){
    g.shown(g.state().bannerId)
    return g.advance(interval,false).phrase.phrase
  }
  const first=next(play)
  const saved=play.snapshot()
  const original=data.phrases.slice(1)
  data.phrases.push('Test addition')
  const resumed=game(data,1,77,saved)
  assert.equal(first,resumed.state().phrase)
  assert.deepEqual(new Set([first,...original.slice(1).map(()=>next(resumed))]),new Set(original))
  const expanded=data.phrases.slice(1)
  assert.deepEqual(new Set(expanded.map(()=>next(resumed))),new Set(expanded))
})

test('guest identity survives a different trigger and duplicate keys are rejected',()=>{
  const {data}=firstRepairSample()
  const play=game(data,1,42)
  const {repair}=play.advance(wear,true)
  play.advance(delay,false)
  assert.ok(play.shown(repair.event.ticket))
  finishRepair(play)
  const guest=data.events[0]
  data.events.push({...guest})
  assert.throws(()=>validate(data))
  guest.id='breakdown:1'
  guest.after=2
  data.events[1].id='another'
  validate(data)
  const resumed=game(data,1,42,play.snapshot())
  const next=resumed.advance(wear,true).repair
  resumed.advance(delay,false)
  assert.ok(resumed.shown(next.event.ticket))
  assert.deepEqual(resumed.snapshot().seen,['breakdown:1','another'])
})

test('resume the broken fan, pending guest and original shuffle without saving media or session handles',()=>{
  const {data}=firstRepairSample()
  const continuous=game(data,1,123)
  let restored=game(data,1,123)
  const key=(play,model)=>play.assets.get(model.src.split('/').pop())
  for(let i=0;i<12;i++){
    restored.advance(wear-1,true)
    restored=game(data,1,123,restored.snapshot())
    const {repair}=restored.advance(1,true)
    const expected=continuous.advance(wear,true).repair
    assert.deepEqual(repair.note,expected.note)
    assert.equal(key(restored,repair.model),key(continuous,expected.model))
    const saved=JSON.stringify(restored.snapshot())
    assert.ok(!saved.includes('/events/')&&!saved.includes(restored.sid))
    restored=game(data,1,123,JSON.parse(saved))
    const pending=restored.state().repair
    assert.equal(Boolean(pending.event),i<2)
    if(i===1){
      restored.advance(delay,false)
      assert.equal(restored.shown(repair.event.ticket),false)
      assert.ok(restored.shown(pending.event.ticket))
      assert.equal(restored.shown(pending.event.ticket),false)
      restored=game(data,1,123,restored.snapshot())
      assert.equal(restored.state().repair.event,undefined)
    }
    finishRepair(continuous)
    finishRepair(restored)
    assert.equal(key(restored,restored.state().model),key(continuous,continuous.state().model))
  }
})

test('recurring visits survive reloads, shuffle only between milestones and continue indefinitely',()=>{
  const {data}=sample
  const [{after,caption,repeat}]=data.events
  let play=game(data,1,123)
  const reload=()=>game(data,1,123,JSON.parse(JSON.stringify(play.snapshot())))
  const pool=new Set()
  let previous
  for(let n=1;n<=120;n++){
    const {event}=play.advance(wear,true).repair
    if(n<after){
      assert.equal(event,undefined)
    }else{
      assert.equal(event.left,n>=repeat.switchAt)
      const line=n===after?caption:repeat.milestones[n]
      if(line){
        assert.deepEqual([event.caption,event.aside],Array.isArray(line)?line:[line,undefined])
      }else{
        assert.ok(repeat.complaints.includes(event.caption))
        assert.notEqual(event.caption,previous)
        previous=event.caption
        assert.ok(!pool.has(event.caption))
        pool.add(event.caption)
        if(pool.size===repeat.complaints.length)pool.clear()
      }
      assert.ok(!('repeat' in event))
      play=reload()
      const pending=play.state().repair.event
      assert.equal(pending.caption,event.caption)
      assert.equal(pending.aside,event.aside)
      play.advance(delay,false)
      assert.equal(play.shown(event.ticket),false)
      assert.ok(play.shown(pending.ticket))
      assert.equal(play.shown(pending.ticket),false)
      play=reload()
      assert.equal(play.state().repair.event,undefined)
    }
    finishRepair(play)
    assert.deepEqual(play.snapshot().seen,[])
  }
})

test('a guest voice cue belongs only to its visit and stays out of saved progress',()=>{
  const data=structuredClone(sample.data),cue='AQIDBA=='
  data.events[0].arrivalMp3=cue
  for(const n of [2,5,10]){
    const play=game(data,1,42,{failures:n-1})
    assert.ok(!JSON.stringify(play.state()).includes(cue))
    const {event}=play.advance(wear,true).repair
    assert.equal(event.arrivalMp3,cue)
    assert.equal(event.asidePose?.arrivalMp3,undefined)
    assert.ok(!JSON.stringify(play.snapshot()).includes(cue))
    play.advance(delay,false)
    assert.ok(play.shown(event.ticket))
    assert.ok(!JSON.stringify(play.state()).includes(cue))
  }
  data.events[0].arrivalMp3='A'.repeat(16388)
  assert.equal(game(data,1,42,{failures:1}).advance(wear,true).repair.event.arrivalMp3,undefined)
})

test('poses persist across milestones and reloads, with an opening pose for two-part visits',()=>{
  const {data}=sample
  const [guest]=data.events
  const [weary,resting]=guest.repeat.poses
  for(const n of [2,3,4,5,7,8,9,10,11,101]){
    const play=game(data,1,42,{failures:n-1})
    play.advance(wear,true)
    for(const session of [play,game(data,1,42,play.snapshot())]){
      const {event}=session.state().repair
      const check=(part,pose)=>{
        const art=pose.image??pose
        assert.equal(part.alt,pose.alt)
        assert.equal(part.motion,pose.motion)
        for(const key of ['src','detail']){
          assert.equal(session.assets.get(part.image[key].split('/').pop()),art[key])
        }
      }
      check(event,n<4||n===10?guest:n<8?weary:resting)
      if(n===10)check(event.asidePose,resting)
      else assert.equal(event.asidePose,undefined)
      assert.equal(event.left,n>=5)
    }
  }
})

test('pose files must belong to the catalogue and follow valid thresholds',()=>{
  const data=structuredClone(sample.data)
  const {poses}=data.events[0].repeat
  poses[0].src='art/guest.webp'
  poses[0].detail='art/guest-large.webp'
  const files=validate(data)
  assert.ok(files.has(poses[0].src)&&files.has(poses[0].detail))
  const original=poses[0]
  for(const change of [{after:1},{after:8},{after:9},{motion:'spin'},{alt:''},
    {src:'../guest.webp'},{detail:'art/../guest.webp'}]){
    poses[0]={...original,...change}
    assert.throws(()=>validate(data))
  }
})

test('an old one-off receipt only suppresses the original visit',()=>{
  const data=structuredClone(sample.data)
  delete data.events[0].id
  data.events[0].after=2
  const play=game(data,1,42,{failures:2,wait,seen:['breakdown:2']})
  assert.equal(play.state().repair.event,undefined)
  finishRepair(play)
  assert.equal(play.advance(wear,true).repair.event.caption,data.events[0].repeat.milestones[3])
})

test('invalid recurring guest schedules are rejected',()=>{
  for(const change of [{complaints:[]},{complaints:['a','a']},{switchAt:0},
    {milestones:{1:'overlap'}},{milestones:{'03':'typo'}},{milestones:{3:['missing aside']}}]){
    const data=structuredClone(sample.data)
    Object.assign(data.events[0].repeat,change)
    assert.throws(()=>validate(data))
  }
})

const pass={siteKey:'fixture-site',verify:async token=>token==='valid'}
async function serve(t,preview=false,catalogue=sample,guard=pass){
  const dir=mkdtempSync(join(tmpdir(),'sample-game-'))
  let now=1000
  let server
  async function close(){
    server.closeAllConnections()
    await new Promise(resolve=>server.close(resolve))
  }
  async function restart(){
    if(server)await close()
    server=createServer(catalogue,dir,{sample:preview,clock:()=>now,guard})
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
  }
  await restart()
  t.after(async()=>{
    await close()
    rmSync(dir,{recursive:true})
  })
  const get=(path,init)=>fetch('http://127.0.0.1:'+server.address().port+path,init)
  async function connect(query='',headers={},live=false){
    const res=await get('/events'+query,{headers})
    assert.equal(res.status,200)
    const reader=res.body.getReader()
    let block=''
    while(!block.includes('\n\n'))block+=new TextDecoder().decode((await reader.read()).value)
    if(!live)await reader.cancel()
    const state=JSON.parse(block.match(/^data: (.+)$/m)[1])
    const cookie=res.headers.get('set-cookie')?.split(';')[0]
    const base='/events/'+state.sid+'/'
    async function post(action){
      const headers={'X-Play':state.channel}
      if(cookie)headers.cookie=cookie
      const result=await get(base+action,{method:'POST',headers})
      assert.equal(result.status,204,action)
    }
    function claim(device,token='valid'){
      return get(base+'claim',{method:'POST',headers:{cookie,'X-Play':state.channel},body:JSON.stringify({device,token})})
    }
    return {state,base,cookie,reader,post,claim}
  }
  function progress(){
    const db=new DatabaseSync(join(dir,'claims.sqlite'),{readOnly:true})
    try{return db.prepare('SELECT state FROM progress UNION ALL SELECT state FROM applicants').all().map(row=>JSON.parse(row.state))}
    finally{db.close()}
  }
  return {get,connect,progress,restart,advance:ms=>{now+=ms}}
}

test('only the current complaint reaches the browser and its receipt survives a restart',async t=>{
  const {connect,advance,restart}=await serve(t)
  let tab=await connect('',{},true)
  const headers={cookie:tab.cookie}
  const [{caption,repeat}]=sample.data.events
  for(const expected of [caption,repeat.complaints,repeat.milestones[3],repeat.complaints]){
    await tab.post('resume')
    await tab.post('start')
    advance(wear)
    await tab.post('pause')
    await tab.reader.cancel()
    tab=await connect('',headers,true)
    const {ticket,event}=tab.state.repair
    if(Array.isArray(expected))assert.ok(expected.includes(event.caption))
    else assert.equal(event?.caption,expected)
    const payload=JSON.stringify(tab.state)
    for(const line of [...repeat.complaints,...Object.values(repeat.milestones).flat()]){
      if(line!==event?.caption)assert.ok(!payload.includes(line))
    }
    await tab.post('resume')
    advance(delay)
    await tab.post('shown/'+ticket)
    if(event)await tab.post('shown/'+event.ticket)
    await tab.post('pause')
    await tab.reader.cancel()
    await restart()
    tab=await connect('',headers,true)
    assert.equal(tab.state.repair.event,undefined)
    await tab.post('resume')
    advance(travel)
    await tab.post('pause')
  }
  await tab.reader.cancel()
})

test('private routes gate portraits, machine media, notes and previews',{timeout:5000},async t=>{
  const {get,connect,advance}=await serve(t,false,firstRepairSample())
  for(const url of ['/events?preview=999','/events?model=wide','/catalogue.json','/sample/catalogue.json',
    '/.local/catalogue/catalogue.json','/art/dot-0.webp','/art/retina/dot-0.webp','/game.mjs']){
    assert.equal((await get(url)).status,404,url)
  }
  const {state,base,cookie}=await connect()
  assert.equal(state.id,0)
  assert.deepEqual(Object.keys(state).sort(),['allocation','bannerId','channel','id','message','model','phrase','registryNotice','roster','sid'])
  assert.deepEqual(state.roster,{size:sample.data.portraits.length,ids:[]})
  assert.equal(state.message,'')
  assert.equal(state.registryNotice,sample.data.registryNotice)
  const payload=JSON.stringify(state)
  for(const value of [sample.data.assignment.lines[0],sample.data.phrases[1],sample.data.help.title,sample.data.notes[0].heading,
    sample.data.events[0].caption,'art/','"note"','"name"','"seed"','"capacity"'])assert.ok(!payload.includes(value))
  const headers={cookie}
  for(const path of [base+'portrait/1',base+'portrait/1/detail'])assert.equal((await get(path,{headers})).status,404)
  for(const path of [state.model.src,state.model.rotor.detail]){
    assert.equal((await get(path)).status,404)
    const res=await get(path,{headers})
    assert.equal(res.status,200)
    assert.equal(res.headers.get('content-type'),'image/webp')
    assert.match(res.headers.get('cache-control'),/no-store/)
    assert.equal(Buffer.from(await res.arrayBuffer()).toString('ascii',8,12),'WEBP')
  }
  for(const action of ['portrait/2','portrait/0','portrait/2/detail','portrait/1?preview=42','media/random','notes']){
    assert.equal((await get(base+action,{headers})).status,404)
  }
  const other=await connect()
  assert.equal((await get(state.model.src,{headers:{cookie:other.cookie}})).status,404)
  assert.equal((await get(base+'portrait/2',{headers})).status,404)
  const reconnect=await connect('',{cookie,'Last-Event-ID':state.sid},true)
  assert.equal(reconnect.state.model.src,state.model.src)
  assert.deepEqual(await (await get(base+'help',{headers})).json(),sample.data.help)
  const motor=action=>get(base+action,{method:'POST',headers:{cookie,'X-Play':reconnect.state.channel}})
  assert.equal((await motor('breakdown')).status,405)
  assert.equal((await motor('start')).status,409)
  assert.equal((await motor('resume')).status,204)
  advance(90000)
  assert.equal((await motor('start')).status,204)
  advance(sample.data.rules.wear)
  let buffer=''
  while(!buffer.includes('event: repair')){
    const {value}=await reconnect.reader.read()
    buffer+=new TextDecoder().decode(value)
  }
  await reconnect.reader.cancel()
  const repair=JSON.parse(buffer.match(/event: repair\ndata: (.+)/)[1])
  assert.equal(repair.note.lines[0],'Hello #pending')
  assert.equal((await get(repair.event.image.detail,{headers})).status,200)
  assert.equal((await get(state.model.src,{headers})).status,404)

})

test('tabs share one active clock and motor, pause offscreen and resume from disk',async t=>{
  const {connect,advance,progress,restart}=await serve(t,false,firstRepairSample())
  const a=await connect('',{},true)
  const headers={cookie:a.cookie}
  const b=await connect('',headers,true)
  assert.notEqual(a.state.channel,b.state.channel)
  await a.post('resume')
  await a.post('shown/'+a.state.bannerId)
  await b.post('resume')
  await a.post('start')
  await b.post('start')
  advance(interval)
  await a.post('pause')
  await b.post('pause')
  advance(90000)
  const [saved]=progress()
  assert.equal(saved.activeMs,interval)
  assert.equal(saved.wear,interval)
  assert.equal(saved.intro,false)
  await a.reader.cancel()
  await b.reader.cancel()
  await restart()
  const back=await connect('',headers,true)
  assert.notEqual(back.state.sid,a.state.sid)
  assert.notEqual(back.state.phrase,a.state.phrase)
  await back.post('resume')
  await back.post('start')
  advance(wear-interval)
  await back.post('pause')
  assert.equal(progress()[0].failures,1)
  await back.reader.cancel()
  await restart()
  const broken=await connect('',headers,true)
  assert.equal(broken.state.repair.wait,delay+travel)
  await broken.post('resume')
  advance(delay)
  await broken.post('shown/'+broken.state.repair.ticket)
  await broken.post('shown/'+broken.state.repair.event.ticket)
  advance(1000)
  await broken.post('pause')
  await broken.reader.cancel()
  await restart()
  const resumed=await connect('',headers,true)
  assert.equal(resumed.state.repair.wait,travel-1000)
  assert.equal(resumed.state.repair.event,undefined)
  assert.equal(resumed.state.phrase,back.state.phrase)
  await resumed.post('resume')
  advance(resumed.state.repair.wait)
  await resumed.post('pause')
  assert.equal(progress()[0].fans.offset,1)
  await resumed.reader.cancel()
  const other=await connect()
  assert.equal(other.state.phrase,a.state.phrase)
  assert.equal(other.state.repair,undefined)
})

test('sample previews do not issue a cookie or consume claims',async t=>{
  const {connect,get,advance,progress}=await serve(t,true)
  const preview=await connect('?preview=100&model=wide',{},true)
  await preview.post('resume')
  await preview.post('start')
  advance(wear)
  await preview.post('pause')
  await preview.reader.cancel()
  assert.deepEqual(progress(),[])
  assert.equal(preview.cookie,undefined)
  assert.equal((await get(preview.base+'portrait/100')).status,200)
  assert.equal((await get(preview.base+'portrait/101')).status,404)
  assert.equal((await connect()).state.id,0)
})

test('R2 publication signs requests, verifies reads and rejects conflicting or incomplete updates',async()=>{
  const files=new Map()
  let writes=0
  const transport=async request=>{
    const key=new URL(request.url).pathname
    assert.ok(key.startsWith('/test-bucket/catalogue/'))
    assert.equal(request.redirect,'error')
    assert.match(request.headers.get('authorization'),/^AWS4-HMAC-SHA256 /)
    const file=files.get(key)
    if(request.method==='GET')return file?new Response(file.bytes,{headers:{etag:file.etag}}):new Response(null,{status:404})
    if(file)assert.equal(request.headers.get('if-match'),file.etag)
    else assert.equal(request.headers.get('if-none-match'),'*')
    files.set(key,{bytes:new Uint8Array(await request.arrayBuffer()),etag:'"'+(++writes)+'"'})
    return new Response(null)
  }
  const env={R2_ACCOUNT_ID:'a'.repeat(32),R2_PRIVATE_BUCKET:'test-bucket',
    R2_PUBLISH_ACCESS_KEY_ID:'fixture',R2_PUBLISH_SECRET_ACCESS_KEY:'fake',
    R2_READ_ACCESS_KEY_ID:'reader',R2_READ_SECRET_ACCESS_KEY:'fake'}
  const writer=r2(env,true,transport),reader=r2(env,false,request=>{
    assert.equal(request.method,'GET')
    assert.match(request.headers.get('authorization'),/Credential=reader\//)
    return transport(request)
  })
  await assert.rejects(readR2(reader))
  await assert.rejects(reader('catalogue/current.json',Buffer.from('x')))
  const version=await publish(sample,writer)
  const original=writes
  await verifyR2(reader,version)
  await assert.rejects(verifyR2(reader,'0'.repeat(64)),/Unexpected active/)
  for(const missing of [null,{bytes:Buffer.from('bad')}]){
    await assert.rejects(verifyR2(key=>key.includes('/objects/')?missing:reader(key),version),/Artwork verification/)
  }
  let manifestReads=0
  await assert.rejects(verifyR2(key=>{
    if(key==='catalogue/current.json'&&++manifestReads>1)return null
    return reader(key)
  },version),/changed during verification/)
  assert.equal(await publish(sample,writer),version)
  assert.equal(writes,original)
  const changed={...sample,data:structuredClone(sample.data)}
  changed.data.phrases[0]='Edited'
  await assert.rejects(publish(changed,writer,'wrong'))
  const broken=async(key,...args)=>key.includes('/objects/')?{bytes:Buffer.from('bad')}:writer(key,...args)
  await assert.rejects(publish(changed,broken,version),/verification failed/)
  assert.equal(writes,original)
  await publish(changed,writer,version)
  assert.equal(writes,original+1)
  assert.equal((await readR2(reader)).data.phrases[0],'Edited')
})

test('hard refreshes restore a claimed face without spending new visitor joins',async t=>{
  const {connect,get,advance}=await serve(t)
  const owner=await connect('',{},true)
  await owner.post('resume')
  await owner.post('start')
  advance(unlockMs)
  await owner.post('stop')
  assert.equal((await owner.claim('a'.repeat(32))).status,200)
  await owner.reader.cancel()
  // A new document has the cookie but no Last-Event-ID.
  const headers={cookie:owner.cookie}
  for(let i=0;i<16;i++){
    const {state}=await connect('',headers)
    assert.equal(state.id,1)
    assert.equal(state.sid,owner.state.sid)
  }
  for(let i=0;i<11;i++)await connect()
  assert.equal((await get('/events')).status,429)
  assert.equal((await connect('',headers)).state.id,1)
})

test('rotating cookies cannot generate unlimited new visitor claims',async t=>{
  const {connect,get,advance}=await serve(t)
  for(let i=0;i<12;i++)await connect()
  assert.equal((await get('/events')).status,429)
  advance(60001)
  assert.equal((await connect()).state.id,0)
})

test('asset access is paced even for a valid session',async t=>{
  const {connect,get,advance}=await serve(t)
  const {state,cookie}=await connect()
  const read=async()=>{
    const res=await get(state.model.src,{headers:{cookie}})
    await res.arrayBuffer()
    return res.status
  }
  for(let i=0;i<120;i++)assert.equal(await read(),200)
  assert.equal(await read(),429)
  advance(50)
  assert.equal(await read(),200)
})

test('only the owner can edit a message and nearby viewers see changes live',{timeout:5000},async t=>{
  const {connect,get,restart,advance}=await serve(t,true)
  const owner=await connect('',{},true)
  const other=await connect('',{},true)
  const preview=await connect('?preview=3',{},true)
  const post=async(peer,action,body,credentials=peer)=>{
    const headers={'X-Play':credentials.state.channel}
    if(credentials.cookie)headers.cookie=credentials.cookie
    return (await get(peer.base+action,{method:'POST',headers,body})).status
  }
  const decoder=new TextDecoder()
  let buffer=''
  async function receive(event){
    for(;;){
      const end=buffer.indexOf('\n\n')
      if(end<0){
        const {value,done}=await other.reader.read()
        assert.equal(done,false)
        buffer+=decoder.decode(value,{stream:true})
        continue
      }
      const block=buffer.slice(0,end)
      buffer=buffer.slice(end+2)
      if(block.startsWith('event: '+event+'\n'))return JSON.parse(block.split('\ndata: ')[1])
    }
  }
  assert.equal(await post(owner,'message','no',other),404)
  assert.equal(await post(owner,'message','no',{...other,cookie:owner.cookie}),403)
  assert.equal(await post(preview,'message','no'),403)
  assert.equal(await post(preview,'nearby','1'),403)
  assert.equal(await post(owner,'message','no'),403)
  await owner.post('resume')
  await owner.post('start')
  advance(unlockMs)
  await owner.post('stop')
  assert.equal((await owner.claim('a'.repeat(32))).status,200)
  assert.deepEqual(await receive('roster'),{size:sample.data.portraits.length,ids:[1]})
  assert.equal(await post(owner,'message','x'.repeat(321)),413)
  assert.equal(await post(owner,'message','😎'.repeat(41)),400)
  assert.equal(await post(owner,'message','a\nb'),400)
  assert.equal(await post(owner,'message','  Hi 🌬  '),204)
  assert.equal(await post(owner,'message','spam'),429)
  assert.equal(await post(other,'nearby',Array(145).fill(1).join(',')),400)
  assert.equal(await post(other,'nearby','2'),204)
  assert.deepEqual(await receive('nearby'),[])
  advance(1000)
  assert.equal(await post(other,'nearby','1,2'),204)
  assert.deepEqual(await receive('nearby'),[{id:1,text:'Hi 🌬'}])
  const text='😎'.repeat(40)
  assert.equal(await post(owner,'message',text),204)
  assert.deepEqual(await receive('speech'),{id:1,text})
  for(const client of [owner,other,preview])await client.reader.cancel()
  await restart()
  const back=await connect('',{cookie:owner.cookie},true)
  assert.equal(back.state.message,text)
  assert.equal((await connect('',{cookie:other.cookie})).state.message,'')
  assert.equal(await post(back,'message',''),204)
  assert.equal((await connect('',{cookie:owner.cookie})).state.message,'')
  await back.reader.cancel()
})

test('private games require real Turnstile configuration and a matching verification result',async()=>{
  for(const mode of ['local','r2'])assert.throws(()=>protection(mode,{}))
  assert.throws(()=>protection('sample',{NODE_ENV:'production'}))
  assert.throws(()=>protection('sample',{TURNSTILE_SITE_KEY:'partial'}))
  assert.ok(await protection('sample',{}).verify('offline-sample'))
  const env={TURNSTILE_SITE_KEY:'public-widget',TURNSTILE_SECRET_KEY:'fixture',TURNSTILE_HOSTNAME:'game.example'}
  assert.throws(()=>turnstile({...env,TURNSTILE_SITE_KEY:'1x00000000000000000000AA'}))
  const valid={success:true,hostname:'game.example',action:'claim_face',cdata:'ticket'}
  let result
  const guard=turnstile(env,async(url,init)=>{
    assert.equal(url,'https://challenges.cloudflare.com/turnstile/v0/siteverify')
    assert.equal(init.redirect,'error')
    assert.equal(init.method,'POST')
    assert.deepEqual(Object.fromEntries(init.body),{secret:'fixture',response:'answer'})
    return Response.json(result)
  })
  for(const change of [{success:false},{hostname:'other.example'},{action:'other'},{cdata:'another'}]){
    result={...valid,...change}
    assert.equal(await guard.verify('answer','ticket'),false)
  }
  result=valid
  assert.ok(await guard.verify('answer','ticket'))
  await assert.rejects(turnstile(env,async()=>new Response(null,{status:502})).verify('answer','ticket'))
})

test('only ten cumulative seconds of visible motor use qualify, including after a restart',async t=>{
  let verified=0
  const guard={siteKey:'fixture-site',verify(token,challenge){
    verified++
    return token===challenge
  }}
  const {connect,get,restart,advance}=await serve(t,false,sample,guard)
  const tab=await connect('',{},true),headers={cookie:tab.cookie}
  const sibling=await connect('',headers,true)
  const device='a'.repeat(32)
  assert.equal(tab.state.id,0)
  assert.equal(tab.state.allocation.goal,10000)
  assert.equal((await get('/neoprint.js')).status,200)
  assert.match((await get('/')).headers.get('content-security-policy'),/frame-src https:\/\/challenges.cloudflare.com/)
  await tab.post('resume')
  advance(12000)
  await sibling.post('resume')
  await tab.post('start')
  await sibling.post('start')
  advance(4500)
  await tab.post('pause')
  await sibling.post('pause')
  advance(90000)
  assert.equal((await tab.claim(device)).status,409)
  assert.equal(verified,0)
  await tab.reader.cancel()
  await sibling.reader.cancel()
  await restart()
  const back=await connect('',headers,true)
  assert.equal(back.state.allocation.blown,4500)
  await back.post('resume')
  await back.post('start')
  advance(5499)
  assert.equal((await back.claim(device)).status,409)
  advance(1)
  await back.post('stop')
  assert.equal((await back.claim('invalid')).status,400)
  assert.equal((await back.claim(device,tab.state.allocation.challenge)).status,422)
  assert.equal((await get(back.base+'portrait/1',{headers})).status,404)
  assert.equal((await back.claim(device)).status,429)
  advance(2001)
  assert.deepEqual(await (await back.claim(device,back.state.allocation.challenge)).json(),{id:1})
  assert.equal(verified,2)
  assert.equal((await get(back.base+'portrait/1/detail',{headers})).status,200)
  await back.reader.cancel()
  await restart()
  const owner=await connect('',headers,true)
  assert.equal(owner.state.id,1)
  assert.deepEqual(owner.state.allocation.letter,sample.data.assignment)
  await owner.post('acknowledge')
  await owner.reader.cancel()
  assert.equal((await connect('',headers)).state.allocation,undefined)
})

test('simultaneous duplicate claims never share ownership and other devices on the same IP qualify',async t=>{
  const {connect,advance,get,restart}=await serve(t,true)
  const peers=await Promise.all([1,2,3].map(()=>connect('',{},true)))
  async function roster(tab){
    return (await get(tab.base+'roster',{headers:{cookie:tab.cookie}})).json()
  }
  assert.deepEqual(await roster(peers[0]),{size:sample.data.portraits.length,ids:[]})
  for(const peer of peers){
    await peer.post('resume')
    await peer.post('start')
  }
  advance(10000)
  for(const peer of peers)await peer.post('stop')
  const device='b'.repeat(32)
  const results=await Promise.all(peers.slice(0,2).map(async p=>(await p.claim(device)).json()))
  const winner=results.findIndex(r=>r.id===1)
  assert.notEqual(winner,-1)
  const loser=peers[1-winner],owner=peers[winner],other=peers[2]
  assert.deepEqual(results[1-winner],{id:null})
  assert.equal((await get(loser.base+'message',{method:'POST',headers:{cookie:loser.cookie,
    'X-Play':loser.state.channel},body:'stolen'})).status,403)
  assert.equal((await get(owner.base+'portrait/1',{headers:{cookie:loser.cookie}})).status,404)
  assert.equal((await get(owner.base+'portrait/1/profile',{headers:{cookie:loser.cookie}})).status,404)
  assert.deepEqual(await (await owner.claim(device)).json(),{id:1})
  assert.deepEqual(await (await other.claim('c'.repeat(32))).json(),{id:2})
  assert.deepEqual((await roster(loser)).ids,[1,2])
  assert.equal((await get(loser.base+'portrait/2',{headers:{cookie:loser.cookie}})).status,200)
  assert.equal((await get(loser.base+'portrait/3',{headers:{cookie:loser.cookie}})).status,404)
  const profile=await get(loser.base+'portrait/1/profile',{headers:{cookie:loser.cookie}})
  assert.deepEqual(await profile.json(),sample.data.portraits[0].profile)
  assert.match(profile.headers.get('cache-control'),/no-store/)
  assert.equal((await get(loser.base+'portrait/3/profile',{headers:{cookie:loser.cookie}})).status,404)
  for(const peer of peers)await peer.reader.cancel()
  await restart()
  const newcomer=await connect('',{},true)
  assert.equal(newcomer.state.id,0)
  assert.deepEqual(newcomer.state.roster,{size:sample.data.portraits.length,ids:[1,2]})
  assert.equal(newcomer.state.allocation.blown,0)
  assert.deepEqual((await roster(newcomer)).ids,[1,2])
  await newcomer.post('resume')
  await newcomer.post('start')
  advance(unlockMs)
  await newcomer.post('stop')
  assert.deepEqual(await (await newcomer.claim(device)).json(),{id:null})
  const refreshed=await connect('',{cookie:newcomer.cookie})
  assert.equal(refreshed.state.id,0)
  assert.equal(refreshed.state.allocation.duplicate,true)
  assert.deepEqual((await roster(newcomer)).ids,[1,2])
  assert.equal((await connect('',{cookie:owner.cookie})).state.id,1)
  await newcomer.reader.cancel()
  const back=await connect('',{cookie:loser.cookie},true)
  assert.equal(back.state.id,0)
  assert.deepEqual(await (await back.claim(device)).json(),{id:null})
  await back.reader.cancel()
})

test('the register and preview expose only the scheduled pool',async t=>{
  const portraits=sample.data.portraits.map((p,i)=>({...p,historical:i>=2}))
  const roster={first:3,interval:2,through:3,laterInterval:4,historicalOrder:[portraits[3].key,portraits[2].key]}
  const {connect,get}=await serve(t,true,{...sample,data:{...sample.data,portraits,roster}})
  const visitor=await connect()
  const headers={cookie:visitor.cookie}
  assert.deepEqual(await (await get(visitor.base+'roster',{headers})).json(),{size:3,ids:[]})
  assert.deepEqual(visitor.state.roster,{size:3,ids:[]})
  assert.equal((await get(visitor.base+'portrait/3',{headers})).status,404)
  const preview=await connect('?preview=4')
  assert.deepEqual(await (await get(preview.base+'roster')).json(),{size:3,ids:[1,2,3]})
  assert.deepEqual(preview.state.roster,{size:3,ids:[1,2,3]})
  for(const [id,p] of [[3,portraits[3]],[4,portraits[0]]]){
    assert.deepEqual(await (await get(preview.base+'portrait/'+id+'/profile')).json(),p.profile)
    const res=await get(preview.base+'portrait/'+id)
    assert.deepEqual(Buffer.from(await res.arrayBuffer()),await sample.read(p.src))
    assert.equal(res.headers.has('x-decoration'),id===4)
  }
})

test('a verification outage or preview cannot allocate a face',async t=>{
  const guard={siteKey:'fixture-site',verify:async()=>{throw Error('offline')}}
  const {connect,advance,get}=await serve(t,true,sample,guard)
  const device='d'.repeat(32)
  const preview=await connect('?preview=1',{},true)
  assert.equal((await preview.claim(device)).status,403)
  await preview.reader.cancel()
  const tab=await connect('',{},true)
  await tab.post('resume')
  await tab.post('start')
  advance(10000)
  assert.equal((await tab.claim(device)).status,503)
  const roster=await get(tab.base+'roster',{headers:{cookie:tab.cookie}})
  assert.deepEqual((await roster.json()).ids,[])
  await tab.reader.cancel()
})

test('repairs and excess elapsed time cannot earn a face',()=>{
  const data=structuredClone(sample.data)
  data.rules.wear=4000
  const play=game(data,0,42)
  assert.ok(play.advance(30000,true).repair)
  assert.equal(play.blownMs,4000)
  play.advance(60000,true)
  assert.equal(play.blownMs,4000)
  finishRepair(play)
  play.advance(3200,true)
  assert.equal(play.blownMs,7200)
})
