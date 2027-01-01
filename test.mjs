import {pixelRatio,portraitCache,detailPath,retainPortraits,nearbyPortraits,portraitRequests,portraitFrames,viewConnection} from './public/resolution.mjs'
import {sessionView,openingScript} from './opening.mjs'
import {runInNewContext} from 'node:vm'
import {fanLoop,fanSampleRate,fanPlayer,presenterPlayer,markerPlayer,toneMs,runningDegreesPerSecond,motorRate,airflowFor} from './public/fans.mjs'
import {DatabaseSync} from 'node:sqlite'
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openCrowd} from './crowd.mjs'
import {discoveryOrder,interleave,openingPortraits} from './roster.mjs'
import {arrange,appliance,overFan,magnify,initialSeats,viewGrid} from './public/layout.mjs'
import {defaultUsername,usernameText,chatter,messageText,bubblePosition,autosave} from './public/speech.mjs'
import {move,widgetFlutter,phrasePeel,pushFromPhrase,fanBounds,fanGap,pushFromFan,fanWind,windStrength,windRadius,windOffset,markerMotion,cutoutMotion,backdropMotion} from './public/motion.mjs'

import {world,seat,fanAt,edgeDrive,edgeArrow,edgePosition} from './public/world.mjs'
import {fanSequence} from './game.mjs'
import {localCatalogue,portraitFor} from './catalogue.mjs'
const {data:{portraits,models}}=await localCatalogue('sample')
const capacity=portraits.length
const portraitKey=id=>portraitFor(portraits,id).key

function register(crowd,device){
  const applicant=crowd.visit()
  const {cookie,seed}=applicant
  return {cookie,id:crowd.assign(cookie,seed,{},device??cookie)}
}

test('discovery order distributes grouped entries without reordering either group',()=>{
  const roster=Array.from({length:12},(_,index)=>({index,group:index>=9}))
  assert.deepEqual(interleave(roster).map(p=>p.index),[0,1,2,9,3,4,5,10,6,7,8,11])
})

test('scheduled discoveries hide the reserve, pin claims and expand past variants',t=>{
  const dir=mkdtempSync(join(tmpdir(),'fan-test-'))
  t.after(()=>rmSync(dir,{recursive:true}))
  const regular=Array.from({length:6},(_,index)=>({index,key:'face-'+index}))
  const presenters=['a','b','c','d'].map((key,i)=>({key,index:i+20,group:true}))
  const faces=regular.concat(presenters)
  const plan={bands:[{start:5,end:7,every:2},{start:10,every:3}],order:['c','a','d','b']}
  const expected=[...regular.slice(0,4),presenters[2],regular[4],presenters[0],...regular.slice(5)]
  assert.deepEqual(discoveryOrder(faces,plan),expected)
  const old=openCrowd(dir,faces)
  const founder=register(old)
  old.close()
  const launch=openCrowd(dir,faces,plan)
  assert.equal(launch.size,expected.length)
  assert.equal(launch.visit(founder.cookie).id,1)
  assert.deepEqual(launch.portrait(1),expected[0])
  for(const p of expected.slice(1))assert.deepEqual(launch.portrait(register(launch).id),p)
  const extra=register(launch)
  const decorated=launch.portrait(extra.id)
  assert(decorated.decoration)
  assert.equal(decorated.index,regular[0].index)
  launch.close()
  const next={index:6,key:'next'}
  const more=[...faces,next,{index:8,key:'another'},{index:9,key:'last'}]
  const expanded=openCrowd(dir,more,plan)
  assert.deepEqual(expanded.portrait(extra.id),decorated)
  for(const p of [next,presenters[3],...more.slice(-2),presenters[1]])assert.deepEqual(expanded.portrait(register(expanded).id),p)
  assert.equal(expanded.roster().length,more.length)
  assert(!expanded.roster().includes(extra.id))
  expanded.close()
})

test('invalid rankings or milestones cannot silently change the queue',()=>{
  const faces=[{key:'one'},{key:'two',group:true},{key:'three',group:true}]
  const plan={bands:[{start:2,end:4,every:2},{start:8,every:4}],order:['two','three']}
  for(const change of [{bands:[]},{bands:[{start:0,every:1}]},{bands:[{start:1,every:0}]},{bands:[plan.bands[0],plan.bands[0]]},{order:['two']},
    {order:['two','two']},{order:['one','three']},{order:['two','missing']}]){
    assert.throws(()=>discoveryOrder(faces,{...plan,...change}),/Invalid roster schedule/)
  }
})

test('reranking preserves revealed presenters and keeps the remaining milestones in place',()=>{
  const faces=Array.from({length:10},(_,i)=>({key:String(i),group:i>=7}))
  const plan={bands:[{start:4,end:6,every:2},{start:10,every:4}],order:['8','7','9']}
  const claimed=discoveryOrder(faces,plan).slice(0,5)
  const revised=discoveryOrder(faces,{...plan,order:['9','7','8']},claimed)
  assert.deepEqual(revised.slice(0,5),claimed)
  assert.deepEqual(revised.map(p=>p.key),['0','1','2','8','3','9','4','5','6','7'])
})

test('one permanent number per browser across networks, with no raw address or cookie on disk',t=>{
  const dir=mkdtempSync(join(tmpdir(),'fan-test-'))
  t.after(()=>rmSync(dir,{recursive:true}))
  const crowd=openCrowd(dir,portraits)
  const a=register(crowd,'one-device'),b=register(crowd,'another-device')
  assert.equal(register(crowd,'one-device').id,null)
  assert.equal(crowd.total,2)
  assert.equal(crowd.assign(a.cookie,0,{},'one-device'),1)
  assert.equal(a.id,1)
  assert.equal(b.id,2)
  assert.notEqual(a.cookie,b.cookie)
  const seed=crowd.fanSeed(1)
  assert.ok(Number.isInteger(seed)&&seed>=0&&seed<=0xffffffff)
  assert.equal(crowd.visit(a.cookie).id,1)
  crowd.close()
  const reopened=openCrowd(dir,portraits)
  assert.equal(reopened.visit(a.cookie).id,1)
  assert.equal(reopened.fanSeed(1),seed)
  assert.equal(reopened.visit(b.cookie).id,2)
  assert.equal(reopened.visit('#fan-1').id,0)
  assert.equal(register(reopened,'one-device').id,null)
  assert.equal(reopened.total,2)
  reopened.close()
  const saved=readFileSync(join(dir,'claims.sqlite'))
  for(const value of ['192.0.2.1','2001:db8::1','192.0.2.2',a.cookie,b.cookie,'one-device','another-device'])assert.ok(!saved.includes(value))
  assert.ok(saved.toString('latin1').match(/[a-f0-9]{64}/g)?.length>=4)
})

