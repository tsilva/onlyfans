import {available,prepareStory,migrateStory} from './milestones.mjs'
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
import {checkContinuity,manifest,publish,r2,readR2,verifyR2} from './r2.mjs'
import {sync} from './scripts/sync-catalogue.mjs'
import {fanSequence,game,checkModels} from './game.mjs'
import {characterProfile,checkNotices,checkProfiles,inboxContent,letterBody,mailFor,collectionCards} from './roster.mjs'
import {letterParagraphs} from './public/speech.mjs'
import {portraitFrames} from './public/resolution.mjs'
import {fileInspector,privateText} from './scripts/check-private.mjs'
import {protection,turnstile} from './turnstile.mjs'

const fixture=await localCatalogue('sample')
const sample={...fixture,data:structuredClone(fixture.data)}
Object.assign(sample.data.rules,{clock:'input',rotate:true})

test('notices are optional plain text, never arbitrary catalogue objects',()=>{
  checkNotices({})
  checkNotices(sample.data)
  for(const assignment of [null,{}, {lines:[]},{lines:[' ']},{lines:[{}]}])
    assert.throws(()=>checkNotices({assignment}),/assignment letter/)
  for(const registryNotice of [null,' ',{draft:true}])
    assert.throws(()=>checkNotices({registryNotice}),/registry notice/)
  for(const inbox of [null,{},[null],[{subject:' ',lines:['a']}],[{subject:'a',lines:[]}],[{subject:'a',lines:[{}]}]])
    assert.throws(()=>checkNotices({inbox}),/inbox message/)
  checkNotices({inbox:[]})
  assert.throws(()=>checkNotices({inbox:[{...sample.data.inbox[0],sender:{}}]}),/inbox message/)
})

test('letter emphasis is scoped to the current letter and must match unambiguous text',()=>{
  assert.deepEqual(inboxContent(sample.data,0,'inbox'),[sample.data.inbox[0].subject])
  assert.equal(inboxContent(sample.data,0,'inbox/2'),undefined)
  assert.deepEqual(inboxContent(sample.data,0,'inbox/1'),sample.data.inbox[0])
  const lines=['One cup, two cups.','One plate for #{id}.']
  assert.deepEqual(letterBody({lines,draft:true}),{lines})
  const note={lines,emphasis:{bold:['#{id}']}}
  assert.deepEqual(letterBody(note,42),{lines:[lines[0],'One plate for #42.'],emphasis:{bold:['#42']}})
  for(const emphasis of [null,[],{html:['cup']},{bold:'plate'},{bold:['']},{bold:[42]},
    {bold:['fork']},{italic:['One']},{bold:['cup']},{bold:['id']},{bold:['two cups'],underline:['cups']}]){
    assert.throws(()=>checkNotices({notes:[{lines,emphasis}]}),/Invalid letter emphasis/)
  }
})

function mockLetterDocument(t){
  globalThis.document={createElement:tag=>({
    tag,children:[],append(...parts){this.children.push(...parts)}
  })}
  t.after(()=>delete globalThis.document)
}

test('letters render ordered emphasis and keep other text literal',t=>{
  mockLetterDocument(t)
  const lines=['<b> #{id}, green tea.','Plain text.']
  const emphasis={underline:['tea'],bold:['#{id}'],italic:['green']}
  const [first,second]=letterParagraphs({lines,emphasis},42)
  assert.equal(first.tag,'p')
  assert.deepEqual(first.children.map(part=>typeof part==='string'?part:[part.tag,part.textContent]),
    ['<b> ',['strong','#42'],', ',['em','green'],' ',['u','tea'],'.'])
  assert.deepEqual(second.children,[lines[1]])
})

test('a saved note uses the current display handle and preserves styled placeholders',t=>{
  mockLetterDocument(t)
  const label='Attn {username|Patron}'
  const note=letterBody({lines:[label,'Seat {id}'],emphasis:{bold:[label]}},42)
  const render=(id,name)=>{
    const [first,second]=letterParagraphs(note,id,name)
    const mark=first.children[1]
    assert.equal(mark.tag,'strong')
    assert.deepEqual(second.children,['Seat 42'])
    return mark.textContent
  }
  assert.equal(render(42,'Teapot'),'Attn @Teapot')
  assert.equal(render(42,'Saucer'),'Attn @Saucer')
  assert.equal(render(42,''),'Attn @fan042')
  assert.equal(render(0),'Attn Patron')
  assert.throws(()=>letterBody({lines:[label],emphasis:{bold:['Patron']}}),/Invalid letter emphasis/)
})

test('the local content check rejects copied catalogue text without quoting it',()=>{
  const {data,files}=sample
  const inspect=privateText(data,files)
  inspect('const placeholder = "Loading…"')
  for(const value of [data.registryNotice,...data.registryNotice.split('\n'),data.assignment.lines[0],data.phrases[0],
    data.screens[0].path,data.screens[0].title,data.screens[0].boot[0],
    data.inbox[0].subject,data.inbox[0].sender,data.inbox[0].lines[0],data.portraits[0].profile.name,data.models[0].displayName,data.events[0].tracks[0].frames[0].caption,
    data.panel.label,data.ui.office,data.events[0].tracks[0].frames[0].alt,
    data.portraits[0].src]){
    assert.throws(()=>inspect(JSON.stringify(value.toUpperCase())),
      {message:'Private catalogue text in a tracked file'})
  }
})