function head(x,y,d,id=1){
  return {x,y,d,homeX:x,homeY:y,id,vx:0,vy:0,angle:0,spin:0}
}
test('a fan gets one short, printable line, counted after Unicode normalization',()=>{
  assert.equal(messageText('  Hey   there!  '),'Hey there!')
  assert.equal(messageText('  '),'')
  assert.equal(messageText('e\u0301'.repeat(40)),'é'.repeat(40))
  assert.equal(messageText('🌬'.repeat(41)),null)
  for(const text of ['a\nb','a\u2028b','\u200b','a\u202eb','\0'])assert.equal(messageText(text),null)
})
test('custom handles stay unique even without a message and can be released',t=>{
  const dir=mkdtempSync(join(tmpdir(),'fan-test-'))
  const crowd=openCrowd(dir,[{index:0,key:'a'},{index:1,key:'b'}])
  t.after(()=>{crowd.close();rmSync(dir,{recursive:true})})
  const first=register(crowd),second=register(crowd)
  assert(crowd.setUsername(first.id,'Breeze'))
  assert(crowd.setUsername(second.id,'Gust'))
  assert.equal(crowd.setUsername(second.id,'breeze'),false)
  assert.equal(crowd.username(second.id),'Gust')
  assert.deepEqual(crowd.usernames([first.id]),{1:'Breeze'})
  assert.deepEqual(crowd.messages([first.id]).map(row=>({...row})),[{id:1,text:'',username:'Breeze'}])
  assert(crowd.setUsername(first.id,''))
  assert.deepEqual(crowd.messages([first.id]),[])
  assert(crowd.setUsername(second.id,'Breeze'))
})
test('fan handles retain every digit and numbered names belong to their original fan',()=>{
  assert.deepEqual([1,42,999,1000].map(defaultUsername),['fan001','fan042','fan999','fan1000'])
  assert.equal(usernameText(' @A_name9 ',1),'A_name9')
  assert.equal(usernameText('@fan00112231230',1),'fan00112231230')
  for(const name of ['fan1','fan01','fan000','FaN0010','fan0001'])assert.equal(usernameText(name,1),name)
  for(const name of ['fan010','fan100','fan112231230'])assert.equal(usernameText(name,1),null)
  assert.equal(usernameText('a'.repeat(16),1),'a'.repeat(16))
  for(const name of ['','   ','@fan001','FAN001'])assert.equal(usernameText(name,1),'')
  for(const name of ['@','@@test','two words','<b>','FaN002','fan1000','a'.repeat(17)])assert.equal(usernameText(name,1),null)
})
test('speech saves the latest draft after a pause and clearing it removes the message',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const writes=[],saved=[]
  const writer=autosave(async text=>{writes.push(text);return 204},(status,text)=>{
    if(text!==undefined)saved.push([status,text])
  })
  writer.edit('First')
  t.mock.timers.tick(500)
  writer.edit('Final')
  t.mock.timers.tick(800)
  assert.deepEqual(writes,[])
  t.mock.timers.tick(100)
  await Promise.resolve()
  assert.deepEqual(saved,[['Saved','Final']])
  writer.edit('')
  await writer.flush()
  t.mock.timers.tick(2000)
  assert.deepEqual(writes,['Final',''])
  assert.deepEqual(saved.at(-1),['Removed',''])
  assert.equal(writer.draft,null)
})
test('closing the bubble shows the edit immediately and rolls back a failed removal',async()=>{
  let saved='Old',finish
  const writer=autosave(()=>new Promise(resolve=>{finish=resolve}),(_,text)=>{
    if(text!==undefined)saved=text
  })
  const displayed=()=>writer.pendingText??saved
  writer.edit('New')
  const saving=writer.flush()
  assert.equal(displayed(),'New')
  assert.equal(saved,'Old')
  finish(204)
  await saving
  assert.equal(writer.pendingText,null)
  assert.equal(displayed(),'New')
  writer.edit('')
  const removing=writer.flush()
  assert.equal(displayed(),'')
  finish(403)
  await removing
  assert.equal(displayed(),'New')
  assert.equal(writer.draft,'')
})
test('speech serializes edits during slow writes and retries a throttled save',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const writes=[]
  let finish
  const writer=autosave(text=>{
    writes.push(text)
    if(writes.length===1)return new Promise(resolve=>{finish=resolve})
    return writes.length===2?429:204
  },()=>{})
  writer.edit('Old')
  const inflight=writer.flush()
  writer.edit('New')
  t.mock.timers.tick(1500)
  assert.deepEqual(writes,['Old'])
  finish(204)
  await inflight
  assert.equal(writer.draft,'New')
  assert.equal(writer.pendingText,'New')
  t.mock.timers.tick(1100)
  await Promise.resolve()
  assert.equal(writer.pendingText,'New')
  t.mock.timers.tick(1200)
  await Promise.resolve()
  assert.deepEqual(writes,['Old','New','New'])
  assert.equal(writer.draft,null)
})
test('invalid input and a change of player cancel pending speech',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const writes=[]
  const writer=autosave(async text=>{writes.push(text);return 204},()=>{})
  writer.edit('Unfinished')
  writer.edit(null)
  t.mock.timers.tick(2000)
  writer.edit('Previous player')
  writer.dispose()
  t.mock.timers.tick(2000)
  await writer.flush()
  assert.deepEqual(writes,[])
})
test('the trip back to the owner follows the short path across a crowd seam',()=>{
  const stage=world(1000,700,10000,{},[])
  const target=stage.center(3)
  const from={...target}
  stage.pan(from,stage.sx*99,stage.sy*-99)
  const {dx,dy}=stage.distance(target,from)
  assert.ok(Math.abs(dx+stage.sx)<.001)
  assert.ok(Math.abs(dy-stage.sy)<.001)
})
test('bubbles follow edge portraits, flip under the toolbar and stay on screen',()=>{
  for(const x of [3,160,319])for(const y of [65,520]){
    const {left,top,tail,below}=bubblePosition({x,y,d:110},320,568,220,70,50)
    assert.ok(left>=8&&left+220<=312&&top>=8&&top+70<=560)
    assert.equal(below,y===65)
    assert.ok(tail>=20&&tail<=200)
    if(x===160)assert.equal(left+tail,x)
  }
})
test('idle speech picks only visible speakers and yields immediately to interaction',()=>{
  const idle=chatter()
  const heads=[{id:1,x:40,y:20,room:1},{id:2,x:-1,y:20,room:1},
    {id:3,x:40,y:20,room:0},{id:4,x:60,y:40,room:1}]
  const messages=new Map([[2,'outside'],[3,'covered'],[4,'hello']])
  const at=(now,busy=false)=>idle(now,heads,messages,100,100,busy)
  assert.equal(at(0),0)
  assert.equal(at(12000),4)
  assert.equal(at(15400),0)
  assert.equal(at(28000),4)
  assert.equal(at(28001,true),0)
  assert.equal(at(28002),0)
  messages.delete(4)
  assert.equal(at(42000),0)
})
test('hover zoom fits the viewport without displacing the physical head',()=>{
  const a=head(1150,40,88)
  const original={...a}
  const full=magnify(a,1200,820,1)
  assert.ok(full.d>a.d)
  assert.ok(full.x+full.d/2<=1200&&full.y-full.d/2>=0)
  assert.deepEqual(magnify(a,1200,820,0),{x:a.x,y:a.y,d:a.d})
  assert.deepEqual(a,original)
})
test('hover zoom caps at 320px, scales down for mobile and never shrinks large heads',()=>{
  assert.equal(magnify(head(500,400,210),1200,820,1).d,320)
  assert.ok(magnify(head(200,300,120),390,844,1).d<=180)
  assert.equal(magnify(head(500,400,360),1920,1080,1).d,360)
})
test('the strip peels only in the stream, settles on a miss and releases once per gust',()=>{
  const peel=phrasePeel()
  const box={x:300,y:150,halfW:180,halfH:16,cos:1,sin:0}
  const up={x:125,y:400,dx:0,dy:-1,core:20,spread:.1,power:1}
  const miss={...up,x:20}
  assert.equal(peel(miss,box,1),undefined)
  assert.equal(peel({...up,dy:1},box,1),undefined)
  const lift=peel(up,box,.15)
  assert.ok(lift.progress>0&&lift.progress<1)
  assert.equal(lift.side,-1)
  assert.equal(peel(miss,box,.2).progress,0)
  assert.deepEqual(peel({...up,x:475},box,1),{progress:1,side:1})
  assert.equal(peel(up,box,5),undefined)
  assert.equal(peel(null,box,.05,true),undefined)
  assert.equal(peel(up,box,1,true),undefined)
  assert.equal(peel(up,box,1).progress,1)
})

test('a widening phrase pushes both ends out and the crowd returns when it shrinks',()=>{
  const box={x:300,y:150,halfW:180,halfH:16,cos:1,sin:0}
  const a=head(125,150,40),b=head(475,150,40,2)
  move([a,b],600,500,null,1/120,0,box)
  assert.ok(a.x<=98+1e-8&&a.vx<0&&b.x>=502-1e-8&&b.vx>0)
  box.halfW=70
  for(let i=0;i<600;i++)move([a,b],600,500,null,1/120,i/120,box)
  for(const p of [a,b])assert.ok(Math.hypot(p.x-p.homeX,p.y-p.homeY)<3)
})
test('a wrapped line clears heads below its tilted edge, including with reduced motion',()=>{
  const angle=-.15,cos=Math.cos(angle),sin=Math.sin(angle)
  const box={x:200,y:90,halfW:140,halfH:30,cos,sin}
  const a=head(200,111,30)
  pushFromPhrase(a,box,false)
  assert.ok((a.y-90)*cos-(a.x-200)*sin>=47-1e-8)
  assert.equal(a.vx,0)
  assert.equal(a.vy,0)
  const clear=head(330,125,30)
  pushFromPhrase(clear,box)
  assert.deepEqual(clear,head(330,125,30))
})
test('a head bounces diagonally off a phrase corner without sticking',()=>{
  const box={x:200,y:120,halfW:140,halfH:20,cos:1,sin:0}
  const a=head(350,150,40)
  a.vx=a.vy=-65
  pushFromPhrase(a,box)
  assert.ok(a.vx>0&&a.vy>0)
  assert.ok(Math.abs(Math.hypot(a.x-340,a.y-140)-22)<1e-7)
})

test('heads slide around the grille and clear the whole foot on both model heights',()=>{
  for(const tall of [false,true]){
    const box=fanBounds({x:300,y:200,d:180,model:{tall,axis:.5,grille:'106%'}})
    for(const [x,y] of [[300,200],[230,140],[375,162],[366,330],[256,200+box.bottom],[300,200+box.bottom]]){
      const a=head(x,y,56)
      pushFromFan(a,box,null,false)
      assert.ok(fanGap(a.x,a.y,box)>=a.d/2)
      assert.deepEqual([a.homeX,a.homeY,a.vx,a.vy],[x,y,0,0])
    }
    const a=head(400,200,56)
    a.vx=-100;a.vy=30
    pushFromFan(a,box)
    assert.equal(a.vx,0)
    assert.equal(a.vy,30)
    assert.ok(a.x>box.x+box.r+a.d/2)
  }
})
test('a head scrolling up the centre slides past the base instead of sticking there',()=>{
  const fan=fanBounds({x:400,y:280,d:200,model:{axis:.5}})
  const a=head(400,550,90)
  for(let i=0;i<200;i++){
    a.y-=2;a.homeY-=2
    move([a],800,600,null,1/120,i/120,null,fan)
    assert.ok(fanGap(a.x,a.y,fan)>=a.d/2)
  }
  assert.ok(a.y<fan.y)
})
test('scrolling and gusts keep a dense crowd clear of the fan and strip',()=>{
  const fan=fanBounds({x:400,y:280,d:200,model:{axis:.5}})
  const strip={x:400,y:120,halfW:190,halfH:16,cos:1,sin:0}
  const crowd=[head(400,195,90),head(410,280,90,2),head(333,415,90,3)]
  const wind={x:400,y:280,dx:-1,dy:0,power:1}
  for(let i=0;i<240;i++){
    for(const a of crowd){
      const delta=i<120?2:-2
      a.homeY+=delta;a.y+=delta
    }
    move(crowd,800,600,i>90&&i<120?wind:null,1/120,i/120,strip,fan)
    for(const a of crowd){
      assert.ok(fanGap(a.x,a.y,fan)>=a.d/2)
      assert.ok(a.y>=strip.y+strip.halfH+a.d/2||Math.abs(a.x-strip.x)>strip.halfW)
    }
  }
})

test('a moving head transfers momentum to its neighbour',()=>{
  const a=head(199,200,100),b=head(282,200,100,2)
  a.vx=250
  move([a,b],960,600,null,1/120,0)
  assert.ok(b.vx>200&&a.vx<40)
  assert.ok(b.x-a.x>82)
})

test('fan hover covers the grille, stem and base but skips empty corners and the tooltip',()=>{
  for(const tall of [false,true]){
    const fan={x:200,y:150,d:120,model:{tall,axis:.5}}
    const bottom=tall?270:250
    for(const point of [{x:200,y:150},{x:255,y:150},{x:200,y:216},{x:238,y:bottom-8}])
      assert.ok(overFan(fan,point))
    for(const point of [{x:250,y:100},{x:245,y:216},{x:200,y:bottom+8}])
      assert.ok(!overFan(fan,point))
  }
})

for(const [w,h,top] of [[1200,868,192],[579,853,206],[390,844,171],[820,390,93],[1440,720,160]]){
  const blocks=[
    {left:w*(w<h?.08:.25),right:w*(w<h?.92:.75),top:0,bottom:top},
    {left:12,right:120,top:12,bottom:62},
    {left:w-154,right:w-12,top:12,bottom:62}
  ]
  test('crowds fit and shrink at '+w+'x'+h,()=>{
    let first
    for(const n of [1,3,16,24,37,64,100,capacity,500,3000]){
      const fan=appliance(w,h,top)
      const spots=arrange(w,h,n,fan,blocks)
      assert.equal(spots.length,n)
      for(const {x,y,d} of spots){
        assert.ok(d>0&&Math.min(x,y,w-x,h-y)>=d*.49)
      }
      first??=spots[0].d
      if(n>=64)assert.ok(spots[0].d<first)
    }
  })
  test('a direct gust keeps a head offscreen until release at '+w+'x'+h,()=>{
    const fan=appliance(w,h,top)
    const {x,y}=fan
    const [spot]=arrange(w,h,1,fan,blocks)
    const a=head(spot.x,spot.y,spot.d)
    const angle=Math.atan2(a.y-y,a.x-x)
    const wind={x,y,dx:Math.cos(angle),dy:Math.sin(angle),power:1}
    let exited=false
    for(let i=0;i<900;i++){
      move([a],w,h,i<360?wind:null,1/120,i/120)
      const edge=Math.min(a.x,a.y,w-a.x,h-a.y)
      assert.ok(edge>=-Math.max(a.d*.78,.1*Math.min(w,h))-1e-6)
      if(i<360&&edge<-.51*a.d)exited=true
      if(exited&&i<360)assert.ok(edge<=-.5*a.d,`reappeared at step ${i} (${edge/a.d})`)
    }
    assert.ok(exited)
    assert.ok(Math.hypot(a.x-spot.x,a.y-spot.y)<.06*a.d)
  })
}

test('the return indicator follows the blown head at the right edge and clears on return',()=>{
  const a=head(740,300,45),wind=windFor('thin')
  for(let i=0;i<240;i++)move([a],1000,600,wind,1/120,i/120)
  assert.equal(edgeArrow(a,1000,600),'→')
  const {x,y}=edgePosition(a,1000,600,130,36,[])
  assert.equal(x,925)
  assert.equal(y,a.y)
  for(let i=0;i<720;i++)move([a],1000,600,null,1/120,2+i/120)
  assert.equal(edgeArrow(a,1000,600),'')
  for(const [x,y,arrow] of [[-1,300,'←'],[500,-1,'↑'],[500,601,'↓'],[1001,-1,'↗'],[1001,601,'↘']])
    assert.equal(edgeArrow({x,y},1000,600),arrow)
  const corner=edgePosition({x:410,y:-20},390,844,150,32,[{box:{left:210,right:380,bottom:72}}])
  assert.ok(corner.x>195&&corner.x+75<390&&corner.y-16>72)
})

test('redirecting a running fan lets the previous target return',()=>{
  const a=head(740,300,45)
  const wind=windFor('thin')
  for(let i=0;i<720;i++){
    move([a],1000,600,wind,1/120,i/120)
    if(i>120)assert.ok(a.x>1000+a.d*.5)
  }
  wind.dx=-1
  for(let i=0;i<600;i++)move([a],1000,600,wind,1/120,6+i/120)
  assert.ok(Math.hypot(a.x-a.homeX,a.y-a.homeY)<3)
})

test('a chain of collisions can knock an unblown neighbour out and back',()=>{
  const heads=[head(928,400,110),head(1023,400,110,2),head(1118,400,110,3)]
  heads[0].vx=1100
  let leftFrame=false
  for(let i=0;i<720;i++){
    move(heads,1200,820,null,1/120,i/120)
    if(heads[2].x>1255)leftFrame=true
  }
  assert.ok(leftFrame)
  for(const a of heads)assert.ok(Math.hypot(a.x-a.homeX,a.y-a.homeY)<6)
})


test('existing SQLite claims get a seed once and keep their portrait',t=>{
  const dir=mkdtempSync(join(tmpdir(),'fan-test-'))
  t.after(()=>rmSync(dir,{recursive:true}))
  const database=new DatabaseSync(join(dir,'claims.sqlite'))
  const salt='c'.repeat(64)
  const key=createHash('sha256').update(salt+'|192.0.2.9').digest('hex')
  database.exec(`CREATE TABLE registry(singleton INTEGER PRIMARY KEY,salt TEXT NOT NULL) STRICT;
    CREATE TABLE claims(id INTEGER PRIMARY KEY,fingerprint TEXT UNIQUE NOT NULL,portrait TEXT UNIQUE NOT NULL) STRICT;`)
  database.prepare('INSERT INTO registry VALUES (1,?)').run(salt)
  database.prepare('INSERT INTO claims VALUES (1,?,?)').run(key,portraitKey(1))
  database.close()
  const upgraded=openCrowd(dir,portraits)
  const seed=upgraded.fanSeed(1)
  assert.ok(Number.isInteger(seed))
  assert.equal(upgraded.visit('192.0.2.9').id,0)
  assert.deepEqual(upgraded.portrait(1),portraits[0])
  const first=register(upgraded)
  assert.equal(first.id,2)
  upgraded.close()
  const reopened=openCrowd(dir,portraits)
  assert.equal(reopened.fanSeed(1),seed)
  assert.equal(reopened.visit(first.cookie).id,2)
  assert.equal(reopened.total,2)
  reopened.close()
})

test('original visitor order migrates once and new portraits never displace it',t=>{
  const dir=mkdtempSync(join(tmpdir(),'fan-test-'))
  t.after(()=>rmSync(dir,{recursive:true}))
  const salt='b'.repeat(64)
  const fingerprint=ip=>createHash('sha256').update(salt+'|'+ip).digest('hex')
  const rows=[salt,fingerprint('192.0.2.1'),fingerprint('2001:db8::1')].join('\n')+'\n'
  writeFileSync(join(dir,'fans.txt'),rows)
  const first=openCrowd(dir,portraits)
  const seed=first.fanSeed(2)
  assert.ok(Number.isInteger(seed))
  assert.equal(first.visit('2001:0db8:0:0::1').id,0)
  assert.equal(first.visit('::ffff:c000:201').id,0)
  assert.deepEqual(first.roster(),[1,2])
  const third=register(first)
  assert.equal(third.id,3)
  first.close()
  const restored=openCrowd(dir,portraits)
  assert.equal(restored.fanSeed(2),seed)
  assert.equal(restored.visit(third.cookie).id,3)
  assert.equal(restored.total,3)
  restored.close()
  assert.equal(readFileSync(join(dir,'fans.txt'),'utf8'),rows)
})

test('founders keep their portraits and later visitors keep unique variants past the old limit',t=>{
  const dir=mkdtempSync(join(tmpdir(),'fan-test-'))
  t.after(()=>rmSync(dir,{recursive:true}))
  const crowd=openCrowd(dir,portraits)
  const keys=new Set(),sprites=new Set()
  for(let id=1;id<=capacity;id++){
    assert.equal(register(crowd).id,id)
    keys.add(portraitKey(id));sprites.add(portraitFor(portraits,id).src)
  }
  assert.equal(keys.size,capacity)
  assert.equal(sprites.size,capacity)
  const newcomer=register(crowd)
  assert.equal(newcomer.id,capacity+1)
  const decorated=crowd.portrait(newcomer.id)
  assert.ok(decorated.decoration)
  assert.notEqual(portraitKey(newcomer.id),portraitKey(2*capacity+1))
  assert.throws(()=>portraitKey(0))
  const seed=crowd.fanSeed(newcomer.id)
  crowd.close()
  // Extending the catalogue cannot strip an existing visitor's variant.
  const extra={...portraits[0],key:'later-edition',index:capacity+1000}
  const again=openCrowd(dir,[...portraits,extra])
  assert.equal(again.visit(newcomer.cookie).id,capacity+1)
  assert.deepEqual(again.portrait(newcomer.id),decorated)
  assert.equal(again.fanSeed(capacity+1),seed)
  assert.equal(again.total,capacity+1)
  assert.deepEqual(again.portrait(register(again).id),extra)
  assert.deepEqual(again.roster(),[1,2,3,4,6])
  again.close()
})