test('copied and embedded media are detected without logging the source',async()=>{
  const inspect=await fileInspector(sample)
  const bytes=await sample.read(sample.data.panel.sprite)
  assert.throws(()=>inspect('output.webp',bytes),/Private artwork/)
  const css=Buffer.from('url(data:image/webp;base64,'+bytes.toString('base64')+')')
  assert.throws(()=>inspect('output.css',css),/Embedded private artwork/)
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
  assert.deepEqual((await source('sample')).data,fixture.data)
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
  const first=(await manifest(fixture)).revision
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
  writeFileSync(join(root,'catalogue.json'),JSON.stringify({...data,roster:{order:[]}}))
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

// Keep first-transition and legacy save tests independent of the demo schedule.
function firstTransitionSample(){
  const data=structuredClone(sample.data)
  data.events[0].tracks[0].from=1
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

const {period,wait,delay,rate,goal:unlockMs}=sample.data.rules
const travel=(wait-delay)/rate
function finishTransition(play){
  play.advance(delay,false)
  const {ticket}=play.state().transition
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

test('the sample runs its own clock without input or a model change',()=>{
  const play=game(fixture.data,0,9)
  const initial=play.state().model
  assert.ok(play.advance(period,false).transition)
  const ready=finishTransition(play)
  assert.equal(ready.displayName,initial.displayName)
  assert.equal(play.blownMs,0)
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
  play.advance(period,true)
  const live=structuredClone(play.liveSession())
  delete live.model.rpm
  delete live.model.displayName
  assert.equal(live.transition.model,undefined)
  const resumed=game(data,12,42,play.snapshot(),data.models[0],live)
  assert.deepEqual(resumed.state().model,play.state().model)
  assert.deepEqual(resumed.state().transition,play.state().transition)
  const ready=finishTransition(play)
  assert.equal(finishTransition(resumed).displayName,ready.displayName)
  assert.notEqual(ready.displayName,initial.displayName)
  check(ready)
})

test('every new player starts alike and each rotation resumes across round boundaries',()=>{
  const {data}=sample
  for(const seed of [0,1,7,42]){
    const play=game(data,1,seed)
    assert.equal(play.modelIndex,0)
    for(let i=0;i<2*data.models.length;i++){
      const saved=play.snapshot()
      assert.ok(!('collection' in saved))
      assert.ok(!('collection' in play.liveSession()))
      const resumed=game(data,1,seed,saved)
      assert.equal(resumed.modelIndex,play.modelIndex)
      play.advance(period,true)
      resumed.advance(period,true)
      assert.equal(finishTransition(resumed).displayName,finishTransition(play).displayName)
    }
  }
  assert.equal(game(data,1,7,{},data.models[1]).modelIndex,1)
})

test('old saves keep the original random draw and round size when models are added',()=>{
  const {data}=sample
  const size=data.models.length-1
  const sequence=fanSequence(data.models,42,undefined,undefined,size)
  const legacy={fans:{start:0,size,offset:0},collection:[1,0],messageOffset:1}
  const idle=game(data,0,42,{},data.models[1]).liveSession()
  idle.collection=[1]
  const fresh=game(data,0,42,{},undefined,idle)
  assert.equal(fresh.assets.get(fresh.state().model.src.split('/').at(-1)),data.models[0].src)
  let play=game(data,1,42,legacy)
  for(let i=0;i<size+data.models.length;i++){
    assert.equal(play.state().model.displayName,sequence.next().value.displayName)
    assert.equal(play.messageOffset,1)
    play.advance(period,true)
    finishTransition(play)
    play=game(data,1,42,play.snapshot())
  }
})

test('discovery cards show the latest find first and omit private owner keys',()=>{
  const cards=collectionCards(sample.data,[{number:1,model:0,at:null},
    {number:2,model:1,finder:'private-key',id:12,username:'Finch',at:1000}])
  assert.deepEqual(cards.map(m=>m.number),[2,1])
  assert.deepEqual(cards[0].discovery,{id:12,username:'Finch',at:1000})
  assert.equal(cards[1].discovery,null)
  assert.ok(!JSON.stringify(cards).includes('private-key'))
})

test('the server measures cumulative motor use, transition delay and event conditions',()=>{
  const {data}=firstTransitionSample()
  data.events[0].tracks[0].from=3
  const play=game(data,12,42)
  assert.deepEqual(play.advance(period*10,false),{})
  play.advance(period/2,true)
  play.advance(period,false)
  assert.equal(play.advance(period/2-1,true).transition,undefined)
  const {transition}=play.advance(1,true)
  assert.equal(transition.event,undefined)
  assert.equal(play.shown(transition.ticket),false)
  assert.equal(transition.note,undefined)
  assert.ok(play.advance(wait*2,true).transition.note)
  assert.equal(play.state().transition.wait,travel)
  assert.ok(play.shown(transition.ticket))
  assert.equal(play.advance(travel-1,false).ready,undefined)
  assert.ok(play.advance(1,false).ready.src)
  assert.equal(play.advance(period,true).transition.event,undefined)
  finishTransition(play)
  play.advance(period,true)
  const {event}=play.advance(delay,false).transition
  assert.equal(event.caption,data.events[0].tracks[0].frames[0].caption)
  assert.deepEqual(event.profile,data.events[0].profile)
  assert.equal(event.after,undefined)
})

test('a resumed timeline retains the whole route and its remaining time',()=>{
  const play=game(sample.data,1,42)
  const early=play.advance(period,true).transition
  for(const field of ['delay','spanMs','wait','event','note','model'])assert.ok(!(field in early))
  const {transition}=play.advance(delay,false)
  assert.equal(transition.spanMs,travel)
  assert.equal(transition.wait,travel)
  assert.ok(play.shown(transition.ticket))
  const elapsed=Math.floor(transition.spanMs/2)
  play.advance(elapsed,false)
  const resumed=game(sample.data,1,42,play.snapshot())
  const pending=resumed.state().transition
  assert.equal(pending.spanMs,transition.spanMs)
  assert.equal(pending.wait,transition.spanMs-elapsed)
  assert.ok(resumed.advance(pending.wait,false).ready.src)
})

test('older timeline saves keep their position and round a partial millisecond up',()=>{
  const play=game({...sample.data,rules:{...sample.data.rules,rate:2}},1,42,{cycles:1,wait:2001,panelShown:true})
  assert.equal(play.state().transition.wait,1001)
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
      play.advance(period,true)
      const {note}=play.advance(delay,false).transition
      assert.equal(note.lines[0],'Hello #17')
      assert.notEqual(note.lines[1],last)
      last=note.lines[1]
      seen.add(last)
      play=game(data,17,42,play.snapshot())
      const restored=play.state().transition.note
      assert.notEqual(restored.sprite,note.sprite)
      assert.deepEqual({...restored,sprite:note.sprite},note)
      finishTransition(play)
    }
    assert.deepEqual(seen,pool)
  }
  data.notes=[]
  assert.throws(()=>validate(data))
})

test('a pending pre-shuffle transition keeps its model note until the replacement arrives',()=>{
  const {data}=sample
  const model=data.models[1]
  let play=game(data,1,42,{wait:wait-delay,cycles:1},model)
  assert.equal(play.state().transition.note.lines[1],data.notes[model.note].lines[1])
  play=game(data,1,42,play.snapshot(),model)
  assert.equal(play.state().transition.note.lines[1],data.notes[model.note].lines[1])
  finishTransition(play)
  play.advance(period,true)
  assert.equal(play.snapshot().notices.offset,0)
})

test('only a hit on the displayed strip from a running fan advances the banner',()=>{
  const play=game(sample.data,1,1,{lineMs:90000})
  const {bannerId}=play.state()
  assert.equal(play.peel(bannerId,true),undefined)
  play.shown(bannerId)
  play.advance(90000,false)
  play.advance(period-1,true)
  assert.equal(play.state().bannerId,bannerId)
  assert.equal(play.peel(bannerId,false),undefined)
  const next=play.peel(bannerId,true)
  assert.notEqual(next.bannerId,bannerId)
  play.shown(next.bannerId)
  assert.equal(play.peel(bannerId,true),undefined)
  play.advance(1,true)
  assert.equal(play.peel(next.bannerId,true),undefined)
  assert.equal(play.state().bannerId,next.bannerId)
})

test('shuffled banners wait for display and resume across round boundaries independently of motors',()=>{
  const {data}=sample
  const continuous=game(data,1,0)
  let reloaded=game(data,1,0)
  assert.equal(reloaded.state().phrase,data.phrases[0])
  const jokes=data.phrases.slice(1)
  let last
  for(let round=0;round<6;round++){
    const seen=new Set()
    for(let i=0;i<jokes.length;i++){
      continuous.shown(continuous.state().bannerId)
      reloaded=game(data,1,0,reloaded.snapshot())
      reloaded.shown(reloaded.state().bannerId)
      const line=reloaded.peel(reloaded.state().bannerId,true).phrase
      assert.equal(line,continuous.peel(continuous.state().bannerId,true).phrase)
      assert.notEqual(last,line)
      last=line
      seen.add(line)
      continuous.advance(period,true)
      finishTransition(continuous)
    }
    assert.deepEqual(seen,new Set(jokes))
  }
})

test('appending phrases preserves the current round and includes new material in the next',()=>{
  const data=structuredClone(sample.data)
  const play=game(data,1,77)
  function next(g){
    g.shown(g.state().bannerId)
    return g.peel(g.state().bannerId,true).phrase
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

test('stable keys survive policy edits and duplicate keys are rejected',()=>{
  const {data}=firstTransitionSample()
  const play=game(data,1,42)
  play.advance(period,true)
  const {event}=play.advance(delay,false).transition
  assert.ok(play.shown(event.ticket))
  finishTransition(play)
  const [item]=data.events
  data.events.push(structuredClone(item))
  assert.throws(()=>validate(data))
  item.tracks[0].from=2
  data.events[1].id='another'
  const resumed=game(data,1,42,play.snapshot())
  resumed.advance(period,true)
  assert.ok(resumed.shown(resumed.advance(delay,false).transition.event.ticket))
  assert.deepEqual(resumed.snapshot().seen,[item.id,'another'])
})

test('only current media have handles, including across worker changes and reloads',()=>{
  const {data}=firstTransitionSample()
  const [item]=data.events
  const [track]=item.tracks
  const [frame]=track.frames
  const image={...frame.image,src:'art/new.webp',detail:'art/large.webp'}
  item.arrivalMp3='U2FtcGxl'
  track.frames.push({...frame,at:400,caption:'Amber',motion:1},{...frame,image,at:900,caption:'Violet',motion:2})
  assert.ok(validate(data).has(image.detail))
  let play=game(data,1,42)
  const initial=play.state().model
  const pending=play.advance(period,true).transition
  assert.equal(pending.event,undefined)
  assert.equal(pending.model,undefined)
  assert.equal(play.assets.size,4)
  assert.equal(play.shown(pending.ticket),false)
  const first=play.advance(delay,false).transition
  assert.ok(play.shown(first.ticket))
  assert.equal(first.event.arrivalMp3,item.arrivalMp3)
  assert.equal(play.shown(first.event.ticket),false)
  assert.equal(first.event.caption,frame.caption)
  assert.ok(!JSON.stringify(play.state()).includes('Amber'))
  const restore=()=>game(data,1,42,play.snapshot(),undefined,JSON.parse(JSON.stringify(play.liveSession())))
  play=restore()
  assert.equal(play.advance(399,false).transition,undefined)
  const current=play.advance(1,false).transition.event
  assert.equal(current.caption,'Amber')
  assert.equal(current.arrivalMp3,undefined)
  assert.ok(![...play.assets.values()].includes(image.src))
  const saved=play.snapshot()
  for(const key of [item.arrivalMp3,'Amber','Violet','/events/','art/',first.ticket])
    assert.ok(!JSON.stringify(saved).includes(key))
  const offline=game(data,1,42,saved)
  assert.equal(offline.state().transition.event.caption,current.caption)
  assert.notEqual(offline.state().model.src,initial.src)
  const final=play.advance(500,false).transition.event
  assert.equal(final.caption,'Violet')
  assert.equal(final.motion,2)
  assert.equal(play.assets.get(final.image.src.split('/').at(-1)),image.src)
  play=restore()
  assert.equal(play.shown(current.ticket),false)
  assert.ok(play.shown(final.ticket))
  assert.equal(play.shown(final.ticket),false)
  play=restore()
  assert.equal(play.state().transition.event,undefined)
  assert.ok(play.advance(travel-900,false).ready)
  assert.equal(play.assets.size,4)
  assert.equal(play.assets.has(initial.src.split('/').at(-1)),false)
})

test('independent draws advance on receipt and survive restarts',()=>{
  const {data}=firstTransitionSample()
  const [e]=data.events
  e.once=false
  e.pool=['Cyan','Magenta','Yellow','Black']
  delete e.tracks[0].frames[0].caption
  e.tracks.push({...e.tracks[0],from:7,left:true})
  validate(data)
  let play=game(data,1,22),last
  for(let round=0;round<4;round++){
    const seen=new Set()
    for(let i=0;i<e.pool.length;i++){
      play.advance(period,true)
      const {event}=play.advance(delay,false).transition
      assert.equal(Boolean(event.left),play.snapshot().cycles>=7)
      assert.notEqual(event.caption,last)
      seen.add(last=event.caption)
      play=game(data,1,22,play.snapshot())
      const current=play.state().transition.event
      assert.equal(current.caption,last)
      assert.equal(play.shown(event.ticket),false)
      assert.ok(play.shown(current.ticket))
      assert.equal(play.state().transition.event,undefined)
      finishTransition(play)
    }
    assert.deepEqual(seen,new Set(e.pool))
  }
})

test('legacy positions and receipts resume without replaying the completed item',()=>{
  const {data}=firstTransitionSample()
  const [e]=data.events
  e.once=false
  e.pool=['X','Y']
  e.slot='samplePosition'
  e.arrivalMp3='A'.repeat(16388)
  const play=game(data,1,42,{cycles:1,wait:wait-delay,seen:[e.id],samplePosition:{offset:1}})
  assert.equal(play.snapshot().positions[e.id].offset,1)
  assert.equal(play.state().transition.event,undefined)
  finishTransition(play)
  play.advance(period,true)
  const {event}=play.advance(delay,false).transition
  assert.ok(event)
  assert.equal(event.arrivalMp3,undefined)
})

test('upgrading a worker keeps progress and discards incompatible media handles',()=>{
  const {data}=firstTransitionSample()
  data.legacy={cycles:'x',elapsed:'y',panelShown:'z'}
  const stale={sid:'abc',assets:[['previous','unavailable']],model:{src:'unused'}}
  const play=game(data,12,42,{x:2,y:period-1},undefined,stale)
  assert.equal(play.sid,stale.sid)
  assert.ok(!play.assets.has('previous'))
  assert.ok(!JSON.stringify(play.state()).includes('unused'))
  assert.ok(play.advance(1,true).transition)
  const {transition}=play.advance(delay,false)
  assert.ok(play.shown(transition.ticket))
  const saved=play.snapshot()
  assert.equal(saved.x,3)
  assert.equal(saved.y,0)
  assert.equal(saved.z,true)
})

test('invalid plans and unlisted media fail validation',()=>{
  for(const invalid of [
    d=>d.rules.goal=0,d=>d.rules.rate=0,d=>d.rules.clock='invalid',
    d=>d.panel.steps=[],d=>d.panel.sprite='../bad.webp',d=>d.panel.layout={},
    (d,e)=>e.id='',(d,e)=>e.pool=['X','X'],(d,e)=>e.tracks=[],
    (d,e,t)=>e.tracks.push(t),(d,e,t)=>t.duration=0,
    (d,e,t,f)=>t.frames.push({...f,at:t.duration}),(d,e,t,f)=>t.frames.push(f),
    (d,e,t,f)=>f.motion=99,(d,e,t,f)=>delete f.caption,(d,e,t,f)=>f.image.src='../bad.webp',
    (d,e,t,f)=>f.image.detail='art/../bad.webp',(d,e,t,f)=>f.alt=' '
  ]){
    const {data}=firstTransitionSample(),[event]=data.events,[track]=event.tracks
    invalid(data,event,track,track.frames[0])
    assert.throws(()=>validate(data))
  }
})

const pass={siteKey:'fixture-site',verify:async token=>token==='valid'}
async function serve(t,preview=false,catalogue=sample,guard=pass,{debug=false,previewFlags}={}){
  const dir=mkdtempSync(join(tmpdir(),'sample-game-'))
  let now=1000
  let server
  async function close(){
    server.closeAllConnections()
    await new Promise(resolve=>server.close(resolve))
  }
  async function restart(){
    if(server)await close()
    server=createServer(catalogue,dir,{sample:preview,debug,previewFlags,clock:()=>now,guard})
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
    assert.equal(res.headers.get('content-type'),'application/json')
    assert.match(res.headers.get('cache-control'),/no-store/)
    const state=await res.json()
    assert.ok(Number.isSafeInteger(state.total))
    const cookie=res.headers.get('set-cookie')?.split(';')[0]
    const base='/events/'+state.sid+'/'
    async function post(action){
      const headers={'X-Play':state.channel}
      if(cookie)headers.cookie=cookie
      const result=await get(base+action,{method:'POST',headers})
      if((action.startsWith('peel/')||action==='sync')&&result.status===200)return result.json()
      assert.equal(result.status,204,action)
    }
    function claim(device,token='valid'){
      return get(base+'claim',{method:'POST',headers:{cookie,'X-Play':state.channel},body:JSON.stringify({device,token})})
    }
    async function playFor(ms,...others){
      while(ms>4000){
        now+=4000
        await post('sync')
        for(const other of others)await other.post('sync')
        ms-=4000
      }
      now+=ms
    }
    const close=()=>post('close')
    if(!live)await close()
    return {state,base,cookie,close,post,claim,playFor}
  }
  function progress(){
    const db=new DatabaseSync(join(dir,'claims.sqlite'),{readOnly:true})
    try{return db.prepare('SELECT state FROM progress UNION ALL SELECT state FROM applicants').all().map(row=>JSON.parse(row.state))}
    finally{db.close()}
  }
  return {get,connect,dir,progress,restart,advance:ms=>{now+=ms}}
}

test('priority mail follows existing receipts and retains its position on reload',async t=>{
  const data=structuredClone(sample.data)
  const {connect,get,restart}=await serve(t,false,{...sample,data})
  const previous=await connect('',{},true)
  await previous.post('read/1')
  await previous.close()
  const letter={subject:'New type',lines:['Check the proof.']}
  data.priorityLetter=letter
  await restart()
  const fresh=await connect('',{},true)
  const read=async(tab,path='')=>(await get(tab.base+'inbox'+path,{headers:{cookie:tab.cookie}})).json()
  assert.equal(fresh.state.messageCount,3)
  assert.deepEqual(await read(fresh),[letter.subject])
  assert.deepEqual(await read(fresh,'/1'),letter)
  await fresh.post('read/1')
  const back=await connect('',{cookie:previous.cookie},true)
  assert.equal(back.state.messageOffset,1)
  assert.deepEqual(await read(back),[data.inbox[0].subject,letter.subject])
  await back.post('read/2')
  await Promise.all([back.close(),fresh.close()])
  await restart()
  const resumed=await connect('',{cookie:back.cookie})
  assert.equal(resumed.state.messageOffset,2)
  assert.deepEqual(await read(resumed,'/2'),letter)
  assert.deepEqual(await read(resumed,'/3'),data.inbox[1])
  assert.deepEqual(await read(await connect('',{cookie:fresh.cookie}),'/2'),data.inbox[0])
  assert.throws(()=>checkNotices({priorityLetter:{}}),/inbox message/)
})

test('retiring letters keeps saved receipts on the same side of priority and earned mail',()=>{
  const [first,second]=sample.data.inbox
  const priorityLetter={subject:'Proof ready',sender:'Print shop',lines:['Check the ink.']}
  const data={...sample.data,inbox:[second],retiredMail:[1],priorityLetter}
  checkNotices(data)
  for(const retiredMail of [[0],[3],[1,1],[2,1],['1'],null])
    assert.throws(()=>checkNotices({...data,retiredMail}),/retired mail/)
  for(const priorityAt of [0,1]){
    for(let offset=0;offset<=3;offset++){
      if(offset<priorityAt)continue
      const play=game(data,1,7,{priorityAt,messageOffset:offset})
      const read=Number(offset>priorityAt)+Number(offset===3)
      assert.deepEqual(play.mailbox(),{messageCount:2,messageOffset:read})
      const content=path=>inboxContent(data,play.messageOffset,path,play.priorityAt)
      assert.deepEqual(content('inbox/1'),priorityLetter)
      assert.equal(content('inbox/2')?.subject,read?second.subject:undefined)
      assert.equal(play.readMessage(2),read>0)
      assert.ok(play.readMessage(1))
      assert.ok(play.readMessage(2))
      assert.equal(play.snapshot().messageOffset,3)
      assert.equal(game(data,1,7,play.snapshot()).state().messageOffset,2)
    }
  }
  const earned={...sample.data,inbox:[],retiredMail:[1,2],screens:[{program:{
    id:'press',mail:[{from:1,letter:first},{from:2,letter:second}]}}]}
  const returning=game(earned,1,7,{messageOffset:2},undefined,undefined,()=>2)
  assert.deepEqual(returning.mailbox(),{messageCount:2,messageOffset:0})
  assert.equal(returning.readMessage(2),false)
  assert.ok(returning.readMessage(1))
  assert.equal(returning.snapshot().messageOffset,3)
  assert.equal(returning.mailbox().messageOffset,1)
})

test('standalone screens expose only the requested text and never open a session',async t=>{
  const [entry]=sample.data.screens
  const draft='Unpublished press notes'
  const other={...entry,path:'/other',label:draft}
  const special='</script><img src=x>'
  const screens=[{...entry,title:special,boot:[special],draft},other]
  for(const path of ['/events','/game','/../file','//press','/press.html',entry.path])
    assert.throws(()=>validate({...sample.data,screens:[entry,{...other,path}]}),/Invalid screen/)
  const {get,connect,progress}=await serve(t,false,{...sample,data:{...sample.data,screens}})
  const page=await get(entry.path)
  assert.equal(page.status,200)
  assert.equal(page.headers.get('set-cookie'),null)
  assert.match(page.headers.get('cache-control'),/no-store/)
  const html=await page.text()
  const nonce=html.match(/<script nonce="([^"]+)">/)[1]
  assert.match(html,/id="power" aria-label="Power" aria-pressed="true"/)
  assert.match(html,/id="sound" aria-label="Sound effects" aria-pressed="true"/)
  assert.ok(!html.includes('id="leave"'))
  new Function(html.split('<script nonce="'+nonce+'">')[1].split('</script>')[0])
  assert.ok(page.headers.get('content-security-policy').includes("script-src 'nonce-"+nonce+"'"))
  assert.ok(html.includes(entry.banner))
  assert.ok(!html.includes(special)&&!html.includes(draft))
  assert.ok(!(await (await get(entry.path+'/?q=1')).text()).includes(nonce))
  assert.equal((await get(entry.path,{method:'POST'})).status,404)
  assert.equal((await get(entry.path+'-extra')).status,404)
  assert.equal((await get('/screen.html')).status,404)
  assert.deepEqual(progress(),[])
  assert.ok(!JSON.stringify((await connect()).state).includes(entry.path))
})

test('a scene loads its image before interaction and releases screen text only on activation',async t=>{
  const [entry]=sample.data.screens
  const scene={src:sample.data.portraits[0].src,alt:'Dot on a page',action:'Print',area:[10,20,50,45]}
  const config=scene=>({...sample.data,screens:[{...entry,scene}]})
  const frame=sample.data.portraits[1].src
  assert.ok(validate(config({...scene,frame:'art/border.webp'})).has('art/border.webp'))
  assert.throws(()=>validate(config({...scene,frame:'../border.webp'})),/Invalid screen/)
  assert.throws(()=>validate({...config({...scene,frame}),archive:[frame]}),/Archived scene/)
  const data=config(scene)
  assert.ok(validate(config({...scene,src:'art/proof.webp'})).has('art/proof.webp'))
  for(const change of [{area:[10,20,95,20]},{area:[0,0,10,-10]},{area:null},{src:'../proof.webp'},{action:''}])
    assert.throws(()=>validate(config({...scene,...change})),/Invalid screen/)
  assert.throws(()=>validate({...data,archive:[scene.src]}),/Archived scene/)
  const {get,progress}=await serve(t,false,{...sample,data})
  const html=await (await get(entry.path)).text()
  assert.ok(html.includes(scene.alt)&&html.includes(scene.action))
  for(const field of [scene.src,entry.boot[0],entry.label,entry.replies.proof])assert.ok(!html.includes(field))
  const image=await get(entry.path+'?image')
  assert.equal(image.headers.get('content-type'),'image/webp')
  assert.match(image.headers.get('cache-control'),/no-store/)
  assert.deepEqual(Buffer.from(await image.arrayBuffer()),await sample.read(scene.src))
  assert.equal((await get(entry.path,{method:'POST'})).status,404)
  const activate={method:'POST',headers:{'X-Interact':'1'}}
  const active=await get(entry.path,activate)
  const {title,path,...text}=entry
  const keys=readFileSync(new URL('./keys.wav',import.meta.url)).toString('base64')
  assert.ok(!html.includes(keys))
  assert.deepEqual(await active.json(),{...text,keys})
  assert.equal(active.headers.get('set-cookie'),null)
  const framed=await serve(t,false,{...sample,data:config({...scene,frame})})
  const bytes=await sample.read(frame)
  const initial=await (await framed.get(entry.path)).text()
  assert.ok(!initial.includes(frame)&&!initial.includes(bytes.toString('base64')))
  const response=await framed.get(entry.path,activate)
  assert.match(response.headers.get('cache-control'),/no-store/)
  assert.deepEqual(await response.json(),{...text,keys,frame:bytes.toString('base64')})
  assert.deepEqual(progress(),[])
})

test('personal scenes require an assignment and return one selected response at a time',async t=>{
  const [entry]=sample.data.screens
  const layer={path:'M1 1L10 2L8 9Z',pivot:[4,4],frames:[[0,0,0,0,1,1],[210,1,2,20,1,0]]}
  const motion={box:[0,0,12,12],layers:[layer]}
  const effectMp3=Buffer.from('ID3\x04\0\0\0\0\0\0').toString('base64')
  const effect={action:'Stamp',area:[50,50,50,50],motion,effectMp3}
  const scene={src:sample.data.portraits[0].src,alt:'Print layout',action:'Print',area:[0,0,50,50],
    requiresFace:true,dialogues:[
      {action:'Read',area:[50,0,50,50],motion,lines:['This is a proof.','Check the type.']},
      {action:'Sign',area:[0,50,50,50],lines:['Ready for printing.']}
    ]}
  const config=changes=>({...sample.data,screens:[{...entry,scene:{...scene,...changes}}]})
  const exit={action:'Leave the studio',area:[0,0,10,20],shape:[[0,0],[100,50],[0,100]]}
  for(const invalid of [null,{...exit,area:[85,90,20,20]},{...exit,shape:[]},
    {...exit,shape:[[0,0],[100,101],[0,1]]}]){
    assert.throws(()=>validate(config({exit:invalid})),/Invalid screen/)
  }
  scene.exit={...exit,extra:'Private metadata'}
  for(const changes of [{requiresFace:false},{requiresFace:1},{dialogues:null},
    {dialogues:[{...scene.dialogues[0],lines:[]}]},{dialogues:[{...scene.dialogues[0],area:[90,0,20,20]}]}])
    assert.throws(()=>validate(config(changes)),/Invalid screen/)
  for(const invalid of [{box:[0,0,0,2]},{layers:[]},{layers:[{path:'bad'}]},
    {layers:[{...layer,frames:layer.frames.toReversed()}]},{layers:[{...layer,pivot:[0]}]}]){
    const target={...scene.dialogues[0],motion:{...motion,...invalid}}
    assert.throws(()=>validate(config({dialogues:[target]})),/Invalid screen/)
  }
  for(const invalid of ['',null,'not audio',effectMp3.repeat(10000)])
    assert.throws(()=>validate(config({dialogues:[{...effect,effectMp3:invalid}]})),/Invalid screen/)
  validate(config({dialogues:[effect]}))
  scene.dialogues.push({...effect,lines:['Fallback copy.']})
  const data=config({})
  validate(data)
  const {connect,get,restart,advance}=await serve(t,false,{...sample,data})
  const owner=await connect('',{},true)
  const headers={cookie:owner.cookie}
  const page=()=>get(entry.path,{headers,redirect:'manual'})
  assert.equal((await page()).headers.get('location'),'/')
  assert.equal((await get(entry.path+'?image',{headers})).status,403)
  await owner.post('resume')
  await owner.post('start')
  await owner.playFor(unlockMs)
  await owner.post('stop')
  assert.equal((await owner.claim('c'.repeat(32))).status,200)
  const portrait=await (await get(owner.base+'portrait/1',{headers})).arrayBuffer()
  await owner.close()
  await restart()
  const html=await (await page()).text()
  const {targets}=JSON.parse(html.match(/^const initial=(.+)$/m)[1])
  assert.deepEqual(targets.at(-1),{...exit,exit:true})
  assert.ok(!html.includes(scene.exit.extra))
  assert.ok(!html.includes(layer.path)&&!html.includes(effectMp3))
  for(const d of scene.dialogues)assert.ok(html.includes(d.action)&&!html.includes(d.lines[0]))
  const activate=id=>get(entry.path,{method:'POST',headers:{...headers,'X-Interact':id}})
  for(const id of ['0','04','1e0','5'])assert.equal((await activate(id)).status,404)
  for(const [i,d] of scene.dialogues.entries()){
    const response=await activate(String(i+2))
    assert.match(response.headers.get('cache-control'),/no-store/)
    const reply=await response.json()
    if(d.effectMp3){
      assert.deepEqual(reply,{effectMp3,motion})
      continue
    }
    assert.equal(reply.effectMp3,undefined)
    assert.deepEqual(reply.motion,d.motion)
    assert.deepEqual(reply.lines,d.lines)
    assert.equal(reply.portrait,Buffer.from(portrait).toString('base64'))
    assert.equal(reply.replies,undefined)
  }
})

test('text screens expose only enabled completions and format only the selected reply',async t=>{
  const [entry]=sample.data.screens
  const scene={src:sample.data.portraits[0].src,action:'Mix',area:[0,0,50,50],alt:'Palette',requiresFace:true}
  const typing={prefix:'Press B: ',interval:70}
  const rule={on:['roll blue'],from:1,complete:true,text:'Press B: Cyan.',typing}
  const config=changes=>({...sample.data,screens:[{...entry,scene,program:{id:'printing',
    modes:[{from:0,prompt:'Ink?'},{from:1,prompt:'Code?',masked:true,failure:'Dry.'}],
    rules:[{on:['roll red'],complete:true,text:'Red.',step:1},{...rule,...changes},
      {on:['reserve'],next:1,from:1,text:''},{on:['stamp'],mode:1,text:'Done.'}]}}]})
  for(const changes of [{typing:null},{typing:{...typing,interval:0}},{typing:{...typing,interval:1001}},
    {typing:{...typing,prefix:'Missing'}},{complete:'yes'},{mode:1}])
    assert.throws(()=>validate(config(changes)),/Invalid screen/)
  const data=config({})
  validate(data)
  const {connect,get}=await serve(t,false,{...sample,data})
  const player=await connect('',{},true)
  await player.post('resume')
  await player.post('start')
  await player.playFor(unlockMs)
  await player.post('stop')
  assert.equal((await player.claim('f'.repeat(32))).status,200)
  await player.close()
  const read=async(line,mode=0)=>(await get(entry.path,{method:'POST',
    headers:{cookie:player.cookie,'X-Interact':line?'input':'1'},body:line&&JSON.stringify({line,mode})})).json()
  const initial=await read()
  assert.deepEqual(initial.suggestions,['roll red'])
  assert.ok(!JSON.stringify(initial).includes('Cyan.'))
  assert.equal((await read('roll blue')).typing,undefined)
  const available=['roll red','roll blue']
  assert.deepEqual((await read('roll red')).suggestions,available)
  assert.deepEqual((await read()).suggestions,available)
  assert.deepEqual((await read('ROLL  BLUE')).typing,typing)
  assert.equal((await read('reserve')).suggestions,undefined)
  assert.deepEqual((await read('stamp',1)).suggestions,available)
})

test('interactive text validates each selection and retains only earned progress',async t=>{
  const [entry]=sample.data.screens
  const scene={src:sample.data.portraits[0].src,action:'Mix',area:[0,0,50,50],alt:'Palette',requiresFace:true}
  const program={id:'pigment',modes:[{from:0,prompt:'Ink?'},{from:1,prompt:'Stamp?',masked:true,failure:'Dry.'}],
    rules:[{on:['violet'],text:'Wet.',step:1,next:1},{on:['press'],mode:1,text:'Done.',step:2,next:0},
      {on:['inspect'],from:2,text:'A violet seal.'},
      {on:['mix'],from:1,text:'Choose a shade.',invalidArguments:'Unknown shade.',step:2,next:1},
      {on:['mix red'],from:1,text:'Scarlet.'}],
    annotation:{from:1,until:2,text:'Fresh print'}}
  const config=p=>({...sample.data,screens:[{...entry,scene,program:p}]})
  for(const changes of [{modes:[]},{rules:[{on:['mix'],text:'',next:2}]},
    {rules:[{on:['mix'],text:'',invalidArguments:' '}]},
    {annotation:{...program.annotation,text:'-->'}},{annotation:{...program.annotation,from:0}}])
    assert.throws(()=>validate(config({...program,...changes})),/Invalid screen/)
  const data=config(program)
  validate(data)
  const {connect,get,restart,advance}=await serve(t,false,{...sample,data})
  const send=(cookie,line,mode=0)=>get(entry.path,{method:'POST',
    headers:{cookie,'X-Interact':'input'},body:JSON.stringify({mode,line})})
  const home=async cookie=>(await get('/',{headers:{cookie}})).text()
  const owner=await connect('',{},true),{cookie}=owner
  assert.equal((await send(cookie,'violet')).status,403)
  await owner.post('resume')
  await owner.post('start')
  await owner.playFor(unlockMs)
  await owner.post('stop')
  assert.equal((await owner.claim('e'.repeat(32))).status,200)
  await owner.close()
  const display=await (await get(entry.path,{method:'POST',headers:{cookie,'X-Interact':'1'}})).json()
  assert.equal(display.mode,0)
  assert.deepEqual(display.commands,Object.keys(entry.replies))
  assert.equal(display.replies,undefined)
  for(const value of ['violet','press','Fresh print','Stamp?'])assert.ok(!JSON.stringify(display).includes(value))
  assert.equal((await send(cookie,'press',1)).status,400)
  assert.equal((await send(cookie,'a'.repeat(513))).status,400)
  assert.equal((await send(cookie,null)).status,400)
  assert.equal((await (await send(cookie,'mix blue')).json()).text,'mix: '+entry.unknown)
  assert.ok(!(await home(cookie)).includes('Fresh print'))
  const print=await send(cookie,'  VIOLET ')
  assert.match(print.headers.get('cache-control'),/no-store/)
  assert.match(print.headers.get('set-cookie'),/HttpOnly; Secure/)
  assert.deepEqual(await print.json(),{text:'Wet.',mode:1,prompt:'Stamp?',masked:true})
  assert.equal((await (await send(cookie,'mix blue',1)).json()).text,'Dry.')
  assert.deepEqual(await (await send(cookie,'  MIX   Blue ')).json(),
    {text:'Unknown shade.',mode:0,prompt:'Ink?',masked:false})
  assert.equal((await (await send(cookie,'mix red')).json()).text,'Scarlet.')
  const failed=await (await send(cookie,'inspect',1)).json()
  assert.deepEqual(failed,{text:'Dry.',mode:0,prompt:'Ink?',masked:false})
  await restart()
  assert.ok((await home(cookie)).includes('<!--\nFresh print\n-->'))
  assert.ok(!(await home('__Host-variant=1')).includes('Fresh print'))
  assert.ok(!(await home((await connect()).cookie)).includes('Fresh print'))
  const guest=await connect('',{},true)
  const recovery=await get(guest.base+'device',{method:'POST',
    headers:{cookie:guest.cookie,'X-Play':guest.state.channel},body:'e'.repeat(32)})
  const restored=recovery.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ')
  assert.match(restored,/; __Host-variant=1$/)
  assert.ok((await home(restored)).includes('Fresh print'))
  const complete=await send(restored,'press',1)
  assert.match(complete.headers.get('set-cookie'),/Max-Age=0/)
  assert.equal((await complete.json()).text,'Done.')
  await send(cookie,'violet')
  assert.equal((await (await send(cookie,'inspect')).json()).text,'A violet seal.')
  assert.ok(!(await home(cookie)).includes('Fresh print'))
})

test('earned views check the owner on every request and defer the selected sequence',async t=>{
  const [entry]=sample.data.screens
  const [first,second]=sample.data.portraits
  const scene={src:first.src,action:'Paint',area:[10,10,40,40],alt:'Palette',requiresFace:true}
  const sound=Buffer.from('ID3 test sound').toString('base64')
  const view={path:'/gallery',title:'Gallery',step:2,scene:{...scene,action:'Exhibit'},
    idle:{period:4000,effectMp3:sound},sequence:{image:second.src,effectMp3:sound,closeMp3:sound,
      lines:[{text:'Fresh ink!',mirror:false},{text:'Very fine.',speaker:'Critic',mirror:true}],close:'Finish'}}
  const rules=[{on:['sketch'],text:'Study',step:1},{on:['paint'],from:1,step:2,text:'Show in /gallery'}]
  const config=views=>({...sample.data,screens:[{...entry,scene,program:{
    id:'studio',modes:[{from:0,prompt:'Canvas'}],rules,views}}]})
  for(const change of [{path:entry.path},{path:'/events'},{step:0},{step:3},{scene:{...scene,requiresFace:false}},
    {idle:{...view.idle,period:0}},{sequence:{...view.sequence,image:'../bad.webp'}},{sequence:{...view.sequence,lines:[]}}])
    assert.throws(()=>validate(config([{...view,...change}])),/Invalid screen/)
  assert.throws(()=>validate(config([view,view])),/Invalid screen/)
  const data=config([view])
  validate(data)
  const {connect,get,restart,advance}=await serve(t,false,{...sample,data})
  const visit=(cookie,suffix='',method='GET')=>get(view.path+suffix,
    {headers:{cookie,'X-Interact':'1'},method,redirect:'manual'})
  async function locked(cookie){
    for(const method of ['GET','HEAD']){
      const doc=await visit(cookie,'/',method)
      assert.equal(doc.status,302)
      assert.equal(doc.headers.get('location'),'/')
      assert.equal((await visit(cookie,'?image',method)).status,403)
    }
    assert.equal((await visit(cookie,'','POST')).status,403)
  }
  const join=async key=>{
    const player=await connect('',{},true)
    await player.post('resume')
    await player.post('start')
    await player.playFor(unlockMs)
    await player.post('stop')
    assert.equal((await player.claim(key.repeat(32))).status,200)
    await player.close()
    return player.cookie
  }
  await locked('')
  const cookie=await join('a')
  const send=async line=>(await get(entry.path,{method:'POST',
    headers:{cookie,'X-Interact':'input'},body:JSON.stringify({mode:0,line})})).json()
  assert.equal((await send('sketch')).link,undefined)
  await locked(cookie)
  assert.equal((await send('paint')).link,view.path)
  await restart()
  await locked(await join('b'))
  const doc=await visit(cookie)
  assert.equal(doc.status,200)
  assert.match(doc.headers.get('cache-control'),/no-store/)
  const html=await doc.text()
  assert.ok(html.includes('Exhibit')&&html.includes(sound)&&!html.includes('Fresh ink!'))
  assert.equal((await visit(cookie,'?image')).headers.get('content-type'),'image/webp')
  const active=await visit(cookie,'','POST')
  assert.match(active.headers.get('cache-control'),/no-store/)
  const result=await active.json()
  assert.deepEqual(result.lines,view.sequence.lines)
  assert.equal(result.art,(await sample.read(second.src)).toString('base64'))
  assert.ok(result.portrait&&!result.keys)
})

test('staged controls keep selections and earned content private to each visitor',async t=>{
  const [entry]=sample.data.screens
  const scene={src:sample.data.portraits[0].src,alt:'Canvas',action:'Mix',area:[0,0,50,50],requiresFace:true}
  const letter={subject:'Results',lines:['Framed.']}
  const program={id:'painting',modes:[{from:0,prompt:'Colour?'}],
    rules:[{on:['green'],step:1,text:'Ready.'}],mail:[{from:2,letter}]}
  const options=[{key:91,text:'Approve',lines:[{text:'Sent.'}],step:2}]
  scene.stages=[{slot:2,from:1,until:2,action:'Submit',area:[50,0,50,50],
    field:{title:'Entry',hint:'Contestant {id}',submit:'Inspect',limit:4},
    matches:[{from:1,personal:true,lines:[{text:'Your entry'}],options}]},
    {slot:2,from:2,action:'Inspect',area:[0,50,50,50],panel:{title:'Winner',body:'Selected'}}]
  const data={...sample.data,screens:[{...entry,scene,program}],inbox:[]}
  validate(data)
  const {connect,get,restart}=await serve(t,false,{...sample,data})
  const owner=await connect('',{},true),{cookie,base}=owner
  const press=(slot,line,mode=0)=>get(entry.path,{method:'POST',headers:{cookie,'X-Interact':slot},
    body:line===undefined?undefined:JSON.stringify({mode,line})})
  const read=()=>get(base+'inbox/1',{headers:{cookie}})
  await owner.post('resume')
  await owner.post('start')
  await owner.playFor(unlockMs)
  await owner.post('stop')
  assert.equal((await owner.claim('e'.repeat(32))).status,200)
  assert.equal((await press('2','1',91)).status,404)
  assert.equal((await press('input','green')).status,200)
  const field=await (await press('2')).json()
  assert.equal(field.field.hint,'Contestant 1')
  assert.ok(!JSON.stringify(field).includes('Approve'))
  assert.equal((await press('2','2')).status,400)
  assert.equal((await press('2','1',90)).status,400)
  const choices=await (await press('2','1')).json()
  assert.deepEqual(choices.options,[{key:91,text:'Approve'}])
  assert.equal((await read()).status,404)
  const result=await (await press('2','1',91)).json()
  assert.equal(result.lines[0].text,'Sent.')
  assert.equal(result.update.targets[1].action,'Inspect')
  assert.equal((await press('2','1',91)).status,400)
  assert.equal((await owner.post('sync')).events.mailbox.messageCount,1)
  assert.deepEqual(await (await read()).json(),letter)
  await owner.post('read/1')
  await owner.close()
  await restart()
  assert.equal((await connect('',{cookie})).state.messageOffset,1)
  assert.equal((await connect()).state.messageCount,0)
})

function proofStory(){
  const scene={src:sample.data.portraits[0].src,alt:'Press',action:'Inspect',area:[0,0,50,50],requiresFace:true}
  const program={id:'proof',modes:[{prompt:'Paper?'}],rules:[
    {on:['fold'],text:'Folded.',grants:['a']},
    {on:['stamp'],text:'Sealed.',requires:['a'],grants:['b']},
    {on:['post'],text:'Sent.',requires:['b'],grants:['c','d']}
  ],mail:[{id:'letter',requires:['b'],letter:{subject:'Receipt',lines:['Signed.']}}]}
  return {...sample.data,inbox:[],milestones:[{id:'a'},{id:'b'},{id:'c'},{id:'d',scope:'global'}],
    screens:[{...sample.data.screens[0],program,scene}]}
}

test('flags support alternatives, conjunctions and closing gates without implicit order',()=>{
  const data=proofStory()
  const gate={requires:{all:['a',{any:['b','c']}]},until:['d']}
  assert.equal(available(gate,new Set(['b'])),false)
  for(const other of ['b','c']){
    assert.equal(available(gate,new Set(['a',other])),true)
    assert.equal(available(gate,new Set(['a',other,'d'])),false)
  }
  validate(data)
  prepareStory(data)
  for(const requires of [['b'],['missing'],{any:[]},{all:['c']},{wrong:['a']}]){
    const changed=structuredClone(data)
    changed.screens[0].program.rules[0].requires=requires
    assert.throws(()=>prepareStory(changed),/milestone/)
  }
  const changed=structuredClone(data)
  changed.screens[0].program.rules[0].requires={any:['b','c']}
  changed.screens[0].program.rules.push({on:['gift'],text:'Wrapped.',grants:['c']})
  prepareStory(changed)
  checkContinuity(data,changed)
  changed.screens[0].program.mail[0].id='other'
  assert.throws(()=>checkContinuity(data,changed),/letter/)
  assert.throws(()=>checkContinuity(data,{...data,milestones:data.milestones.slice(1)}),/permanent/)
})

test('mail keeps the first delivery order across branches and later story additions',()=>{
  const data=proofStory()
  const mail=data.screens[0].program.mail
  mail.push({id:'extra',requires:{any:['a','d']},letter:{subject:'Second',lines:['Ready.']}})
  const arrive=(...ids)=>mailFor(data,()=>new Set(ids)).inbox.map(m=>m.subject)
  assert.deepEqual(arrive('d','b','a'),['Second','Receipt'])
  assert.deepEqual(arrive('b','a'),['Receipt','Second'])
  const next=structuredClone(data)
  const extra={id:'more',requires:['b'],letter:{subject:'Late',lines:['Later.']}}
  next.screens[0].program.mail.push(extra)
  assert.throws(()=>checkContinuity(data,next),/receipts/)
  extra.requires={all:['a','new']}
  next.milestones.push({id:'new'})
  checkContinuity(data,next)
})

test('inserting an earlier puzzle leaves earned outcomes and deliveries intact',async t=>{
  const data=proofStory()
  const {connect,get,restart,dir}=await serve(t,false,{...sample,data})
  const [{program,path}]=data.screens
  const enter=async device=>{
    const tab=await connect('',{},true)
    await tab.post('resume')
    await tab.post('start')
    await tab.playFor(unlockMs)
    await tab.post('stop')
    assert.equal((await tab.claim(device.repeat(32))).status,200)
    await tab.close()
    return tab.cookie
  }
  const act=async(cookie,line)=>(await (await get(path,{method:'POST',
    headers:{cookie,'X-Interact':'input'},body:JSON.stringify({mode:0,line})})).json()).text
  const original=await enter('a')
  await act(original,'fold')
  assert.equal(await act(original,'stamp'),'Sealed.')
  const before=await connect('',{cookie:original},true)
  await before.post('read/1')
  await before.close()
  data.milestones.push({id:'extra'})
  program.rules[1].requires=['extra']
  program.rules.push({on:['seal'],requires:['a'],until:['b'],grants:['extra'],text:'Done.'},
    {on:['display'],requires:['d'],text:'On display.'})
  await restart()
  const back=await connect('',{cookie:original})
  assert.equal(back.state.messageOffset,1)
  assert.notEqual(await act(original,'seal'),'Done.')
  assert.equal(await act(original,'post'),'Sent.')
  const fresh=await enter('b')
  assert.equal(await act(fresh,'display'),'On display.')
  assert.notEqual(await act(fresh,'post'),'Sent.')
  await act(fresh,'fold')
  assert.notEqual(await act(fresh,'stamp'),'Sealed.')
  assert.equal(await act(fresh,'seal'),'Done.')
  assert.equal(await act(fresh,'stamp'),'Sealed.')
  await act(fresh,'post')
  const db=new DatabaseSync(join(dir,'claims.sqlite'),{readOnly:true})
  try{
    const rows=db.prepare('SELECT id,flag,earned_at FROM achievements ORDER BY seq').all()
    assert.deepEqual(rows.map(r=>r.flag),['a','b','c','d','a','extra','b','c'])
    assert.ok(rows.every(r=>r.earned_at>0))
    assert.equal(rows.find(r=>r.flag==='d').id,1)
  }finally{db.close()}
})

test('story previews start with arbitrary achievements and never open a save file',async t=>{
  const data=proofStory()
  const {connect,get,restart,dir}=await serve(t,false,{...sample,data},pass,{previewFlags:['b']})
  const tab=await connect('',{},true)
  assert.equal(tab.state.id,1)
  assert.equal(tab.state.messageCount,1)
  const send=()=>get(data.screens[0].path,{method:'POST',headers:{'X-Interact':'input'},
    body:JSON.stringify({mode:0,line:'post'})})
  assert.equal((await (await send()).json()).text,'Sent.')
  await tab.post('read/1')
  await restart()
  assert.equal((await connect()).state.messageOffset,0)
  assert.ok(!existsSync(join(dir,'claims.sqlite')))
})

test('legacy imports preserve conversation position and use unknown achievement dates',async t=>{
  const data=proofStory()
  const screen=data.screens[0]
  delete data.milestones
  screen.program={id:'paper',modes:[{from:0,prompt:'Paper?'}],rules:[
    {on:['fold'],step:1,text:'Folded.'},{on:['stamp'],from:1,step:2,text:'Sealed.'}]}
  screen.scene.dialogues=[{action:'Check',area:[50,0,50,50],lines:['Proof.'],
    conversation:{id:'seal',speaker:'Press',outline:[[0,0],[4,0],[0,4]],exchanges:[{reply:'First'},{reply:'Second'}]}}]
  const migrated=migrateStory(data,(item,n)=>item+n)
  validate(migrated)
  const {connect,get,dir,restart}=await serve(t,false,{...sample,data:migrated})
  const tab=await connect('',{},true)
  await tab.post('resume')
  await tab.post('start')
  await tab.playFor(unlockMs)
  await tab.post('stop')
  assert.equal((await tab.claim('c'.repeat(32))).status,200)
  await tab.close()
  const db=new DatabaseSync(join(dir,'claims.sqlite'))
  try{
    db.exec("INSERT INTO interactions VALUES (1,'paper',2),(1,'seal',0)")
    await restart()
    await restart()
    const rows=db.prepare('SELECT flag,earned_at FROM achievements ORDER BY flag').all()
    assert.deepEqual(rows.map(r=>r.flag),['paper1','paper2','seal0'])
    assert.ok(rows.every(r=>r.earned_at===null))
    const result=await get(screen.path,{method:'POST',headers:{cookie:tab.cookie,'X-Interact':'2'}})
    assert.equal((await result.json()).response.reply,'Second')
    assert.ok(db.prepare("SELECT earned_at FROM achievements WHERE flag='seal1'").get().earned_at>0)
  }finally{db.close()}
})

test('conversation progress belongs to the player and only one exchange is served',async t=>{
  const [entry]=sample.data.screens
  const outline=[[1,1],[9,1],[1,8]]
  const exchanges=[{question:'Which ink?',reply:'Violet.'},{reply:'Proof approved.'}]
  const conversation={id:'proof',speaker:'Printer',outline,exchanges}
  const effectMp3=Buffer.from('ID3\x04\0\0\0\0\0\0').toString('base64')
  const motion={box:[0,0,12,12],layers:[{path:'M1 1L9 1L1 8Z',inPortrait:true,
    frames:[[0,0,0,0,1,1],[140,0,2,0,1,1]]}]}
  const action={area:[0,50,100,50],action:'Proof',lines:['Check ink.'],conversation}
  const scene={area:[0,0,100,50],action:'Print',src:sample.data.portraits[0].src,
    alt:'Plate',requiresFace:true,dialogues:[action]}
  const aside={...action,area:[50,0,50,50],action:'Ask',conversation:{...conversation,
    id:'margin',exchanges:[{reply:'Check spacing.'}]}}
  scene.dialogues.push(aside)
  const data={...sample.data,screens:[{...entry,scene}]}
  for(const changes of [{exchanges:[]},{exchanges:[{reply:''}]},{outline:[[0,1]]},{speaker:null},
    {effectMp3:'invalid'},{motion:{...motion,layers:[{...motion.layers[0],inPortrait:1}]}}]){
    action.conversation={...conversation,...changes}
    assert.throws(()=>validate(data),/Invalid screen/)
  }
  action.conversation=conversation
  Object.assign(conversation,{motion,effectMp3})
  scene.dialogues.push(action)
  assert.throws(()=>validate(data),/Duplicate conversation/)
  scene.dialogues.pop()
  validate(data)
  const {connect,get,restart,advance}=await serve(t,false,{...sample,data})
  async function join(device){
    const player=await connect('',{},true)
    await player.post('resume')
    await player.post('start')
    await player.playFor(unlockMs)
    await player.post('stop')
    assert.ok((await (await player.claim(device.repeat(32))).json()).id)
    await player.close()
    return player.cookie
  }
  const ask=async cookie=>(await get(entry.path,{method:'POST',headers:{cookie,'X-Interact':'2'}})).json()
  const first=await join('a')
  const html=await (await get(entry.path,{headers:{cookie:first}})).text()
  assert.ok(!html.includes(exchanges[0].question)&&!html.includes(exchanges[0].reply))
  assert.ok(!html.includes(effectMp3)&&!html.includes(motion.layers[0].path))
  const interrupt=async()=>get(entry.path,{method:'POST',headers:{cookie:first,'X-Interact':'3'}})
  for(let n=0;n<2;n++)assert.deepEqual(await (await interrupt()).json(),
    {lines:[],response:{speaker:'Printer',outline,reply:'Check spacing.'}})
  const initial=await ask(first)
  assert.deepEqual(initial.lines,['Which ink?'])
  assert.deepEqual(initial.response,{speaker:'Printer',outline,reply:'Violet.',motion,effectMp3})
  assert.ok(initial.portrait&&!JSON.stringify(initial).includes(exchanges[1].reply))
  await restart()
  const end={lines:[],response:{speaker:'Printer',outline,reply:'Proof approved.',motion,effectMp3}}
  assert.deepEqual(await ask(first),end)
  assert.deepEqual(await ask(first),end)
  assert.deepEqual((await ask(await join('b'))).lines,initial.lines)
})

test('a session cannot retrieve a pending item early or replay a receipt',async t=>{
  const {connect,advance,restart,get}=await serve(t)
  let tab=await connect('',{},true)
  const headers={cookie:tab.cookie}
  await tab.post('resume')
  await tab.post('start')
  await tab.playFor(period)
  await tab.post('stop')
  const pending=await connect('',headers)
  assert.equal(pending.state.transition.note,undefined)
  assert.equal(pending.state.transition.event,undefined)
  advance(delay)
  await tab.post('pause')
  const current=await connect('',headers)
  const {ticket,event,note}=current.state.transition
  assert.equal((await get(note.sprite,{headers})).status,200)
  assert.equal((await get(note.sprite)).status,404)
  await tab.post('resume')
  await tab.post('shown/'+ticket)
  await tab.post('shown/'+event.ticket)
  await tab.post('pause')
  await tab.close()
  await restart()
  tab=await connect('',headers)
  assert.equal(tab.state.transition.event,undefined)
  assert.equal((await get(note.sprite,{headers})).status,404)
})

test('registry cards paint cached and in-flight faces once and discard offscreen canvases',async t=>{
  const nodes=new Map(),painted=[]
  const element=()=>({
    dataset:{},children:[],classList:{toggle(){}},isConnected:true,
    append(child){this.children.push(child)},replaceChildren(){this.children=[]},
    setAttribute(){},getContext(){return {drawImage:image=>painted.push(image)}}
  })
  const querySelector=key=>{
    if(!nodes.has(key))nodes.set(key,element())
    return nodes.get(key)
  }
  let observe
  globalThis.document={querySelector,createElement:element}
  globalThis.IntersectionObserver=class {
    constructor(update,{rootMargin}){if(rootMargin)observe=update}
    observe(){}
    disconnect(){}
  }
  t.after(()=>{
    delete globalThis.document
    delete globalThis.IntersectionObserver
  })
  const {roster,registryPortraits}=await import('./public/allocation.mjs?grid')
  const ids=[8,3,7,9,4,5,6,1,2]
  roster('/sample/',0,{size:ids.length,ids},String,()=>{})
  const first={width:48,height:64},second={width:32,height:48}
  const cache=new Map([[8,{image:first}],[3,{}],[2,{image:second}]])
  assert.deepEqual([...registryPortraits(cache)],ids.slice(0,8))
  assert.deepEqual(painted,[first])
  cache.get(3).image=second
  registryPortraits(cache)
  registryPortraits(cache)
  assert.deepEqual(painted,[first,second])
  const cards=querySelector('.sheets').children.map(button=>button.children[0])
  observe([{target:cards[0],isIntersecting:false},{target:cards[8],isIntersecting:true}])
  assert.deepEqual([...registryPortraits(cache)],ids.slice(1))
  assert.equal(cards[0].width,1)
  assert.equal(cards[8].width,second.width)
  querySelector('#roster').onclose()
  assert.equal(registryPortraits(cache).size,0)
})

test('registry cards credit the finder and the profile shows the local discovery time',async t=>{
  const nodes=new Map()
  const element=()=>({
    dataset:{},children:[],classList:{toggle(){}},style:{setProperty(){}},
    cloneNode:element,querySelectorAll:()=>[],querySelector(key){
      return key==='.finder'?this.children.find(el=>el.className==='finder'):element()
    },
    append(...children){this.children.push(...children)},
    replaceWith(next){
      const {children}=querySelector('.sheets')
      children[children.indexOf(this)]=next
    },
    replaceChildren(){this.children=[]},setAttribute(){},after(){},showModal(){this.open=true}
  })
  const querySelector=key=>{
    if(!nodes.has(key))nodes.set(key,element())
    return nodes.get(key)
  }
  globalThis.document={querySelector,createElement:element}
  globalThis.Image=class {dataset={}}
  globalThis.IntersectionObserver=class {observe(){} disconnect(){}}
  t.after(()=>{
    delete globalThis.document
    delete globalThis.Image
    delete globalThis.IntersectionObserver
  })
  const {roster}=await import('./public/allocation.mjs?discoveries')
  const at=Date.UTC(2026,6,6,12)
  const show=(id,username)=>{
    const cards=collectionCards(sample.data,[{model:0,number:1,at:null},{model:1,number:2,at,id,username}])
    roster('/sample/',0,{size:0,ids:[]},String,()=>{},cards)
    return querySelector('.sheets').children[0]
  }
  assert.equal(show(null,null).querySelector('.finder').textContent,'Visitor')
  assert.equal(querySelector('.sheets').children[1].querySelector('.finder').textContent,'Standard issue')
  assert.equal(show(2,null).querySelector('.finder').textContent,'@fan002')
  const card=show(2,'Finch')
  assert.equal(card.querySelector('.finder').textContent,'@Finch')
  assert.equal(card.children.at(-1).dateTime,new Date(at).toISOString())
  assert.match(card.ariaLabel,/^#2 .*Discovered by @Finch/)
  card.onclick()
  assert.equal(querySelector('#profile').open,true)
  const local=new Intl.DateTimeFormat('en-GB',{dateStyle:'long',timeStyle:'long'}).format(at)
  assert.equal(querySelector('#file-bio').textContent,'Discovered by @Finch\n'+local)
})

test('the application waits for one device check, rejoins restored saves and ignores stale replies',async t=>{
  const nodes=new Map(),requests=[]
  const $=selector=>{
    if(!nodes.has(selector))nodes.set(selector,{})
    return nodes.get(selector)
  }
  globalThis.document={querySelector:$}
  globalThis.IntersectionObserver=class {}
  t.after(()=>{
    delete globalThis.document
    delete globalThis.IntersectionObserver
  })
  const {applicationState,progress}=await import('./public/allocation.mjs?application')
  const ticket=$('#application'),meter=$('.ticket progress'),status=$('.ticket span')
  const device='a'.repeat(32)
  const turn=()=>new Promise(resolve=>setImmediate(resolve))
  const updates=[]
  const open=(channel,info={goal:10000,blown:0})=>applicationState('/',channel,info,restored=>updates.push([channel,restored]),async()=>device)
  t.mock.method(globalThis,'fetch',(path,options)=>new Promise(resolve=>{
    requests.push({path,options,reply:restored=>resolve({ok:true,json:async()=>({restored})})})
  }))
  open('owner',{letter:{}})
  open('preview',null)
  open('known',{goal:10000,blown:0,duplicate:true})
  await turn()
  assert.equal(requests.length,0)
  assert.equal(meter.hidden,true)
  assert.equal($('.ticket .stamp').hidden,false)
  open('match')
  open('match')
  progress(3000)
  await turn()
  assert.equal(ticket.hidden,true)
  assert.equal(requests.length,1)
  assert.equal(requests[0].path,'/device')
  assert.equal(requests[0].options.body,device)
  assert.equal(requests[0].options.headers['X-Play'],'match')
  requests[0].reply(true)
  await turn()
  assert.deepEqual(updates,[['match',true]])
  assert.equal(ticket.hidden,true)
  assert.equal(requests.length,1)
  open('stale')
  await turn()
  open('new')
  await turn()
  assert.equal(requests[1].options.signal.aborted,true)
  requests[1].reply(true)
  progress(3000)
  requests[2].reply(false)
  await turn()
  assert.equal(ticket.hidden,false)
  assert.equal($('.ticket .stamp').hidden,true)
  assert.equal(meter.hidden,false)
  assert.match(status.textContent,/^7s /)
  progress(10000)
  await turn()
  assert.equal(requests[3].path,'/claim')
  assert.equal(JSON.parse(requests[3].options.body).device,device)
  requests[3].reply(true)
  await turn()
  applicationState('/','offline',{goal:10000,blown:4000},()=>{},async()=>{throw Error()})
  await turn()
  assert.equal(ticket.hidden,false)
  assert.match(status.textContent,/^6s /)
  t.mock.timers.enable({apis:['setTimeout']})
  open('slow')
  await turn()
  t.mock.timers.tick(4999)
  assert.equal(ticket.hidden,true)
  t.mock.timers.tick(1)
  assert.equal(ticket.hidden,false)
  assert.equal(requests[4].options.signal.aborted,true)
  requests[4].reply(true)
  await turn()
  assert.equal(meter.hidden,false)
  assert.match(status.textContent,/Blow for 10s/)
  assert.deepEqual(updates,[['match',true],['new',true]])
})

test('mail stays closed on arrival and only a displayed unread letter reduces the badge',async t=>{
  const nodes=new Map(),frames=[],requests=[],reads=[]
  const element=()=>({
    children:[],open:false,focus(){},showModal(){this.open=true},close(){this.open=false;this.onclose()},
    append(...items){this.children.push(...items)},replaceChildren(){this.children=[]},
    setAttribute(){},querySelector:element,cloneNode:element
  })
  const $=selector=>{
    if(!nodes.has(selector))nodes.set(selector,element())
    return nodes.get(selector)
  }
  $('#mail-row').content={firstElementChild:element()}
  globalThis.document={querySelector:$,createElement:element}
  globalThis.IntersectionObserver=class {}
  globalThis.requestAnimationFrame=fn=>frames.push(fn)
  t.after(()=>{
    delete globalThis.document
    delete globalThis.IntersectionObserver
    delete globalThis.requestAnimationFrame
  })
  const play=game(sample.data,1,7)
  t.mock.method(globalThis,'fetch',async path=>{
    requests.push(path)
    const data=inboxContent(sample.data,play.messageOffset,path.slice(1))
    return {ok:data!==undefined,json:async()=>data}
  })
  const {mailbox}=await import('./public/allocation.mjs')
  const mail=mailbox(()=>{},async action=>{
    reads.push(action)
    return play.readMessage(Number(action.split('/')[1]))
  })
  const icon=$('#mail'),badge=$('#mail small'),box=$('#inbox')
  const click=async node=>{
    node.onclick()
    await new Promise(resolve=>setImmediate(resolve))
  }
  const paint=async()=>{while(frames.length)await frames.shift()()}
  mail.sync('/',play.mailbox())
  mail.sync('/',play.mailbox())
  assert.equal(box.open,false)
  assert.deepEqual(requests,[])
  assert.equal(badge.textContent,'2')
  await click(icon)
  assert.equal(box.open,true)
  assert.deepEqual(requests,['/inbox'])
  assert.equal($('#inbox .stamp').textContent,'2 unread')
  const first=$('.mail-body').children[0]
  await click(first)
  box.close()
  await paint()
  assert.deepEqual(reads,[])
  await click(icon)
  await click($('.mail-body').children[0])
  await paint()
  assert.equal(badge.textContent,'1')
  mail.advance(play.mailbox())
  await click($('#inbox .back'))
  await click($('.mail-body').children[1])
  await paint()
  assert.equal(badge.textContent,'1')
  await click($('#inbox .dismiss'))
  await paint()
  assert.deepEqual(reads,['read/1','read/2'])
  assert.equal(badge.hidden,true)
  assert.equal(icon.title,'Messages')
  box.close()
  mail.advance({messageCount:3,messageOffset:2})
  assert.equal(box.open,false)
  assert.equal(badge.hidden,false)
  assert.equal(badge.textContent,'1')
})

test('mail is delivered in order, per visitor, even before the first motor use',async t=>{
  const [first,second]=sample.data.inbox
  const catalogue={...sample,data:{...sample.data,inbox:[{...first,draft:'omit'},second]}}
  const {get,connect,progress,restart,advance}=await serve(t,false,catalogue)
  const a=await connect('',{},true),headers={cookie:a.cookie}
  const b=await connect('',headers,true)
  const inbox=async tab=>{
    const res=await get(tab.base+'inbox',{headers})
    assert.equal(res.headers.get('cache-control'),'private, no-store')
    return res.json()
  }
  const read=(n,channel)=>get(a.base+'read/'+n,{method:'POST',headers:{...headers,'X-Play':channel}})
  assert.equal(a.state.messageCount,2)
  assert.equal(a.state.messageOffset,0)
  assert.equal((await get(a.base+'inbox')).status,404)
  assert.deepEqual(await inbox(a),[first.subject])
  assert.deepEqual(await (await get(a.base+'inbox/1',{headers})).json(),first)
  assert.equal((await get(a.base+'inbox/2',{headers})).status,404)
  assert.equal((await read(1,'unknown')).status,403)
  assert.equal((await read(2,a.state.channel)).status,409)
  await Promise.all([a.post('read/1'),b.post('read/1')])
  assert.equal(progress()[0].messageOffset,1)
  assert.deepEqual(await inbox(b),[first.subject,second.subject])
  assert.deepEqual(await (await get(b.base+'inbox/1',{headers})).json(),first)
  assert.equal((await connect()).state.messageOffset,0)
  await a.close()
  await b.close()
  await restart()
  const back=await connect('',headers,true)
  assert.equal(back.state.messageOffset,1)
  await back.post('resume')
  await back.post('start')
  await back.playFor(unlockMs)
  assert.equal((await back.claim('c'.repeat(32))).status,200)
  assert.equal(progress()[0].messageOffset,1)
  await back.post('read/2')
  assert.deepEqual(await (await get(back.base+'inbox/2',{headers})).json(),second)
  await back.close()
  catalogue.data.inbox.push({subject:'Another test',lines:['Third']})
  await restart()
  const owner=await connect('',headers)
  assert.equal(owner.state.messageOffset,2)
  assert.equal(owner.state.messageCount,3)
  assert.equal(owner.state.id,1)
})

test('catalogues without mail and older progress start with an empty inbox',()=>{
  const data={...sample.data,inbox:undefined}
  const play=game(data,1,7,{activeMs:1})
  assert.equal(play.state().messageCount,0)
  assert.equal(play.readMessage(1),false)
  assert.equal(play.snapshot().messageOffset,0)
})

test('a lost stop only earns time inside the server window and cannot restart the motor',async t=>{
  const {connect,advance}=await serve(t)
  const tab=await connect('',{},true)
  await tab.post('resume')
  await tab.post('start')
  advance(20000)
  const result=await tab.post('sync')
  assert.equal(result.blown,6000)
  assert.equal(result.blowing,false)
  advance(2000)
  assert.equal((await tab.post('sync')).blown,6000)
  await tab.post('start')
  advance(100)
  await tab.post('pause')
  advance(15000)
  assert.equal((await tab.post('sync')).blown,6100)
  await tab.close()
})

test('private routes gate portraits, machine media, notes and previews',{timeout:5000},async t=>{
  const {get,connect,advance}=await serve(t,false,firstTransitionSample())
  for(const url of ['/events?preview=999','/events?model=wide','/catalogue.json','/sample/catalogue.json',
    '/.local/catalogue/catalogue.json','/art/dot-0.webp','/art/retina/dot-0.webp','/game.mjs']){
    assert.equal((await get(url)).status,404,url)
  }
  const {state,base,cookie}=await connect()
  assert.equal(state.id,0)
  assert.deepEqual(Object.keys(state).sort(),['allocation','bannerId','channel','id','message','messageCount','messageOffset','model','phrase','portraitBatch','registryNotice','roster','sid','total','ui','username','viewId'])
  assert.deepEqual(state.roster,{size:sample.data.portraits.length,ids:[]})
  assert.equal(state.message,'')
  assert.equal(state.registryNotice,sample.data.registryNotice)
  const payload=JSON.stringify(state)
  for(const value of [sample.data.assignment.lines[0],sample.data.phrases[1],sample.data.help.title,sample.data.notes[0].lines[1],
    sample.data.inbox[0].subject,sample.data.inbox[0].lines[0],sample.data.events[0].tracks[0].frames[0].caption,'art/','"note"','"name"','"seed"','"capacity"'])assert.ok(!payload.includes(value))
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
  const collected=async()=> (await (await get(base+'roster',{headers})).json()).collection
  const [card]=await collected()
  assert.equal(card.displayName,state.model.displayName)
  assert.equal(card.number,1)
  assert.ok(!JSON.stringify(card).includes('art/'))
  assert.equal((await get(base+'collection/1',{headers:{cookie:other.cookie}})).status,404)
  assert.equal((await get(base+'collection/2',{headers})).status,404)
  assert.equal((await get(base+'collection/1/rotor',{headers})).status,200)
  assert.equal((await get(state.model.src,{headers:{cookie:other.cookie}})).status,404)
  assert.equal((await get(base+'portrait/2',{headers})).status,404)
  const reconnect=await connect('',{cookie},true)
  assert.equal(reconnect.state.model.src,state.model.src)
  assert.deepEqual(await (await get(base+'help',{headers})).json(),sample.data.help)
  const motor=action=>get(base+action,{method:'POST',headers:{cookie,'X-Play':reconnect.state.channel}})
  assert.equal((await motor('invalid-action')).status,405)
  assert.equal((await motor('start')).status,409)
  assert.equal((await motor('resume')).status,204)
  advance(90000)
  assert.equal((await motor('start')).status,204)
  await reconnect.playFor(sample.data.rules.period)
  assert.equal((await reconnect.post('sync')).events.transition.note,undefined)
  advance(delay)
  await motor('pause')
  const {state:{transition}}=await connect('',headers)
  assert.equal(transition.note.lines[0],'Hello #pending')
  assert.equal((await get(transition.event.image.detail,{headers})).status,200)
  assert.equal((await get(state.model.src,{headers})).status,200)
  await motor('resume')
  await motor('shown/'+transition.ticket)
  advance(travel)
  await motor('pause')
  await reconnect.close()
  assert.equal((await get(state.model.src,{headers})).status,404)
  assert.equal((await get(transition.note.sprite,{headers})).status,404)
  const cards=await collected()
  assert.deepEqual(cards.map(m=>m.number),[2,1])
  assert.deepEqual(cards[1],card)
  assert.equal((await get(base+'collection/1',{headers})).status,200)
  assert.equal((await get(base+'collection/2',{headers})).status,200)

})

test('a shared discovery follows its finder across claims, names and restarts',async t=>{
  const data=structuredClone(sample.data)
  data.rules.clock='active'
  const {connect,get,restart,advance}=await serve(t,true,{...sample,data})
  const tab=await connect('',{},true)
  const headers={cookie:tab.cookie}
  const roster=async player=>(await get(player.base+'roster',{headers:{cookie:player.cookie}})).json()
  await tab.post('resume')
  await tab.post('start')
  await tab.playFor(period)
  await tab.post('resume')
  advance(delay)
  const {state:{transition}}=await connect('',headers)
  assert.equal((await roster(tab)).collection.length,1)
  await tab.post('shown/'+transition.ticket)
  advance(travel)
  await tab.post('pause')
  const newcomer=await connect()
  assert.equal(newcomer.state.model.displayName,tab.state.model.displayName)
  const {collection}=await roster(newcomer)
  assert.deepEqual(collection.map(m=>m.number),[2,1])
  assert.deepEqual(collection[0].discovery,{at:1000+period+delay+travel,id:null,username:null})
  assert.equal(collection[1].discovery,null)
  for(const path of ['collection/2','collection/2/rotor','collection/3']){
    const response=await get(newcomer.base+path,{headers:{cookie:newcomer.cookie}})
    assert.equal(response.status,path==='collection/3'?404:200)
  }
  const preview=await connect('?preview=1')
  const isolated=await (await get(preview.base+'roster')).json()
  assert.equal(isolated.collection.length,1)
  assert.equal(isolated.collection[0].discovery,undefined)
  assert.equal((await tab.claim('d'.repeat(32))).status,200)
  assert.equal((await roster(newcomer)).collection[0].discovery.id,1)
  assert.equal((await get(tab.base+'username',{method:'POST',
    headers:{...headers,'X-Play':tab.state.channel},body:'Finch'})).status,204)
  const before=await roster(newcomer)
  assert.deepEqual(before.collection[0].discovery,{at:collection[0].discovery.at,id:1,username:'Finch'})
  await tab.close()
  data.portraits.push({...data.portraits[0],index:99,key:'extra-seat'})
  await restart()
  const back=await connect('',headers)
  const after=await roster(back)
  assert.equal(after.size,before.size+1)
  assert.deepEqual(after.collection,before.collection)
})

test('upgrading a personal save starts a fresh register without changing the player',async t=>{
  const {connect,get,restart,dir,progress}=await serve(t)
  const tab=await connect('',{},true)
  await tab.post('resume')
  await tab.post('start')
  await tab.playFor(1000)
  await tab.post('stop')
  await tab.close()
  const [saved]=progress()
  delete saved.fans.first
  saved.collection=[1,0,2]
  const db=new DatabaseSync(join(dir,'claims.sqlite'))
  try{
    db.exec('DROP TABLE discoveries')
    db.prepare('UPDATE applicants SET seed=42,state=?').run(JSON.stringify(saved))
  }finally{db.close()}
  await restart()
  const headers={cookie:tab.cookie}
  const back=await connect('',headers)
  const original=fanSequence(sample.data.models,42).next().value
  assert.notEqual(original,sample.data.models[0])
  assert.equal(back.state.model.displayName,original.displayName)
  assert.equal(back.state.allocation.blown,1000)
  const {collection}=await (await get(back.base+'roster',{headers})).json()
  assert.deepEqual(collection.map(m=>m.displayName),[sample.data.models[0].displayName])
})

test('tabs share one active clock and motor, pause offscreen and resume from disk',async t=>{
  const {connect,advance,progress,restart}=await serve(t,false,firstTransitionSample())
  const a=await connect('',{},true)
  const headers={cookie:a.cookie}
  const b=await connect('',headers,true)
  assert.notEqual(a.state.channel,b.state.channel)
  await a.post('resume')
  await a.post('shown/'+a.state.bannerId)
  await b.post('resume')
  await a.post('start')
  const hit='peel/'+a.state.bannerId
  assert.equal(await b.post(hit),undefined)
  await b.post('start')
  const interval=4000
  advance(interval)
  const next=await a.post(hit)
  assert.notEqual(next.phrase,a.state.phrase)
  assert.equal(await b.post(hit),undefined)
  await a.post('pause')
  await b.post('pause')
  advance(90000)
  const [saved]=progress()
  assert.equal(saved.activeMs,interval)
  assert.equal(saved.elapsed,interval)
  assert.equal(saved.intro,false)
  await a.close()
  await b.close()
  await restart()
  const back=await connect('',headers,true)
  assert.notEqual(back.state.sid,a.state.sid)
  assert.equal(back.state.phrase,next.phrase)
  await back.post('resume')
  await back.post('start')
  await back.playFor(period-interval)
  await back.post('pause')
  assert.equal(progress()[0].cycles,1)
  await back.close()
  await restart()
  const busy=await connect('',headers,true)
  assert.equal(busy.state.transition.wait,undefined)
  await busy.post('resume')
  advance(delay)
  await busy.post('shown/'+busy.state.transition.ticket)
  const current=await connect('',headers)
  await busy.post('shown/'+current.state.transition.event.ticket)
  advance(1000)
  await busy.post('pause')
  await busy.close()
  await restart()
  const resumed=await connect('',headers,true)
  assert.equal(resumed.state.transition.wait,travel-1000)
  assert.equal(resumed.state.transition.event,undefined)
  assert.equal(resumed.state.phrase,back.state.phrase)
  await resumed.post('resume')
  advance(resumed.state.transition.wait)
  await resumed.post('pause')
  assert.equal(progress()[0].fans.offset,1)
  await resumed.close()
  const other=await connect()
  assert.equal(other.state.phrase,a.state.phrase)
  assert.equal(other.state.transition,undefined)
})

test('debug pages use only read-only preview routes and never open the register',async t=>{
  const {get,dir,restart,advance}=await serve(t,false,sample,undefined,{debug:true})
  const headers={cookie:'fan='+'a'.repeat(64)}
  const read=action=>get('/events/debug/'+action,{headers})
  const root=await get('/',{redirect:'manual'})
  assert.equal(root.headers.get('location'),'/?debug=1')
  assert.equal((await get('/events',{headers})).status,404)
  const response=await read('start')
  assert.equal(response.headers.get('set-cookie'),null)
  const initial=await response.json()
  assert.equal(initial.size,sample.data.portraits.length)
  assert.equal(initial.number,1)
  assert.deepEqual(Object.keys(initial).sort(),['model','number','portraitBatch','size','ui'])
  assert.equal(initial.portraitBatch,4)
  const packet=await read('portraits/2,1')
  assert.equal(packet.headers.get('content-type'),'application/octet-stream')
  assert.equal(packet.headers.get('set-cookie'),null)
  const frames=portraitFrames(await packet.arrayBuffer(),2)
  for(const [index,id] of [2,1].entries()){
    const single=await read('portrait/'+id)
    assert.equal(frames[index].flip,single.headers.has('X-Flip'))
    assert.equal(frames[index].decoration,null)
    assert.deepEqual(await frames[index].blob.arrayBuffer(),await single.arrayBuffer())
  }
  for(const path of ['1','1,1','1,0','1,2,3,4,5','1,'+(initial.size+1)])
    assert.equal((await read('portraits/'+path)).status,404)
  for(let id=1;id<=initial.size;id++){
    for(const suffix of ['','/detail','/profile'])
      assert.equal((await read('portrait/'+id+suffix)).status,200)
  }
  assert.equal((await read('portrait/'+(initial.size+1))).status,404)
  let current=initial
  for(const [index,model] of sample.data.models.entries()){
    assert.equal(current.number,index+1)
    assert.equal(current.model.displayName,model.displayName)
    for(const item of [current.model,current.model.rotor]){
      for(const field of ['src','detail']){
        const image=await get(item[field])
        assert.equal(image.headers.get('content-type'),'image/webp')
        assert.deepEqual(Buffer.from(await image.arrayBuffer()),await sample.read((item===current.model?model:model.rotor)[field]))
      }
    }
    current=await (await read('next/'+current.number)).json()
  }
  assert.deepEqual(current.model,initial.model)
  const cards=async count=>(await (await read('roster/'+count)).json()).collection
  assert.equal((await cards(1)).length,1)
  assert.equal((await cards('all')).length,sample.data.models.length)
  for(const path of ['claim','username','message','inbox','media/1','collection/0','next/0','roster/0','start?view=1'])
    assert.equal((await read(path)).status,404)
  assert.equal((await get('/events/debug/start',{method:'POST'})).status,405)
  await restart()
  assert.deepEqual(await (await read('start')).json(),initial)
  assert.equal(existsSync(join(dir,'claims.sqlite')),false)
  assert.equal((await read('portraits/1,2')).status,200)
  for(let i=3;i<120;i++)assert.equal((await read('start')).status,200)
  assert.equal((await read('start')).status,429)
  advance(50)
  assert.equal((await read('start')).status,200)
})

test('ordinary sessions and sample previews cannot turn on debug fans',async t=>{
  const {connect,get}=await serve(t,true)
  assert.equal((await get('/events?debug=1')).status,404)
  for(const query of ['','?preview=1']){
    const tab=await connect(query,{},true)
    assert.equal(tab.state.debug,undefined)
    const headers={'X-Play':tab.state.channel}
    if(tab.cookie)headers.cookie=tab.cookie
    for(const action of ['debug-fans','debug-models'])
      assert.equal((await get(tab.base+action,{method:'POST',headers})).status,405)
    await tab.close()
  }
})

test('a stale sample cookie before the root cookie does not break resume or reload',async t=>{
  const {connect,get}=await serve(t,true)
  const {state,cookie,base}=await connect('',{},true)
  const headers={cookie:'sampleFan='+'a'.repeat(64)+'; '+cookie,'X-Play':state.channel}
  assert.equal((await get(base+'resume',{method:'POST',headers})).status,204)
  assert.equal((await get(state.model.src,{headers})).status,200)
  const reload=await connect('?view='+state.viewId,headers)
  assert.equal(reload.state.sid,state.sid)
})

test('the private opening reuses warm thumbnails without publishing them in HTML',async t=>{
  const {connect,get}=await serve(t,true)
  const headers={'X-Opening-View':'5,6,4,0'}
  const {base,state}=await connect('?preview=16',headers)
  assert.deepEqual(state.opening.ids,[5,1,2,3,4,6,7,8])
  assert.deepEqual(state.opening.images,[])
  const packet=await get(base+'portraits/5,1,2,3')
  const frames=portraitFrames(await packet.arrayBuffer(),4)
  const warm=await connect('?preview=16',headers)
  const html=await (await get('/')).text()
  for(const [index,id] of [5,1,2,3].entries()){
    const image=warm.state.opening.images.find(i=>i.id===id)
    assert.equal(image.webp,Buffer.from(await frames[index].blob.arrayBuffer()).toString('base64'))
    assert.equal(image.flip,frames[index].flip)
    assert.deepEqual(image.decoration,frames[index].decoration)
    assert(!html.includes(image.webp))
  }
  assert.equal((await connect('?preview=16')).state.opening,undefined)
  assert.equal((await connect('',headers)).state.opening,undefined)
})

test('local opening batches match individual portraits and spend one credit per seat',async t=>{
  const {connect,get}=await serve(t,true)
  const {state,base}=await connect('?preview=100')
  assert.equal(state.portraitBatch,4)
  const group=()=>get(base+'portraits/100,2,1,3')
  const reply=await group()
  assert.match(reply.headers.get('cache-control'),/no-store/)
  const frames=portraitFrames(await reply.arrayBuffer(),4)
  for(const [index,id] of [100,2,1,3].entries()){
    const single=await get(base+'portrait/'+id)
    assert.equal(frames[index].flip,single.headers.has('x-flip'))
    assert.deepEqual(frames[index].decoration,JSON.parse(single.headers.get('x-decoration')))
    assert.deepEqual(await frames[index].blob.arrayBuffer(),await single.arrayBuffer())
  }
  assert.equal((await get(base+'portraits/2,2')).status,404)
  assert.equal((await get(base+'portraits/101,1')).status,404)
  for(let i=0;i<27;i++)assert.equal((await group()).status,200)
  assert.equal((await group()).status,429)
  const normal=await connect()
  assert.equal((await get(normal.base+'portraits/1,2')).status,404)
})

test('sample previews do not issue a cookie or consume claims',async t=>{
  const {connect,get,advance,progress}=await serve(t,true)
  const preview=await connect('?preview=100&model=wide',{},true)
  await preview.post('resume')
  await preview.post('start')
  await preview.playFor(period)
  await preview.post('pause')
  await preview.close()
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
    if(request.method==='GET'&&file&&request.headers.get('if-none-match')===file.etag)
      return new Response(null,{status:304})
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
  const cached=await readR2(reader)
  assert.equal(await readR2(reader,undefined,cached),cached)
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
  const corrupt=async(key,...args)=>key.includes('/objects/')?{bytes:Buffer.from('bad')}:writer(key,...args)
  await assert.rejects(publish(changed,corrupt,version),/verification failed/)
  assert.equal(writes,original)
  await publish(changed,writer,version)
  assert.equal(writes,original+1)
  assert.equal((await readR2(reader,undefined,cached)).data.phrases[0],'Edited')
})

test('hard refreshes restore a claimed face without spending new visitor joins',async t=>{
  const {connect,get,advance}=await serve(t)
  const owner=await connect('',{},true)
  await owner.post('resume')
  await owner.post('start')
  await owner.playFor(unlockMs)
  await owner.post('stop')
  assert.equal((await owner.claim('a'.repeat(32))).status,200)
  await owner.close()
  // A new document has just the cookie.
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

test('a reload replaces only its own channel while other tabs stay active',async t=>{
  const {connect,get}=await serve(t)
  const first=await connect('',{},true),headers={cookie:first.cookie}
  const path='?view='+first.state.viewId
  const sibling=await connect('',headers,true)
  const stranger=await connect(path,{},true)
  assert.notEqual(stranger.state.sid,first.state.sid)
  await first.post('resume')
  let last=first
  for(let i=0;i<16;i++){
    const next=await connect(path,headers,true)
    assert.equal(next.state.sid,first.state.sid)
    assert.equal(next.state.viewId,first.state.viewId)
    assert.notEqual(next.state.channel,last.state.channel)
    assert.equal((await get(last.base+'close',{method:'POST',headers:{...headers,'X-Play':last.state.channel}})).status,403)
    last=next
  }
  assert.equal((await get(first.base+'resume',{method:'POST',headers:{...headers,'X-Play':first.state.channel}})).status,403)
  for(const tab of [last,sibling,stranger]){
    await tab.post('resume')
    await tab.close()
  }
  assert.equal((await get('/events'+path+'&preview=2',{headers})).status,404)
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

test('only the owner can edit a message and nearby viewers see changes on demand',{timeout:5000},async t=>{
  const {connect,get,restart,advance}=await serve(t,true)
  const owner=await connect('',{},true)
  const other=await connect('',{},true)
  const preview=await connect('?preview=3',{},true)
  const post=async(peer,action,body,credentials=peer)=>{
    const headers={'X-Play':credentials.state.channel}
    if(credentials.cookie)headers.cookie=credentials.cookie
    return (await get(peer.base+action,{method:'POST',headers,body})).status
  }
  assert.equal(await post(owner,'message','no',other),404)
  assert.equal(await post(owner,'message','no',{...other,cookie:owner.cookie}),403)
  assert.equal(await post(preview,'message','no'),403)
  assert.equal(await post(preview,'username','test'),403)
  assert.equal(await post(owner,'username','test'),403)
  assert.equal(await post(preview,'nearby','1'),403)
  assert.equal(await post(owner,'message','no'),403)
  await owner.post('resume')
  await owner.post('start')
  await owner.playFor(unlockMs)
  await owner.post('stop')
  assert.equal((await owner.claim('a'.repeat(32))).status,200)
  assert.deepEqual((await other.post('sync')).events.roster,{size:sample.data.portraits.length,ids:[1]})
  assert.equal(await post(owner,'message','x'.repeat(321)),413)
  assert.equal(await post(owner,'message','😎'.repeat(41)),400)
  assert.equal(await post(owner,'message','a\nb'),400)
  assert.equal(await post(owner,'username','test',{...other,cookie:owner.cookie}),403)
  assert.equal(await post(owner,'username','fan002'),400)
  assert.equal(await post(owner,'username','bad name'),400)
  assert.equal(await post(owner,'username','Breeze'),204)
  assert.equal(await post(owner,'username','again'),429)
  assert.equal(await post(owner,'message','  Hi 🌬  '),204)
  assert.equal(await post(owner,'message','spam'),429)
  assert.equal(await post(other,'nearby',Array(145).fill(1).join(',')),400)
  assert.equal(await post(other,'nearby','2'),204)
  assert.deepEqual((await other.post('sync')).nearby,[])
  advance(1000)
  const combined=(action,body='',count='1')=>get(other.base+action,{method:'POST',body,
    headers:{cookie:other.cookie,'X-Play':other.state.channel,'X-Population':count}})
  assert.equal((await combined('nearby','1','-1')).status,400)
  assert.equal((await combined('nearby','2147483648')).status,400)
  const viewport=await (await combined('nearby','1,2')).json()
  assert.deepEqual(viewport.nearby,[{id:1,text:'Hi 🌬',username:'Breeze'}])
  assert.equal(viewport.events.roster,undefined)
  assert.equal((await combined('nearby','1')).status,429)
  await other.post('resume')
  await other.post('start')
  assert.equal((await combined('stop','invalid')).status,400)
  const stopped=await (await combined('stop')).json()
  assert.equal(stopped.blowing,false)
  assert.ok(stopped.events.sync)
  assert.equal((await other.post('sync')).events.sync,undefined)
  advance(1000)
  assert.equal(await post(other,'nearby','1,2'),204)
  assert.deepEqual((await other.post('sync')).nearby,[{id:1,text:'Hi 🌬',username:'Breeze'}])
  const text='😎'.repeat(40)
  assert.equal(await post(owner,'message',text),204)
  assert.deepEqual((await other.post('sync')).nearby[0],{id:1,text,username:'Breeze'})
  assert.equal(await post(owner,'username','North'),204)
  assert.deepEqual((await other.post('sync')).nearby[0],{id:1,text,username:'North'})
  for(const client of [owner,other,preview])await client.close()
  await restart()
  const back=await connect('',{cookie:owner.cookie},true)
  assert.equal(back.state.message,text)
  assert.equal(back.state.username,'North')
  assert.equal((await connect('',{cookie:other.cookie})).state.message,'')
  assert.equal(await post(back,'message',''),204)
  const silent=await connect('',{cookie:owner.cookie})
  assert.equal(silent.state.message,'')
  assert.equal(silent.state.username,'North')
  assert.equal(await post(back,'username',''),204)
  assert.equal((await connect('',{cookie:owner.cookie})).state.username,'')
  await back.close()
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

test('the configured cumulative input qualifies, including after a restart',async t=>{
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
  assert.equal(tab.state.allocation.goal,unlockMs)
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
  await tab.close()
  await sibling.close()
  await restart()
  const back=await connect('',headers,true)
  assert.equal(back.state.allocation.blown,4500)
  await back.post('resume')
  await back.post('start')
  advance(unlockMs-4501)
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
  await back.close()
  await restart()
  const owner=await connect('',headers,true)
  assert.equal(owner.state.id,1)
  assert.deepEqual(owner.state.allocation.letter,sample.data.assignment)
  await owner.post('acknowledge')
  await owner.close()
  assert.equal((await connect('',headers)).state.allocation,undefined)
})

test('a matching device resumes the original save after restart and shares later edits',async t=>{
  const {connect,get,restart}=await serve(t,true)
  const device='a'.repeat(32)
  const check=(tab,body,channel=tab.state.channel)=>get(tab.base+'device',{
    method:'POST',headers:{cookie:tab.cookie??'','X-Play':channel},body
  })
  const owner=await connect('',{},true)
  assert.equal((await check(owner,device,'bad-channel')).status,403)
  assert.equal((await check(owner,'z'.repeat(32))).status,400)
  assert.deepEqual(await (await check(owner,device)).json(),{duplicate:false})
  assert.equal((await check(owner,device)).status,429)
  assert.equal((await owner.claim(device)).status,409)
  await owner.post('resume')
  await owner.post('start')
  await owner.playFor(unlockMs)
  await owner.post('stop')
  assert.deepEqual(await (await owner.claim(device)).json(),{id:1})
  assert.equal((await check(owner,device)).status,403)
  await owner.post('read/1')
  const edit=(tab,action,body)=>get(tab.base+action,{method:'POST',headers:{cookie:tab.cookie,'X-Play':tab.state.channel},body})
  assert.equal((await edit(owner,'username','Teapot')).status,204)
  await restart()
  const guest=await connect('',{},true)
  const response=await check(guest,device)
  assert.match(response.headers.get('cache-control'),/no-store/)
  assert.deepEqual(await response.json(),{restored:true})
  const cookie=response.headers.get('set-cookie').split(';')[0]
  assert.notEqual(cookie,owner.cookie)
  assert.match(response.headers.get('set-cookie'),/HttpOnly/)
  const state=await guest.post('sync')
  assert.equal(state.id,0)
  assert.equal(state.blown,0)
  assert.equal(state.total,1)
  const returned=await connect('',{cookie},true)
  assert.equal(returned.state.id,1)
  assert.equal(returned.state.username,'Teapot')
  assert.equal(returned.state.messageOffset,1)
  assert.equal(returned.state.total,1)
  assert.equal((await edit(returned,'message','Back again')).status,204)
  const original=await connect('',{cookie:owner.cookie})
  assert.equal(original.cookie,owner.cookie)
  assert.equal(original.state.sid,returned.state.sid)
  assert.equal(original.state.message,'Back again')
  assert.equal((await connect('',{cookie})).cookie,cookie)
  const tampered=cookie.slice(0,-1)+(cookie.endsWith('0')?'1':'0')
  assert.equal((await connect('',{cookie:tampered})).state.id,0)
  assert.equal((await check(await connect('?preview=1',{},true),device)).status,403)
})

test('simultaneous duplicate claims restore one save and other devices on the same IP qualify',async t=>{
  const {connect,advance,get,restart}=await serve(t,true)
  const peers=await Promise.all([1,2,3].map(()=>connect('',{},true)))
  async function roster(tab){
    return (await get(tab.base+'roster',{headers:{cookie:tab.cookie}})).json()
  }
  const {collection,...initial}=await roster(peers[0])
  assert.deepEqual(initial,{size:sample.data.portraits.length,ids:[],usernames:{}})
  assert.equal(collection.length,1)
  for(const peer of peers){
    await peer.post('resume')
    await peer.post('start')
  }
  await peers[0].playFor(unlockMs,...peers.slice(1))
  for(const peer of peers)await peer.post('stop')
  const device='b'.repeat(32)
  const responses=await Promise.all(peers.slice(0,2).map(p=>p.claim(device)))
  const results=await Promise.all(responses.map(r=>r.json()))
  const winner=results.findIndex(r=>r.id===1)
  assert.notEqual(winner,-1)
  const loser=peers[1-winner],owner=peers[winner],other=peers[2]
  assert.deepEqual(results[1-winner],{restored:true})
  const cookie=responses[1-winner].headers.get('set-cookie').split(';')[0]
  assert.equal((await connect('',{cookie})).state.id,1)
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
  for(const peer of peers)await peer.close()
  await restart()
  const newcomer=await connect('',{},true)
  assert.equal(newcomer.state.id,0)
  assert.deepEqual(newcomer.state.roster,{size:sample.data.portraits.length,ids:[1,2]})
  assert.equal(newcomer.state.allocation.blown,0)
  assert.deepEqual((await roster(newcomer)).ids,[1,2])
  await newcomer.post('resume')
  await newcomer.post('start')
  await newcomer.playFor(unlockMs)
  await newcomer.post('stop')
  const match=await newcomer.claim(device)
  assert.deepEqual(await match.json(),{restored:true})
  const refreshed=await connect('',{cookie:match.headers.get('set-cookie').split(';')[0]})
  assert.equal(refreshed.state.id,1)
  assert.equal(refreshed.state.total,2)
  assert.deepEqual((await roster(newcomer)).ids,[1,2])
  assert.equal((await connect('',{cookie:owner.cookie})).state.id,1)
  await newcomer.close()
  const back=await connect('',{cookie:loser.cookie},true)
  assert.equal(back.state.id,0)
  assert.deepEqual(await (await back.claim(device)).json(),{restored:true})
  await back.close()
})

test('the register and preview expose only the scheduled pool',async t=>{
  const portraits=sample.data.portraits.map((p,i)=>({...p,group:i>=2}))
  const roster={bands:[{start:3,end:3,every:2},{start:7,every:4}],order:[portraits[3].key,portraits[2].key]}
  const {connect,get}=await serve(t,true,{...sample,data:{...sample.data,portraits,roster}})
  const visitor=await connect()
  const headers={cookie:visitor.cookie}
  const {collection,...people}=await (await get(visitor.base+'roster',{headers})).json()
  assert.equal(collection[0].displayName,visitor.state.model.displayName)
  assert.deepEqual(people,{size:3,ids:[],usernames:{}})
  assert.deepEqual(visitor.state.roster,{size:3,ids:[]})
  assert.equal((await get(visitor.base+'portrait/3',{headers})).status,404)
  const preview=await connect('?preview=4')
  const {collection:cards,...slots}=await (await get(preview.base+'roster')).json()
  assert.equal(cards[0].displayName,preview.state.model.displayName)
  assert.deepEqual(slots,{size:3,ids:[1,2,3]})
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
  await preview.close()
  const tab=await connect('',{},true)
  await tab.post('resume')
  await tab.post('start')
  await tab.playFor(unlockMs)
  assert.equal((await tab.claim(device)).status,503)
  const roster=await get(tab.base+'roster',{headers:{cookie:tab.cookie}})
  assert.deepEqual((await roster.json()).ids,[])
  await tab.close()
})

test('transitions and excess elapsed time cannot earn a face',()=>{
  const data=structuredClone(sample.data)
  data.rules.period=4000
  const play=game(data,0,42)
  assert.ok(play.advance(30000,true).transition)
  assert.equal(play.blownMs,4000)
  play.advance(60000,true)
  assert.equal(play.blownMs,4000)
  finishTransition(play)
  play.advance(3200,true)
  assert.equal(play.blownMs,7200)
})