test('independent processes assign in sequence without inheriting legacy ownership',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'fan-test-'))
  t.after(()=>rmSync(dir,{recursive:true}))
  const salt='b'.repeat(64)
  const key=createHash('sha256').update(salt+'|192.0.2.1').digest('hex')
  writeFileSync(join(dir,'fans.txt'),[salt,key].join('\n'))
  const observe=openCrowd(dir,portraits)
  const child=`
    import {openCrowd} from '${new URL('./crowd.mjs',import.meta.url).href}'
    const crowd=openCrowd(process.argv[1],${JSON.stringify(portraits)})
    const ids=[]
    for(let i=1;i<=16;i++){
      const {cookie,seed}=crowd.visit()
      const id=crowd.assign(cookie,seed,{},cookie)
      ids.push({id,seed:crowd.fanSeed(id)})
    }
    crowd.close()
    console.log(JSON.stringify(ids))`
  const groups=await Promise.all([1,2].map(async ()=>{
    const result=await promisify(execFile)(process.execPath,['--input-type=module','-e',child,dir])
    return JSON.parse(result.stdout)
  }))
  const entries=groups.flat()
  assert.equal(new Set(entries.map(entry=>entry.id)).size,32)
  for(const {id,seed} of entries)assert.equal(seed,observe.fanSeed(id))
  assert.equal(observe.total,33)
  observe.close()
})

test('spiral seats are reversible across complete and partial rings',()=>{
  for(let id=1;id<=50000;id++){
    const {x,y}=seat(id)
    assert.equal(fanAt(x,y),id)
    const side=Math.ceil(Math.sqrt(id))
    const low=-Math.floor((side-1)/2)
    assert.ok(x>=low&&y>=low&&x<low+side&&y<low+side)
  }
})
test('a crowd that fits the viewport has no extra space to pan into',()=>{
  for(const [w,h] of [[1200,868],[390,844],[844,390]]){
    const fan=appliance(w,h,h*.22)
    for(const n of [0,1,2,16,24]){
      const stage=world(w,h,n,fan,[])
      const camera=stage.center(n)
      const before=stage.visible(camera)
      assert.equal(before.length,n)
      assert.equal(stage.sx,w)
      assert.equal(stage.sy,h)
      for(const [dx,dy] of [[0,100],[0,-250],[80,0],[-w,h*2]]){
        assert.equal(stage.pan(camera,dx,dy),false)
        assert.deepEqual(camera,{x:0,y:0})
        assert.deepEqual(stage.visible(camera),before)
      }
    }
    const larger=world(w,h,25,fan,[])
    const camera=larger.center(1)
    assert.equal(larger.pan(camera,0,100),true)
    assert.notDeepEqual(camera,larger.center(1))
  }
})
test('travel moves the crowd opposite the camera without moving neighbouring seats on growth',()=>{
  const fan=appliance(1200,868,180)
  const initial=world(1200,868,1000000,fan,[])
  const camera=initial.center(876543)
  const first=initial.visible(camera)
  const larger=world(1200,868,1000001,fan,[])
  assert.deepEqual(larger.visible(camera),first)
  larger.pan(camera,27,-32)
  const next=larger.visible(camera)
  const target=next.find(p=>p.id===876543)
  const before=first.find(p=>p.id===876543)
  assert.ok(Math.abs(target.x-before.x+27)<1e-8)
  assert.ok(Math.abs(target.y-before.y-32)<1e-8)
  assert.equal(target.d,before.d)
})
for(const [w,h] of [[1200,868],[390,844],[844,390]]){
  test('bounded neighbourhood, direct jumps and seamless wrap at '+w+'x'+h,()=>{
    const fan=appliance(w,h,h*.22)
    for(const n of [1,16,17,25,26,37,64,225,226,3000,1000000,1234567890]){
      const stage=world(w,h,n,fan,[])
      for(const id of [1,Math.ceil(n/2),n]){
        const camera=stage.center(id)
        const first=stage.visible(camera)
        const target=first.find(p=>p.id===id)
        assert.ok(target&&target.x>0&&target.x<w&&target.y>0&&target.y<h)
        const point=stage.position(camera,id)
        assert.ok(Math.hypot(target.x-point.x,target.y-point.y)<1e-6)
        const period=stage.small?1:Math.ceil(Math.sqrt(n))
        stage.pan(camera,stage.sx*period,-stage.sy*period)
        const again=stage.visible(camera).find(p=>p.id===id)
        assert.ok(Math.hypot(target.x-again.x,target.y-again.y)<1e-6)
        for(let i=0;i<30;i++){
          stage.pan(camera,w*.23,-h*.19)
          const local=stage.visible(camera)
          assert.ok(local.length>0&&local.length<90)
          assert.equal(new Set(local.map(p=>p.id)).size,local.length)
          assert.ok(local.every(p=>Number.isSafeInteger(p.id)&&p.id>0&&p.id<=n))
        }
      }
    }
  })
}
test('wind travel waits for a steady edge aim, accelerates, coasts and stops',()=>{
  const drive=edgeDrive()
  const step=(x,y=400,quiet=false)=>drive.step({x,y},1200,800,.05,quiet)
  for(let i=0;i<7;i++)assert.equal(step(1190).dx,0)
  assert.equal(step(600).dx,0)
  for(let i=0;i<7;i++)assert.equal(step(1190).dx,0)
  step(1190)
  const first=step(1190)
  assert.ok(first.dx>0&&first.dy===0)
  const faster=step(1200)
  assert.ok(faster.dx>first.dx)
  const coast=drive.step(null,1200,800,.05)
  assert.ok(coast.dx>0&&coast.dx<faster.dx)
  drive.reset()
  for(let i=0;i<9;i++)step(0,0,true)
  const diagonal=step(0,0,true)
  assert.ok(diagonal.dx<0&&diagonal.dy<0)
  assert.equal(drive.step(null,1200,800,.05,true).dx,0)
})

test('a character replays the same shuffled fans without consecutive repeats',()=>{
  const starts=new Set(),replacements=new Set()
  for(const seed of [0,1,2,3,42,0xffffffff]){
    const sequence=fanSequence(models,seed),reload=fanSequence(models,seed)
    let last
    for(let round=0;round<10;round++){
      const seen=new Set()
      for(let i=0;i<models.length;i++){
        const model=sequence.next().value
        assert.equal(model,reload.next().value)
        assert.notEqual(model,last)
        if(!round&&i===0)starts.add(model)
        if(!round&&i===1)replacements.add(model)
        seen.add(model)
        last=model
      }
      assert.deepEqual(seen,new Set(models))
    }
  }
  assert.ok(starts.size>1&&replacements.size>1)
})

test('a preview can request any first fan without duplicating it in the shuffle',()=>{
  for(const first of models){
    const sequence=fanSequence(models,3,first)
    const round=models.map(()=>sequence.next().value)
    assert.equal(round[0],first)
    assert.deepEqual(new Set(round),new Set(models))
  }
})

test('every model has a distinct transparent housing and aligned hub',()=>{
  const files=new Set()
  for(const model of models){
    const data=readFileSync(new URL('./sample/'+model.src,import.meta.url))
    assert.equal(data.toString('ascii',8,16),'WEBPVP8X',model.name)
    assert.ok(data[20]&16,model.name)
    const w=data.readUIntLE(24,3)+1,h=data.readUIntLE(27,3)+1
    assert.deepEqual([w,h],[model.width,model.width*4/3])
    assert.ok(Math.abs(parseFloat(model.top)*h/100-model.axis*w)<.01)
    assert.equal(model.hub.length,4)
    files.add(createHash('sha256').update(data).digest('hex'))
  }
  assert.equal(files.size,models.length)
})

test('each model has its own rotor with room to turn inside the grille',()=>{
  assert.equal(new Set(models.map(m=>m.rotor.src)).size,models.length)
  assert.ok(new Set(models.map(m=>m.blades)).size>1)
  for(const m of models){
    const diameter=parseFloat(m.grille)*.009
    assert.ok(m.span<diameter&&m.span>diameter*.8,m.name)
  }
})

test('every housing and rotor have a transparent double-resolution source',()=>{
  const seen=new Set()
  for(const model of models)for(const art of [model,model.rotor]){
    const dimensions=path=>{
      const data=readFileSync(new URL('./sample/'+path,import.meta.url))
      assert.equal(data.toString('ascii',8,16),'WEBPVP8X',path)
      assert.ok(data[20]&16,path)
      const key=createHash('sha256').update(data).digest('hex')
      assert.ok(!seen.has(key),path)
      seen.add(key)
      return [data.readUIntLE(24,3)+1,data.readUIntLE(27,3)+1]
    }
    const [w,h]=dimensions(art.src)
    assert.deepEqual(dimensions(art.detail),[w*2,h*2],art.detail)
    assert.equal(art.width,w)
  }
})

test('each sample portrait has a separate standard and enlarged image',()=>{
  const keys=new Set()
  for(const p of portraits){
    for(const key of [p.src,p.detail]){
      const bytes=readFileSync('sample/'+key)
      assert.equal(bytes.toString('ascii',8,12),'WEBP')
      keys.add(createHash('sha256').update(bytes).digest('hex'))
    }
  }
  assert.equal(keys.size,2*capacity)
})
test('stage and focus scales follow standard, Retina and mobile displays',()=>{
  assert.equal(pixelRatio(1,1440,900),1)
  assert.equal(pixelRatio(1.5,1600,1000),1.5)
  assert.equal(pixelRatio(2,1440,900),2)
  assert.equal(pixelRatio(3,390,844),3)
  assert.equal(pixelRatio(3,1920,1080),2)
  assert.equal(pixelRatio(3),3)
})
test('portrait requests follow the rendered frame and never queue past available slots',()=>{
  const drawn=new Set([1,2,3,4,5,6,7]),entries=new Map([[2,{}]])
  assert.deepEqual(portraitRequests(drawn,entries,[6,6,8],4),[6,1,3,4])
  assert.deepEqual(portraitRequests(drawn,entries,[2,3],0),[])
  // A fast pan replaced the outstanding demand. Skip unseen and pending seats.
  assert.deepEqual(portraitRequests(new Set([8,2]),entries,[7],2),[8])
})

test('preload nearby seats in the direction of travel after visible faces',()=>{
  const seats=[{id:1,x:-80,y:200},{id:2,x:1080,y:200},{id:3,x:500,y:300}]
  const entries=new Map([[3,{}]])
  for(const dx of [-50,50]){
    const nearby=nearbyPortraits(seats,1000,600,200,150,dx,0)
    assert.deepEqual(portraitRequests(new Set([4]),entries,[2],4,nearby),[4])
    assert.deepEqual(portraitRequests(new Set(),entries,[],1,nearby),[dx>0?2:1])
  }
})
test('a stationary crowd waits for visible demand and opening the registry reuses pending work',()=>{
  const entries=new Map([[11,{image:{}}],[12,{controller:{}}]])
  const nearby=nearbyPortraits([{id:13,x:10,y:10},{id:14,x:120,y:10}],100,100,20,20,0,0)
  assert.deepEqual(portraitRequests(new Set(),entries,[],4,nearby),[])
  assert.deepEqual(portraitRequests(new Set([13]),entries,[11],4,nearby),[13])
  entries.set(13,{controller:{}})
  const cards=new Set([11,12,13,14,15,16,17,18])
  assert.deepEqual(portraitRequests(cards,entries,[],4,nearby),[14,15,16,17])
  assert.deepEqual(portraitRequests(new Set(),entries,[],4,nearby),[])
})

test('prefetch covers the next row across a seam without loading a large register',()=>{
  for(const [w,h] of [[1200,800],[390,844]]){
    const map=world(w,h,1000000,{},[])
    const camera=map.center(1000000)
    const nearby=nearbyPortraits(map.visible(camera,2),w,h,map.sx,map.sy,0,1)
    assert.ok(nearby.size<100)
    map.pan(camera,0,map.sy*1.5)
    for(const {id,x,y,d} of map.visible(camera)){
      if(x+d/2>=0&&x-d/2<=w&&y+d/2>=0&&y-d/2<=h)assert.ok(nearby.has(id))
    }
  }
})

test('reuse recent portraits within a byte budget and dispose them on a session change',()=>{
  const closed=[],aborted=[]
  const face=id=>({image:{width:10,height:10,close:()=>closed.push(id)}})
  const entries=new Map([[1,face(1)],[2,face(2)],[3,face(3)],
    [4,{controller:{abort:()=>aborted.push(4)}}]])
  retainPortraits(entries,new Set([3]),800)
  assert.deepEqual(aborted,[4])
  assert.deepEqual(closed,[])
  retainPortraits(entries,new Set([1]),800)
  assert.deepEqual(portraitRequests(new Set([1]),entries,[],4),[])
  retainPortraits(entries,new Set(),800)
  assert.deepEqual(closed,[2])
  retainPortraits(entries,new Set([3]),0)
  assert.deepEqual(closed,[2,1])
  retainPortraits(entries,new Set(),0)
  assert.deepEqual(closed,[2,1,3])
  assert.equal(entries.size,0)
})

test('an old session enlargement cannot satisfy a new session request',async()=>{
  const base={width:10,height:10},zoom={width:100,height:100}
  const cache=portraitCache(async()=>zoom)
  cache.pick(1,base,40,1)
  cache.clear()
  await Promise.resolve()
  assert.equal(cache.pick(1,base,40,2),base)
})

test('small faces use the base image, larger requests share one decode and fall back on failure',async()=>{
  const requests=[],base={width:320,height:320},large={width:960,height:960}
  const cache=portraitCache(async path=>{
    requests.push(path)
    if(path===detailPath(4))throw Error('offline')
    return large
  })
  assert.equal(cache.pick(3,base,320,0),base)
  assert.equal(requests.length,0)
  assert.equal(cache.pick(3,base,640,1),base)
  assert.equal(cache.pick(3,base,640,2),base)
  await Promise.resolve()
  assert.equal(cache.pick(3,base,640,3),large)
  assert.equal(cache.pick(4,base,640,3),base)
  await Promise.resolve()
  assert.equal(cache.pick(4,base,640,4),base)
  assert.deepEqual(requests,[detailPath(3),detailPath(4)])
  cache.pick(4,base,640,30004)
  assert.equal(requests.length,3)
})
test('cache retains visible portraits and only four idle enlargements',async()=>{
  const base={width:320,height:320},zoom={width:960,height:960}
  const cache=portraitCache(async()=>zoom)
  for(let i=0;i<12;i++)cache.pick(i,base,640,i)
  await Promise.resolve()
  for(let i=0;i<6;i++)cache.pick(i,base,640,20)
  cache.trim(20)
  for(let i=0;i<6;i++)assert.equal(cache.pick(i,base,640,21),zoom)
  assert.equal(cache.pick(6,base,640,21),base)
  assert.equal(cache.pick(11,base,640,21),zoom)
})

test('marker rolls by distance and releases particles only while moving',()=>{
  const at=ms=>markerMotion(ms/6000,6000,12*Math.PI)
  assert(at(0).puffs.every(p=>!p?.opacity))
  assert.equal(at(1000).angle,2*Math.PI)
  const early=at(180).puffs, later=at(540).puffs
  assert(early[0].opacity>0&&!early[1])
  assert(later[1].opacity>0&&later[0].opacity<early[0].opacity)
  assert(later[0].x<early[0].x&&later[0].y<early[0].y&&later[0].scale>early[0].scale)
  assert(at(6000).puffs.every(p=>!p?.opacity))
})

test('marker suspension settles at both endpoints and follows distance, independent of speed',()=>{
  const frames=Array.from({length:101},(_,i)=>markerMotion(i/100,6000,30))
  for(const frame of [frames[0],frames.at(-1)])assert(frame.bounce===0&&frame.pitch===0)
  assert(frames.every(({bounce,pitch})=>Math.abs(bounce)<.08&&Math.abs(pitch)<.02))
  assert(frames.some(({bounce})=>bounce<-.05)&&frames.some(({bounce})=>bounce>.05))
  const slower=markerMotion(.4,9000,30)
  assert.equal(slower.bounce,frames[40].bounce)
  assert.equal(slower.pitch,frames[40].pitch)
})

test('the eye and hat only fly away in their own gust and settle independently',()=>{
  const eye=cutoutMotion(),hat=cutoutMotion()
  const breeze=windFor('thin',0,0,true)
  let top,bottom
  function aim(wind){
    for(let i=0;i<120;i++){
      top=eye(wind,600,300,120,1/60)
      bottom=hat(wind,550,570,80,1/60)
    }
  }
  aim({...breeze,dx:-1})
  assert.deepEqual(top,{x:600,y:300,turn:0})
  assert.deepEqual(bottom,{x:550,y:570,turn:0})
  aim(breeze)
  assert.ok(top.x>1000&&top.turn>0)
  assert.deepEqual(bottom,{x:550,y:570,turn:0})
  const angle=Math.atan2(270,350)
  aim({...breeze,dx:Math.cos(angle),dy:Math.sin(angle)})
  assert.ok(Math.abs(top.x-600)<.01&&top.turn<.01)
  assert.ok(bottom.y>650&&bottom.turn>0)
  aim(null)
  assert.ok(Math.hypot(bottom.x-550,bottom.y-570)<.01&&bottom.turn<.01)
})

test('backdrop responds locally, settles and stops immediately for reduced motion',()=>{
  const drift=backdropMotion()
  const wind={...windFor('thin',0,0,true),x:500,y:246}
  const step=(air,reduced)=>drift(air,1000,600,1/60,0,reduced)
  const still=()=>Array.from({length:3},()=>({x:0,y:0}))
  assert.deepEqual(step(null),still())
  for(let i=0;i<60;i++)step(wind)
  const [left,right,hills]=step(wind)
  assert.ok(right.x>.03&&right.x<=.06)
  assert.equal(left.x,0)
  assert.equal(hills.x,0)
  const peak=right.x
  step(null)
  assert.ok(right.x>0&&right.x<peak)
  for(let i=0;i<100;i++)step({...wind,dx:-1})
  assert.ok(left.x<0&&right.x===0)
  for(let i=0;i<100;i++)step({...wind,dx:0,dy:1})
  assert.ok(hills.y>0&&hills.y<=.014)
  assert.deepEqual(step(wind,true),still())
  step(wind)
  for(let i=0;i<100;i++)step(null)
  assert.deepEqual(step(null),still())
})

test('only visible widgets in the path of a gust flutter',()=>{
  const wind={x:200,y:400,dx:0,dy:-1,power:1,fan:{d:120}}
  const box={left:180,top:15,width:40,height:40}
  assert.equal(widgetFlutter(null,box,0,70),null)
  assert.equal(widgetFlutter(wind,{...box,width:0},0,70),null)
  assert.equal(widgetFlutter(wind,{...box,left:500},0,70),null)
  assert.equal(widgetFlutter({...wind,dy:1},box,0,70),null)
  const hit=widgetFlutter(wind,box,0,70)
  assert.ok(hit.y<0)
  assert.notEqual(hit.turn,widgetFlutter(wind,box,1,70).turn)
  assert.notEqual(hit.turn,widgetFlutter(wind,box,0,140).turn)
  assert.equal(hit.turn/2,widgetFlutter({...wind,power:.5},box,0,70).turn)
  assert.ok(Math.abs(widgetFlutter(wind,{...box,left:280},0,70).turn)<Math.abs(hit.turn))
})

test('each fan has a distinct, level-matched sound pulsing at the blade-pass rate',()=>{
  const sounds=new Set()
  for(const m of models){
    const samples=fanLoop(m)
    const seconds=samples.length/fanSampleRate/motorRate(m)
    const turns=seconds*runningDegreesPerSecond(m)/360
    assert.equal(runningDegreesPerSecond(m)*60/360,m.rpm)
    assert.ok(Math.abs(turns-16)<1e-8)
    assert.ok(Math.abs(turns-Math.round(turns))<1e-8)
    let power=0,peak=0,real=0,imag=0
    for(let i=0;i<samples.length;i++){
      const phase=2*Math.PI*turns*m.blades*i/samples.length
      const energy=samples[i]**2
      power+=energy
      peak=Math.max(peak,Math.abs(samples[i]))
      real+=energy*Math.cos(phase)
      imag+=energy*Math.sin(phase)
    }
    assert.ok(Math.abs(Math.sqrt(power/samples.length)-.04)<.001,m.name)
    assert.ok(peak<.5,m.name)
    assert.ok(Math.hypot(real,imag)/power>.12,m.name)
    assert.ok(Math.abs(samples[0]-samples.at(-1))<.04,m.name)
    sounds.add(createHash('sha256').update(samples).digest('hex'))
  }
  assert.equal(sounds.size,models.length)
})

test('sound changes with both blade count and shape, even at the same speed',()=>{
  const thin=models.find(m=>m.name==='thin'),curved=models.find(m=>m.name==='curved')
  const baseline=fanLoop(thin)
  assert.equal(thin.blades,curved.blades)
  for(const m of [curved,{...thin,blades:3}]){
    const other=fanLoop(m)
    const difference=baseline.reduce((sum,v,i)=>sum+(v-other[i])**2,0)
    assert.ok(Math.sqrt(difference/baseline.length)>.015)
  }
})

function markerAudio(){
  const player=markerPlayer(),sources=[]
  const ctx={
    state:'running',currentTime:1,
    createBuffer(channels,length,rate){
      assert.equal(channels,1)
      assert.equal(rate,fanSampleRate)
      const data=new Float32Array(length)
      return {getChannelData:()=>data}
    },
    createGain(){return {gain:{setTargetAtTime(){}},connect(){},disconnect(){}}},
    createBufferSource(){
      return {playbackRate:{},connect(gain){return gain},disconnect(){},
        start(){sources.push(this)},stop(t){this.stopAt=t}}
    }
  }
  return {player,ctx,sources}
}

test('marker plays once per new puff and skips muted, paused and missed strokes',()=>{
  const {player,ctx,sources}=markerAudio()
  function frame(ms,audio=ctx,ticket='one'){
    const {beat,puffs}=markerMotion(ms/6000,6000,30)
    if(beat===null)return
    assert(puffs[beat%3].opacity>0)
    player.play(audio,ticket,beat)
  }
  frame(0)
  assert.equal(sources.length,0)
  frame(16)
  frame(32)
  assert.equal(sources.length,1)
  player.stop()
  assert(sources[0].stopAt>1&&sources[0].stopAt<1.04)
  frame(48)
  frame(370,null)
  frame(390)
  ctx.state='suspended'
  frame(740)
  ctx.state='running'
  frame(1240)
  assert.equal(sources.length,1)
  frame(1450)
  frame(1810)
  frame(6000)
  assert.equal(sources.length,3)
  assert.notEqual(sources[1].playbackRate.value,sources[2].playbackRate.value)
  assert.equal(sources[0].buffer,sources[2].buffer)
  const samples=sources[0].buffer.getChannelData(0)
  const rms=Math.sqrt(samples.reduce((sum,v)=>sum+v*v,0)/samples.length)
  assert(rms>.002&&rms<.006)
  assert(samples.length/fanSampleRate<.36)
  frame(16,ctx,'two')
  assert.equal(sources.length,4)
})

test('one final pulse per arrival shares the tone duration and works while muted',()=>{
  const {player,ctx,sources}=markerAudio()
  player.play(ctx,'one',15)
  assert.equal(player.arrive(ctx,'one'),true)
  player.stopPulse()
  assert.equal(player.arrive(ctx,'one'),false)
  player.play(ctx,'one',16)
  assert.equal(sources.length,2)
  assert(sources[0].stopAt)
  assert.equal(sources[1].stopAt,undefined)
  const samples=sources[1].buffer.getChannelData(0)
  assert.equal(samples.length,Math.round(toneMs/1000*fanSampleRate))
  assert(toneMs<500)
  const rms=Math.sqrt(samples.reduce((sum,v)=>sum+v*v,0)/samples.length)
  assert(rms>.004&&rms<.008)
  player.stop()
  assert(sources[1].stopAt)
  assert.equal(player.arrive(null,'muted'),true)
  assert.equal(player.arrive(ctx,'muted'),false)
  player.arrive({...ctx,state:'suspended'},'paused')
  player.arrive(ctx,'paused')
  assert.equal(sources.length,2)
  player.arrive(ctx,'two')
  assert.equal(sources.length,3)
  assert.equal(sources[2].buffer,sources[1].buffer)
})

test('presenter sound plays once per visible visit and cancels pending or active audio',async()=>{
  const player=presenterPlayer(),played=[]
  const ctx={
    state:'running',
    async decodeAudioData(bytes){return new Uint8Array(bytes)},
    createBufferSource(){
      return {connect(){},start(){played.push(...this.buffer)},stop(){played.push('stop')}}
    }
  }
  const event={ticket:'one',arrivalMp3:'AQI='}
  await player.play(ctx,{ticket:'silent'})
  await player.play(null,{...event,ticket:'muted'})
  await player.play(ctx,{...event,ticket:'invalid',arrivalMp3:'?'})
  const pending=player.play(ctx,{...event,ticket:'hidden'})
  player.stop()
  await pending
  assert.deepEqual(played,[])
  await player.play(ctx,event)
  await player.play(ctx,event)
  assert.deepEqual(played,[1,2])
  player.stop()
  await player.play(ctx,event)
  await player.play(ctx,{...event,ticket:'two'})
  assert.deepEqual(played,[1,2,'stop',1,2])
})

test('the replacement buffer is ready before the first press and survives resync and mute',()=>{
  const sources=[],buffers=[]
  const player=fanPlayer(class {
    constructor(options){this.options=options}
    copyToChannel(data,channel){
      assert.deepEqual(this.options,{numberOfChannels:1,length:data.length,sampleRate:fanSampleRate})
      assert.equal(channel,0)
      this.data=data
      buffers.push(this)
    }
  })
  let attack,rate
  const param={setValueAtTime(){},setTargetAtTime(value){rate=value}}
  const ctx={
    currentTime:1,
    createGain(){return {gain:{...param,setTargetAtTime(value,time,rate){
      if(value===1)attack={time,rate}
    }},connect(){},disconnect(){}}},
    createBufferSource(){
      return {playbackRate:param,connect(node){return node},disconnect(){},
        start(t){this.startAt=t;sources.push(this)},stop(t){this.stopAt=t}}
    }
  }
  player.prepare(models[0])
  assert.equal(buffers.length,1)
  assert.equal(sources.length,0)
  player.play(ctx)
  assert.equal(sources[0].buffer,buffers[0])
  assert.equal(rate,motorRate(models[0]))
  assert.equal(sources[0].startAt,ctx.currentTime)
  assert.equal(attack.time,ctx.currentTime)
  assert.ok(attack.rate<=.005)
  player.play(ctx)
  assert.equal(sources.length,1)
  player.stop()
  assert.ok(sources[0].stopAt>1&&sources[0].stopAt<1.3)
  player.play(ctx)
  assert.equal(sources[1].buffer,sources[0].buffer)
  player.prepare(models[1])
  assert.ok(sources[1].stopAt)
  assert.equal(buffers.length,2)
  assert.equal(sources.length,2)
  assert.deepEqual(buffers[1].data,fanLoop(models[1]))
  player.prepare(structuredClone(models[1]))
  ctx.currentTime=5
  player.play(ctx)
  assert.equal(buffers.length,2)
  assert.equal(sources[2].startAt,5)
  assert.equal(sources[2].buffer,buffers[1])
  assert.equal(rate,motorRate(models[1]))
  assert.notEqual(sources[2].buffer,sources[1].buffer)
  player.stop()
  assert.ok(sources[2].stopAt)
})

function windFor(name,angle=0,step=0,steady=false){
  const model=models.find(m=>m.name===name)
  const fan={x:200,y:300,d:200,flow:airflowFor(model),angle}
  return fanWind(fan,0,1,step,steady)
}

test('airflow follows blade geometry, including for fans with equal blade counts',()=>{
  const narrow=windFor('thin'),broad=windFor('wide')
  assert.ok(windRadius(broad,400)>2*windRadius(narrow,400))
  assert.ok(windRadius(windFor('curved'),400)>windRadius(narrow,400))
  assert.ok(windOffset(windFor('wide'),400)<0)
  assert.ok(windOffset(windFor('curved'),400)>0)
  assert.equal(windStrength(broad,100,300),0)
  const target={left:580,top:425,width:40,height:40}
  assert.equal(widgetFlutter(narrow,target,0,140),null)
  assert.ok(widgetFlutter(broad,target,0,140))
  const a=head(600,445,38),b={...a}
  move([a],1000,600,narrow,1/120,0)
  move([b],1000,600,broad,1/120,0)
  assert.ok(Math.abs(a.vx)<1&&b.vx>10)
})

test('pressure repeats once per blade and stays finite at frame boundaries',()=>{
  for(const m of models){
    const flow=airflowFor(m)
    const pitch=360/m.blades
    assert.ok(Math.abs(flow.pressure(0,0)-flow.pressure(pitch,0))<.001,m.name)
    const pressure=Array.from({length:360},(_,i)=>flow.pressure(i,24))
    assert.ok(pressure.every(p=>Number.isFinite(p)&&p>0&&p<2),m.name)
    assert.ok(Math.abs(pressure.reduce((sum,p)=>sum+p,0)/360-1)<.01,m.name)
    assert.equal(windFor(m.name,0,24,true).power,windFor(m.name,135,24,true).power)
  }
  const ripple=name=>{
    const f=windFor(name).fan.flow
    const values=Array.from({length:360},(_,angle)=>f.pressure(angle,24))
    return Math.max(...values)-Math.min(...values)
  }
  assert.ok(ripple('thin')>2*ripple('wide'))
})

test('every rotor produces a distinct trajectory and lets the head return',()=>{
  const trajectories=new Set()
  for(const model of models){
    const fan={x:500,y:300,d:200,angle:0,flow:airflowFor(model)}
    const a=head(740,300,45)
    let gust=0,exited=false
    const dt=1/120,step=runningDegreesPerSecond(model)*dt
    for(let i=0;i<840;i++){
      const on=i<240
      gust+=(Number(on)-gust)*(1-Math.exp(-dt*(on?fan.flow.attack:fan.flow.release)))
      fan.angle+=step
      const wind=gust>.03?fanWind(fan,0,gust,step):null
      move([a],1000,600,wind,dt,i*dt)
      if(i===30)trajectories.add([Math.round(a.x),Math.round(a.y)].join(','))
      if(a.x>1000+a.d*.51)exited=true
      if(on&&exited)assert.ok(a.x>=1000+a.d*.5,model.name)
    }
    assert.ok(exited,model.name)
    assert.ok(Math.hypot(a.x-a.homeX,a.y-a.homeY)<3,model.name)
  }
  assert.equal(trajectories.size,models.length)
})

test('adding grouped entries redistributes only the undiscovered tail',t=>{
  const dir=mkdtempSync(join(tmpdir(),'fan-test-'))
  t.after(()=>rmSync(dir,{recursive:true}))
  const original=portraits.map(face=>({...face,group:false}))
  const first=openCrowd(dir,original)
  const owner=register(first)
  first.close()
  const extended=original.concat([0,1].map(i=>({...original[i],index:100+i,key:'presenter-'+i,group:true})))
  const next=openCrowd(dir,extended)
  assert.equal(next.visit(owner.cookie).id,1)
  assert.deepEqual(next.portrait(1),original[0])
  for(const face of interleave(extended.slice(1)))assert.deepEqual(next.portrait(register(next).id),face)
  next.close()
  const final=openCrowd(dir,extended)
  assert.deepEqual(final.roster(),[1,2,3,4,5,6])
  final.close()
})

test('old cookie owners retain messages and progress without adopting any device check',t=>{
  const dir=mkdtempSync(join(tmpdir(),'fan-test-'))
  t.after(()=>rmSync(dir,{recursive:true}))
  const db=new DatabaseSync(join(dir,'claims.sqlite'))
  const cookie='1'.repeat(64),salt='2'.repeat(64)
  const key=createHash('sha256').update(salt+'|browser:'+cookie).digest('hex')
  db.exec(`CREATE TABLE registry(singleton INTEGER PRIMARY KEY,salt TEXT NOT NULL) STRICT;
    CREATE TABLE claims(id INTEGER PRIMARY KEY,fingerprint TEXT UNIQUE NOT NULL,portrait TEXT UNIQUE NOT NULL) STRICT;
    CREATE TABLE messages(id INTEGER PRIMARY KEY,text TEXT NOT NULL) STRICT;
    CREATE TABLE progress(id INTEGER PRIMARY KEY,state TEXT NOT NULL) STRICT;
    INSERT INTO messages VALUES(1,'hello');
    INSERT INTO progress VALUES(1,'{"wear":2400}')`)
  db.prepare('INSERT INTO registry VALUES (1,?)').run(salt)
  db.prepare('INSERT INTO claims VALUES (1,?,?)').run(key,portraitKey(1))
  db.close()
  const crowd=openCrowd(dir,portraits)
  assert.equal(crowd.visit(cookie).id,1)
  assert.equal(crowd.visit(cookie).state.wear,2400)
  assert.equal(crowd.message(1),'hello')
  assert.equal(crowd.unread(1),false)
  assert.equal(crowd.visit('0'.repeat(64)).id,0)
  crowd.close()
})

function launchPage({search='',hash='',hidden=false,total=16,id=3,portraitBatch=4,opening,createImageBitmap}={}){
  const window=new EventTarget(),document=Object.assign(new EventTarget(),{hidden})
  Object.assign(window,{innerWidth:1200,innerHeight:868})
  const calls=[]
  const state={opening,sid:'sample',channel:'control',viewId:crypto.randomUUID(),id,total,portraitBatch}
  async function fetch(url,options){
    calls.push({url,options})
    return Response.json(state)
  }
  runInNewContext(openingScript,{window,document,URLSearchParams,AbortSignal,AbortController,
    location:{search,hash},fetch,performance,crypto,createImageBitmap,atob,Blob})
  return {calls,document,preview:window.openGame.preview,open:()=>window.openGame.open(new AbortController().signal)}
}

test('opening seats stay in the actual viewport at spiral seams and on narrow screens',()=>{
  for(const [w,h] of [[1200,868],[390,844],[900,390],[320,1200],[2400,500]]){
    for(const total of [25,26,38,100,101,30000]){
      const map=world(w,h,total)
      for(const id of [1,Math.floor(total/2),total]){
        const visible=new Set(map.visible(map.center(id),0).map(a=>a.id))
        const ids=initialSeats(total,id,viewGrid(w,h))
        assert.equal(ids[0],id)
        assert.equal(ids.length,new Set(ids).size)
        assert(ids.length>1&&ids.length<=8)
        assert(ids.every(seat=>visible.has(seat)))
      }
    }
  }
})

test('opening artwork spends only available credits and never waits on oversized or cold art',()=>{
  const state={id:1,total:16},s={last:5000,updated:5000,credits:1.5}
  const lookup=id=>({src:id,flip:id===3})
  const read=id=>id===1?undefined:Buffer.alloc(id===2?65537:32768)
  const open=view=>openingPortraits(view,state,s,{},lookup,read)
  assert.equal(open('1,2,7,1'),undefined)
  assert.equal(open('1,7,7,1,2'),undefined)
  const {images}=open('1,7,7,1')
  assert.deepEqual(images.map(im=>im.id),[3])
  assert(images[0].flip)
  assert.equal(s.credits,.5)
  assert.deepEqual(open('1,7,7,1').images,[])
  s.last+=10000
  assert.deepEqual(open('1,7,7,1').images.map(im=>im.id),[3,4])
  assert.equal(s.updated,s.last)
  assert.equal(s.credits,118)
  open('1,7,7,1')
  assert.equal(s.credits,116)
})

test('early bitmaps are reused and only missing seats need a request',async()=>{
  const opening={ids:[3,1,2,4],images:[{id:3,webp:'YQ==',flip:true},{id:2,webp:'Yg=='}]}
  const decoded=[]
  const {calls,open}=launchPage({opening,createImageBitmap:async blob=>{
    decoded.push(await blob.text())
    return blob
  }})
  const {state,batches}=await open()
  assert.equal(state.opening,undefined)
  assert.equal(calls[0].options.headers['X-Opening-View'],'0,6,4,0')
  assert.deepEqual(calls.map(c=>c.url),['/events','/events/sample/portraits/1,4'])
  assert((await batches[0].decoded.get(3)).flip)
  assert.equal(await (await batches[0].decoded.get(2)).image.text(),'b')
  assert.deepEqual(decoded,['a','b'])
})

test('an abandoned first frame clears the canvas and releases decoded images',async()=>{
  let cleared=0,closed=0,active
  const opening={ids:[3],images:[{id:3,webp:'YQ=='}]}
  const {document,preview}=launchPage({opening,createImageBitmap:async()=>({close:()=>closed++})})
  await preview((result,focus,valid)=>{
    active=valid
    return ()=>cleared++
  })
  assert(active())
  document.hidden=true
  document.dispatchEvent(new Event('visibilitychange'))
  await new Promise(resolve=>setImmediate(resolve))
  assert(!active())
  assert.equal(cleared,1)
  assert.equal(closed,1)
})

test('the head starts one private session and two visible batches before play takes over',async()=>{
  const {calls,open}=launchPage({hash:'#fan-9'})
  assert.equal(calls[0].url,'/events')
  assert.equal(calls[0].options.cache,'no-store')
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(calls.map(c=>c.url),['/events','/events/sample/portraits/9,1,2,3','/events/sample/portraits/4,5,6,7'])
  const {batches,state}=await open()
  assert.equal(batches.length,2)
  assert.equal(calls.length,3)
  await open()
  assert.equal(calls[3].url,'/events?view='+state.viewId)
  assert.equal(calls.length,4)
})

test('early reads respect scrolling, empty crowds, older servers and preview isolation',async()=>{
  for(const [options,paths] of [
    [{total:0,id:0},['/events']],
    [{total:25,hash:'#fan-17'},['/events','/events/sample/portrait/17']],
    [{total:25,hash:'#fan-99',id:0},['/events','/events/sample/portrait/1']],
    [{portraitBatch:0},['/events','/events/sample/portrait/3']],
    [{search:'?preview=5&model=wide',total:5},['/events?preview=5&model=wide','/events/sample/portraits/3,1,2,4','/events/sample/portrait/5']],
    [{search:'?debug=1&preview=9'},['/events/debug/start','/events/debug/portrait/1']]
  ]){
    const {open,calls}=launchPage(options)
    await open()
    assert.deepEqual(calls.map(c=>c.url),paths)
    if(options.search?.includes('debug'))assert(calls.every(c=>c.options.credentials==='omit'))
  }
})

test('a hidden page skips early reads and discards an unused opening exactly once',async()=>{
  assert.equal(launchPage({hidden:true}).calls.length,0)
  const {document,calls,open}=launchPage()
  await new Promise(resolve=>setImmediate(resolve))
  document.hidden=true
  document.dispatchEvent(new Event('visibilitychange'))
  document.dispatchEvent(new Event('visibilitychange'))
  await new Promise(resolve=>setImmediate(resolve))
  assert(calls[1].options.signal.aborted)
  assert.equal(calls.length,4)
  assert.equal(calls[3].url,'/events/sample/close')
  assert.equal(calls[3].options.headers['X-Play'],'control')
  document.hidden=false
  assert.equal((await open()).batches,undefined)
  assert.match(calls[4].url,/^\/events\?view=/)
})

test('only reloads reuse the previous view, even when a new tab copies storage',()=>{
  let value
  const storage={getItem:()=>value,setItem:(_,id)=>value=id,removeItem:()=>value=undefined}
  const first=sessionView(false,storage)
  assert.equal(first.url(),'/events')
  const label=crypto.randomUUID()
  first.remember(label)
  const reload=sessionView(true,storage)
  assert.equal(reload.url(),'/events?view='+label)
  assert.equal(sessionView(false,storage).url(),'/events')
  assert.equal(value,undefined)
  assert.equal(reload.url(),'/events?view='+label)
  assert.equal(sessionView(true,undefined).url(),'/events')
  const interrupted=sessionView(true,storage)
  assert.match(interrupted.url(),/^\/events\?view=[a-f0-9-]{36}$/)
  assert.equal(sessionView(true,storage).url(),interrupted.url())
  value='unexpected&preview=1'
  assert.match(sessionView(true,storage).url(),/^\/events\?view=[a-f0-9-]{36}$/)
})

function fixtureView(t,options={}){
  t.mock.timers.enable({apis:['Date','setTimeout']})
  const calls=[]
  const view=viewConnection(options.connect??(async()=>calls.push('open')),()=>calls.push('close'),{
    now:()=>Date.now(),
    idle:{busy:()=>false,pause:()=>calls.push('idle')},
    command:async action=>{calls.push(action);return {}},
    nearby:()=>{},joined:()=>view.playback(true,true),update:()=>calls.push('update'),
    ...options
  })
  async function tick(ms){
    t.mock.timers.tick(ms)
    await Promise.resolve()
    await Promise.resolve()
  }
  return {view,calls,tick}
}

test('quiet pages send no heartbeats, close once and resume only on request',async t=>{
  const {view,calls,tick}=fixtureView(t)
  await view.visibility(true)
  assert.deepEqual(calls,[])
  await view.visibility(false)
  await tick(0)
  assert.deepEqual(calls,['open','resume','sync','update'])
  calls.length=0
  await tick(89999)
  assert.deepEqual(calls,[])
  await tick(1)
  await tick(3600000)
  view.activity({type:'click'})
  await tick(0)
  assert.deepEqual(calls,['close','idle'])
  await view.resume()
  await view.resume()
  await tick(0)
  assert.deepEqual(calls.slice(2),['open','resume','sync','update'])
})

test('switching to a restored save discards late guest updates and resumes immediately',async t=>{
  const {view,calls,tick}=fixtureView(t)
  await view.visibility(false)
  await tick(0)
  const stale=view.commandReply()
  calls.length=0
  await view.rejoin()
  stale({})
  await tick(0)
  assert.deepEqual(calls,['close','open','resume','sync','update'])
})

test('only active controls and timed scenes need repeated state checks',async t=>{
  let delay=0
  const {view,calls,tick}=fixtureView(t,{interval:()=>delay})
  await view.visibility(false)
  await tick(0)
  calls.length=0
  await tick(4100)
  for(let i=0;i<20;i++)view.activity({type:'pointermove'})
  delay=2000
  await tick(0)
  await tick(1999)
  assert.deepEqual(calls,['sync','update'])
  delay=700
  await tick(1)
  delay=0
  await tick(700)
  await tick(10000)
  assert.deepEqual(calls,['sync','update','sync','update','sync','update'])
  view.refresh()
  view.playback(false)
  calls.length=0
  await tick(30000)
  view.activity({type:'pointermove'})
  await tick(30000)
  assert.deepEqual(calls,['close','idle'])
})

test('command replies replace a scheduled check and fall back only for older servers',async t=>{
  let delay=2000
  const {view,calls,tick}=fixtureView(t,{interval:()=>delay})
  await view.visibility(false)
  await tick(0)
  calls.length=0
  delay=0
  view.commandReply()({})
  await tick(5000)
  assert.deepEqual(calls,['update'])
  view.commandReply()()
  await tick(0)
  assert.deepEqual(calls,['update','sync','update'])
  delay=700
  view.commandReply()({})
  await tick(699)
  assert.equal(calls.at(-2),'update')
  await tick(1)
  assert.deepEqual(calls.slice(-3),['update','sync','update'])
})

test('paused and replaced views discard late command replies',async t=>{
  const {view,calls,tick}=fixtureView(t)
  await view.visibility(false)
  await tick(0)
  const beforePause=view.commandReply()
  view.playback(false)
  assert.equal(view.commandReply(),undefined)
  view.playback(true)
  await tick(0)
  const beforeClose=view.commandReply()
  await view.visibility(true)
  await view.visibility(false)
  await tick(0)
  calls.length=0
  beforePause({})
  beforeClose({})
  await tick(5000)
  assert.deepEqual(calls,[])
})

test('hidden views abort opening and ignore late game responses',async t=>{
  const opening=Promise.withResolvers(),reply=Promise.withResolvers()
  let signal
  const {view,calls,tick}=fixtureView(t,{
    connect:async s=>{if(!signal){signal=s;return opening.promise}},
    command:async action=>{if(action==='sync')return reply.promise}
  })
  const waiting=view.visibility(false)
  view.visibility(true)
  assert.equal(signal.aborted,true)
  opening.resolve({})
  await waiting
  assert.deepEqual(calls,[])
  await view.visibility(false)
  await tick(0)
  view.leave()
  reply.resolve({})
  await tick(10000)
  assert.deepEqual(calls,['close'])
  await view.visibility(false)
  await tick(0)
  await tick(0)
  assert.deepEqual(calls,['close','update'])
})

test('refreshes coalesce while a reply is pending and pause invalidates it',async t=>{
  const reply=Promise.withResolvers()
  let reads=0
  const {view,calls,tick}=fixtureView(t,{
    command:action=>action==='sync'&&(++reads===1?reply.promise:{})
  })
  await view.visibility(false)
  await tick(0)
  view.playback(false)
  view.playback(true)
  for(let i=0;i<20;i++)view.refresh()
  assert.equal(reads,1)
  reply.resolve({})
  await tick(0)
  await tick(0)
  assert.equal(reads,2)
  assert.deepEqual(calls,['open','update'])
})

test('open retries back off and stop when hidden or exhausted',async t=>{
  let attempts=0,stopped=0
  const {view,tick}=fixtureView(t,{connect:async()=>{attempts++;throw Error()},exhausted:()=>stopped++})
  await view.visibility(false)
  view.visibility(true)
  await tick(10000)
  assert.equal(attempts,1)
  await view.visibility(false)
  for(const ms of [2000,4000,8000,16000,32000]){
    const before=attempts
    await tick(ms-1)
    assert.equal(attempts,before)
    await tick(1)
    assert.equal(attempts,before+1)
  }
  assert.equal(stopped,1)
})

test('a valid opening with rejected controls also has a bounded retry budget',async t=>{
  let stopped=0
  const {view,calls,tick}=fixtureView(t,{
    command:async action=>{if(action==='sync')throw Error()},
    exhausted:()=>stopped++
  })
  await view.visibility(false)
  await tick(0)
  for(const ms of [2000,4000,8000,16000,32000]){
    await tick(ms)
    await tick(0)
  }
  await tick(60000)
  assert.equal(stopped,1)
  assert.equal(calls.filter(action=>action==='open').length,6)
})

test('portrait frames preserve metadata and reject incomplete or surplus bytes',async()=>{
  const packet=Uint8Array.of(1,0,0,0,0,0,1,7,0,0,2,0,0,0,2,123,125,8,9)
  const [a,b]=portraitFrames(packet.buffer,2)
  assert.deepEqual([a.flip,a.decoration,b.flip,b.decoration],[true,null,false,{}])
  assert.deepEqual([...new Uint8Array(await b.blob.arrayBuffer())],[8,9])
  for(const size of [0,7,8,16,18])assert.throws(()=>portraitFrames(packet.slice(0,size).buffer,2))
  assert.throws(()=>portraitFrames(packet.buffer,1))
  packet[0]=4
  assert.throws(()=>portraitFrames(packet.buffer,2))
})
