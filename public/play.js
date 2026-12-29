import {applicationState,applying,progress,present,roster,presenterFile,mailbox,modelSpecs,styleModel} from './allocation.mjs'
import {world,edgeDrive,edgeArrow,edgePosition} from './world.mjs'
import {appliance,overFan,noise,clamp,magnify} from './layout.mjs'
import {move,widgetFlutter,phrasePeel,pushFromPhrase,fanWind,windStrength,windRadius,windOffset,markerMotion,cutoutMotion,backdropMotion} from './motion.mjs'
import {pixelRatio,portraitCache,retainPortraits,portraitRequests,portraitFrames,viewConnection,streamView} from './resolution.mjs'
import {facePop,fanPlayer,presenterPlayer,markerPlayer,toneMs,runningDegreesPerSecond,airflowFor} from './fans.mjs'
import {defaultUsername,numberedUsername,usernameLimit,usernameText,messageLimit,messageText,bubblePosition,chatter,autosave,letterParagraphs} from './speech.mjs'

const $=s=>document.querySelector(s)
// Keep withdrawal available to visitors who opted in before the prompt was retired.
function placePreference(){
  const choice=$('.site-analytics-preference')
  if(!choice||choice.closest('#help'))return
  if(choice.getAttribute('aria-pressed')!=='true')return choice.remove()
  choice.textContent='Turn off Google Analytics'
  choice.addEventListener('click',()=>choice.remove(),{once:true})
  $('#help footer').before(choice)
}

// Dialog autofocus must not paint a focus ring on pointer users' controls.
document.addEventListener('keydown',e=>{
  if(e.key==='Tab')document.body.classList.add('keyboard')
})
document.addEventListener('pointerdown',()=>document.body.classList.remove('keyboard'),true)
const scene=$('main'),canvas=$('#stage'),ink=canvas.getContext('2d')
const portrait=$('#portrait'),detail=portrait.getContext('2d')
const quietMotion=matchMedia('(prefers-reduced-motion: reduce)')
const artwork={}
const loadingPictures=new Set()
let base
let W,H,heads=[],total=0,myId=0
let held=false,speed=0,aim={x:0,y:0},gust=0,last=0,hover=0,tapped=0
const sharedNumber=()=>Number(location.hash.match(/^#fan-(\d+)$/)?.[1])||0
let focusId=sharedNumber()
const params=new URLSearchParams(location.search)
const requested=Number(params.get('preview'))
const previewCount=Number.isSafeInteger(requested)&&requested>0?requested:0
const debug=params.has('debug')&&['','1','true'].includes(params.get('debug'))
const preview=debug||Boolean(previewCount)
let modelNumber=1,discoveredModels=1,allModels=false
let pointingUntil=0,tracking=false
// Follow the seams between overlapping paper letters in the 1500 by 352 title.
const title=$('h1'),banner=$('.tag')
const seams=[
  [[0,0],[0,352]],
  [[210,0],[216,36],[247,299],[236,308],[221,311],[230,352]],
  [[404,0],[405,275],[398,292],[383,296],[389,352]],
  [[520,0],[530,52],[573,154],[569,274],[563,285],[522,294],[523,352]],
  [[750,0],[745,352]],
  [[983,0],[919,284],[923,294],[952,298],[952,352]],
  [[1098,0],[1102,82],[1115,237],[1112,301],[1104,352]],
  [[1310,0],[1304,38],[1318,56],[1274,296],[1266,305],[1250,308],[1250,352]],
  [[1500,0],[1500,352]]
]
const letters=seams.slice(1).map((right,i)=>{
  const el=title.firstElementChild.cloneNode()
  el.alt=''
  el.className='letter-cut'
  const center=(seams[i][0][0]+right[0][0])/3000
  const points=[...seams[i],...right.slice().reverse()]
  el.style.clipPath='polygon('+points.map(([x,y])=>x/15+'% '+y/3.52+'%').join(',')+')'
  el.style.transformOrigin=center*100+'% 82%'
  title.append(el)
  return {el,center}
})
let widgets=[]
function flutterControls(wind,now){
  for(const [i,widget] of widgets.entries()){
    const offset=widgetFlutter(wind,widget.box,i,now)
    const style=widget.paper.style
    if(offset){
      style.translate=offset.x+'px '+offset.y+'px'
      style.rotate=offset.turn+'deg'
    }else if(style.translate){
      style.translate=''
      style.rotate=''
    }
  }
}

const tilt=-2.3*Math.PI/180
const phrase={cos:Math.cos(tilt),sin:Math.sin(tilt)}
function measurePhrase(){
  phrase.halfW=banner.offsetWidth/2
  phrase.halfH=banner.offsetHeight/2
  phrase.x=banner.offsetLeft+phrase.halfW
  phrase.y=$('header').getBoundingClientRect().top+banner.offsetTop+phrase.halfH
}

// Bend contiguous slices of the printed strip, leaving the glued end flat.
// The original text stays in flow to size the paper, even when it wraps.
function bendPhrase(progress,side,now){
  if(!progress){
    while(banner.lastElementChild)banner.lastElementChild.remove()
    banner.classList.remove('bending')
    return
  }
  const count=16
  if(!banner.childElementCount){
    banner.classList.add('bending')
    for(let i=0;i<count;i++){
      const slice=document.createElement('span')
      slice.setAttribute('aria-hidden','true')
      slice.dataset.line=banner.textContent
      slice.style.clipPath='inset(0 calc('+((count-i-1)*100/count)+'% - .5px) 0 '+i*100/count+'%)'
      banner.append(slice)
    }
  }
  const width=phrase.halfW*2/count
  const lift=Math.min(phrase.halfH*2.6,phrase.halfW*.32)
  function height(i){
    const free=Math.max(0,progress-(side<0?i:count-i)/count)
    return -lift*free*free*(1+.14*Math.sin(now*.023-free*6))
  }
  let y=height(0)
  for(let i=0;i<count;i++){
    const next=height(i+1),slope=(next-y)/width
    banner.children[i].style.transform='matrix(1,'+slope+',0,1,0,'+(y-i*(next-y))+')'
    y=next
  }
}
const peel=phrasePeel()
let bannerId,peeling=false,flight,landing
function blowPhrase(wind,dt,now){
  if(!bannerId||!channel)return
  const pose=peel(wind,phrase,dt,peeling||flight||landing)
  if(!pose)return
  const {progress,side}=pose
  bendPhrase(quietMotion.matches?0:progress,side,now)
  if(progress<1)return
  const ticket=bannerId
  peeling=true
  command('peel/'+ticket).then(next=>{
    if(ticket!==bannerId)return
    peeling=false
    if(next)replacePhrase(next,side,wind.dx)
    else bendPhrase(0)
  })
}
let titleBox,fluttering=false
function flutter(wind,now){
  if(!wind||wind.dy>=-.26||quietMotion.matches){
    if(fluttering){
      title.classList.remove('flutter')
      fluttering=false
    }
    return
  }
  const {left,width,top,height}=titleBox
  const t=Math.floor(now/70)*.07
  const strength=x=>Math.min(1,windStrength(wind,x,top+height*.65,width*.065)*-wind.dy)
  let peak=0
  for(const [i,{el,center}] of letters.entries()){
    const force=strength(left+width*center)
    peak=Math.max(peak,force)
    const lift=force*Math.min(top*.72,height*.15)*(.72+.28*Math.sin(t*17+i*4))
    const turn=force*(Math.sin(t*15+i*2.7)*10+wind.dx*12)
    el.style.transform='translateY('+(-lift)+'px) rotate('+turn+'deg)'
  }
  fluttering=peak>0
  title.classList.toggle('flutter',fluttering)
}

const presenterSound=presenterPlayer(),fanSound=fanPlayer(),markerSound=markerPlayer()
let ctx,sound=true
function enableAudio(){
  if(!sound||!window.AudioContext)return
  ctx??=new AudioContext({latencyHint:'interactive'})
  if(ctx.state!=='running')ctx.resume().catch(()=>{})
}
// Some touch browsers grant audio playback only when the first tap ends.
document.addEventListener('touchend',enableAudio,{passive:true})
function soundLevel(){
  if(!sound)presenterSound.stop()
  if(!sound||!visible())markerSound.stop()
  if(ctx&&sound&&held&&!fan.busy&&visible())fanSound.play(ctx)
  else fanSound.stop()
}
$('.sound').onclick=()=>{
  sound=!sound
  enableAudio()
  $('.sound').setAttribute('aria-pressed',sound)
  $('.sound').title=sound?'Mute sound':'Turn sound on'
  soundLevel()
}
document.addEventListener('visibilitychange',soundLevel)

const portraits=new Map()
const large=portraitCache(async path=>{
  const image=new Image()
  image.src=base+path
  await image.decode()
  return image
})
let stageRatio=1,zoomRatio=1
function sizeCanvas(){
  const density=window.devicePixelRatio
  stageRatio=pixelRatio(density,W,H)
  zoomRatio=pixelRatio(density)
  canvas.width=Math.ceil(W*stageRatio)
  canvas.height=Math.ceil(H*stageRatio)
  ink.setTransform(canvas.width/W,0,0,canvas.height/H,0,0)
  ink.imageSmoothingQuality='high'
}
// Moving a window between screens need not change its CSS dimensions.
function watchDensity(){
  const query=matchMedia('(resolution: '+window.devicePixelRatio+'dppx)')
  query.addEventListener('change',()=>{
    if(W&&H)sizeCanvas()
    watchDensity()
  },{once:true})
}
watchDensity()
async function loadPicture(name,retry=true){
  if(artwork[name]||loadingPictures.has(name))return
  loadingPictures.add(name)
  const img=new Image()
  img.crossOrigin='anonymous'
  img.fetchPriority='low'
  img.src=new URL('./art/'+name+'.webp',import.meta.url).href
  try{
    await img.decode()
  }catch{
    if(retry)setTimeout(()=>loadPicture(name,false),1500)
    else console.warn('Could not load '+img.src)
    return
  }finally{loadingPictures.delete(name)}
  artwork[name]=img
}

const fan={el:$('.machine'),rotor:$('.rotor img'),angle:0,busy:0}
const fanTip=$('#fan-tip'),prop=$('.prop')
let tipDismissed=false
function updateFanTip(){
  const inspecting=(tracking&&overFan(fan,aim))||document.activeElement===prop
  if(!inspecting)tipDismissed=false
  const hidden=!inspecting||tipDismissed||held||fan.busy>0||!editor.hidden||!visible()
  if(fanTip.hidden!==hidden)fanTip.hidden=hidden
}
function loadFanArt(image,art,fallback){
  image.onerror=()=>{
    if(image.srcset&&image.currentSrc.endsWith(art.detail)){
      // Preserve the model if only its large file was unavailable.
      image.removeAttribute('srcset')
    }else{
      image.onerror=null
      fallback?.()
    }
  }
  image.sizes=art.sizes
  image.srcset=art.srcset
  image.src=art.src
}
function fitModel(model){
  clearTimeout(fan.retry)
  fan.model=model
  fan.flow=airflowFor(model)
  if(!fan.busy)fanSound.prepare(model)
  soundLevel()
  fanTip.querySelector('strong').textContent=model.displayName
  fanTip.querySelector('span').textContent=modelSpecs(model)
  styleModel(prop,model)
  const retry=()=>{
    if(fan.model!==model)return
    clearTimeout(fan.retry)
    fan.retry=setTimeout(()=>fitModel(model),3000)
  }
  loadFanArt(fan.rotor,model.rotor,retry)
  loadFanArt(prop.firstElementChild,model,retry)
}
for(let angle=0;angle<360;angle+=15){
  const spoke=$('#wire').cloneNode(true)
  spoke.removeAttribute('id')
  spoke.setAttribute('transform','rotate('+angle+')')
  $('#spokes').append(spoke)
}
function positionFan(){
  const top=fan.y-fan.d*fan.model.axis
  Object.assign(fan.el.style,{top:top+'px',left:fan.x-fan.d/2+'px',width:fan.d+'px'})
  fan.el.hidden=false
}
const drive=edgeDrive()
const sky=$('.sky'),home=$('#home')
const landscape=sky.querySelector('img'),drift=backdropMotion()
const layers=['to right','to left'].map(side=>{
  const bank=landscape.parentElement.cloneNode(true)
  bank.className='clouds'
  bank.style.setProperty('--side',side)
  bank.hidden=true
  sky.append(bank)
  return bank.querySelector('img')
})
layers.push(landscape)
function measureSky(){
  if(!landscape.naturalWidth)return
  const height=Math.max(H,sky.clientWidth*landscape.naturalHeight/landscape.naturalWidth)
  sky.style.setProperty('--gap',height*.165+'px')
}
landscape.addEventListener('load',measureSky)
let drifting=false
function blowBackdrop(wind,dt,now){
  if(!drifting&&(!wind||quietMotion.matches))return
  const offsets=drift(wind,W,H,dt,now,quietMotion.matches)
  drifting=offsets.some(({x,y})=>x||y)
  for(const [i,{x,y}] of offsets.entries()){
    const image=layers[i]
    // Stretch from the upwind edge so panning never exposes the page.
    image.style.transform=x||y?'translate('+x*50+'%,'+y*50+'%) scale('+(1+Math.abs(x))+','+(1+Math.abs(y))+')':''
    if(image!==landscape)image.parentElement.hidden=!drifting
  }
}
let map,camera,byId=new Map(),travelled=false,skyX=0,skyY=0
// Keep at most four base portraits in flight. Re-evaluate the current view
// each frame so a fast pan never queues the entire route.
let pending=0,movingUntil=0,homePan
const drawn=new Set()
async function loadPortrait(id,signal){
  const response=await fetch(base+'portrait/'+id,{signal})
  if(!response.ok)throw Error()
  return {
    flip:response.headers.has('X-Flip'),
    decoration:JSON.parse(response.headers.get('X-Decoration')),
    image:await createImageBitmap(await response.blob())
  }
}
let batchEnabled=false
async function requestPortraits(ids){
  if(!ids.length)return
  const path=base,group=new AbortController()
  pending+=ids.length
  const entries=ids.map(id=>{
    const entry={controller:new AbortController()}
    portraits.set(id,entry)
    return entry
  })
  for(const entry of entries)entry.controller.signal.addEventListener('abort',()=>{
    if(entries.every(e=>!e.controller||e.controller.signal.aborted))group.abort()
  },{once:true})
  const frames=async()=>{
    if(ids.length===1||!batchEnabled)return
    const response=await fetch(path+'portraits/'+ids.join(','),{signal:group.signal})
    // An older rollback may still be serving this session.
    if(response.status===404){
      if(base===path)batchEnabled=false
      return
    }
    if(!response.ok)throw Error()
    return portraitFrames(await response.arrayBuffer(),ids.length)
  }
  const packet=frames()
  await Promise.all(entries.map(async(entry,i)=>{
    const id=ids[i],signal=entry.controller.signal
    try{
      const data=await packet
      if(signal.aborted||path!==base)return
      let face
      if(data){
        const {flip,decoration,blob}=data[i]
        face={flip,decoration,image:await createImageBitmap(blob)}
      }else face=await loadPortrait(id,signal)
      if(portraits.get(id)===entry)Object.assign(entry,face)
      else face.image.close()
    }catch{
      if(!signal.aborted)setTimeout(()=>{
        if(portraits.get(id)===entry)portraits.delete(id)
      },3000)
    }finally{
      delete entry.controller
      pending--
    }
  }))
}
function refreshHeads(reset=false){
  const next=new Map()
  for(const {id,x,y,d} of map.visible(camera)){
    let a=byId.get(id)
    // Move the spring anchor and the physical head together. Discard old
    // impulses when a seat wraps around or we jump to a distant neighbourhood.
    if(!a||reset||Math.abs(x-a.homeX)>W/2||Math.abs(y-a.homeY)>H/2){
      a={id,x,y,d,angle:0,spin:0,vx:0,vy:0,skew:noise(id+91)-.5}
      // Start the pop on the first frame with a decoded portrait.
      if(reset&&!quietMotion.matches&&(id===myId||id===focusId))a.arrival=null
    }else{
      a.x+=x-a.homeX;a.y+=y-a.homeY
    }
    a.homeX=x;a.homeY=y;a.targetD=d
    next.set(id,a)
  }
  byId=next
  heads=[...next.values()]
  listenNearby()
  retainPortraits(portraits,next)
}
function pointAt(id){
  focusId=id
  loadPicture('hand')
  pointingUntil=performance.now()+5100
}
function returnTo(id){
  homePan=null
  if(!map)return
  drive.reset()
  hover=tapped=pointingUntil=0
  tracking=false
  travelled=!map.small&&id!==myId
  camera=map.center(id)
  skyX=skyY=0
  sky.style.translate=''
  refreshHeads(true)
  if(id&&id===focusId)pointAt(id)
}
function travel(dx,dy){
  if(!map?.pan(camera,dx,dy))return
  travelled=true
  movingUntil=performance.now()+140
  tapped=hover=pointingUntil=0
  refreshHeads()
  if(!quietMotion.matches){
    skyX+=dx/W;skyY+=dy/H
    sky.style.translate=-2*Math.sin(skyX)+'% '+(-1.3*Math.sin(skyY))+'%'
  }
}
function layout(){
  if(!fan.model)return
  const w=scene.clientWidth,h=scene.clientHeight
  if(!w||!h)return
  const resize=W!==w||H!==h
  W=w;H=h
  if(resize){sizeCanvas();measureSky()}
  titleBox=title.getBoundingClientRect()
  measurePhrase()
  widgets=[...document.querySelectorAll('.controls :is(button,a):not([hidden])')]
    .map(el=>({el,paper:el.firstElementChild,box:el.getBoundingClientRect()}))
  const blocks=[titleBox,$('.fan-tools').getBoundingClientRect(),$('nav').getBoundingClientRect()]
  // During a resize the header can briefly exceed the whole stage.
  // Reserve space for the motor so its clipping radius stays positive.
  const bottom=Math.min(H*.8,$('header').getBoundingClientRect().bottom+7)
  blocks[0]={left:blocks[0].left-4,right:blocks[0].right+4,top:0,bottom}
  Object.assign(fan,appliance(W,H,bottom))
  positionFan()
  const previous=map
  map=world(W,H,total,fan,blocks)
  if(!previous||map.small!==previous.small||resize&&(!travelled||pointingUntil)){
    returnTo(focusId&&focusId<=total?focusId:myId)
  }else{
    // Keep an anchored visitor framed as a growing crowd gains another row.
    if(!travelled||pointingUntil)camera=map.center(pointingUntil?focusId:myId)
    refreshHeads(resize)
  }
}
function population(count){
  if(count===total&&map||!Number.isSafeInteger(count)||count<0)return
  total=count
  const formatted=count.toLocaleString('en-US',{minimumIntegerDigits:3})+' fans'
  $('.fan-count').textContent=count>=100000&&innerWidth<1100?
    count.toLocaleString('en-US',{notation:'compact'})+' fans':formatted
  $('#count').disabled=false
  $('#count').setAttribute('aria-label',formatted+' · Open fan registry')
  $('#count').title='Open fan registry'
  layout()
}
window.addEventListener('hashchange',()=>{
  closeEditor()
  focusId=sharedNumber()
  returnTo(focusId&&focusId<=total?focusId:myId)
})
new ResizeObserver(measurePhrase).observe(banner)
const resizeObserver=new ResizeObserver(layout)
resizeObserver.observe(scene)
for(const group of document.querySelectorAll('.controls'))resizeObserver.observe(group)
function badge(el,id){
  const head=byId.get(id)
  const a=head?.view??head
  if(!head?.painted||head.room<.4||a.x<0||a.x>W||a.y<0||a.y>H){el.hidden=true;return}
  el.hidden=false
  const label=handle(id)
  if(el.firstElementChild.textContent!==label)el.firstElementChild.textContent=label
  const x=clamp(a.x,el.offsetWidth*.55,W-el.offsetWidth*.55)
  const inset=el.offsetHeight/2+el.offsetWidth*.05+3
  const y=clamp(a.y+a.d*.46,Math.max(22,inset),H-Math.max(18,inset))
  el.style.left=x+'px';el.style.top=y+'px'
}
function homeIndicator(mine){
  if(!myId||!map||!$('#you').hidden){home.hidden=true;return}
  // Wind moves the portrait independently of its seat, even at a stationary camera.
  const point=mine?.view??mine??map.position(camera,myId)
  const arrow=point&&edgeArrow(point,W,H)
  home.hidden=!arrow&&!travelled
  if(home.hidden)return
  const label=handle(myId)
  const text=arrow&&point.x>W?label+' '+arrow:(arrow||'↩')+' '+label
  if(home.textContent!==text)home.textContent=text
  home.classList.toggle('at-edge',Boolean(arrow))
  if(!arrow){
    home.style.left=home.style.top=''
    return
  }
  const {x,y}=edgePosition(point,W,H,home.offsetWidth,home.offsetHeight,widgets)
  home.style.left=x+'px'
  home.style.top=y+'px'
}
function pick(x,y){
  let best=0,dist=Infinity
  for(const h of heads){
    if(!h.painted)continue
    const d=Math.hypot(x-h.x,y-h.y)
    if(h.room>=.4&&d<h.d*.49&&d<dist){best=h.id;dist=d}
  }
  return best
}
function point(e){
  tracking=e.pointerType!=='touch'
  aim.x=e.clientX;aim.y=e.clientY
  hover=pick(aim.x,aim.y)
}
const touches=new Map()
const arrows=new Set()
let pointer=null,press
function blow(){
  press=null
  held=true
  soundLevel()
}
canvas.onpointerdown=e=>{
  closeEditor()
  if(e.button!==0)return
  canvas.setPointerCapture(e.pointerId)
  if(e.pointerType==='touch')touches.set(e.pointerId,{x:e.clientX,y:e.clientY})
  if(touches.size>1){
    held=tracking=false
    press=null
    soundLevel()
    pointer=null
    hover=tapped=0
    drive.reset()
    return
  }
  if(!e.isPrimary)return
  enableAudio()
  pointer=e.pointerId
  const lifted=byId.get(hover)
  point(e)
  // The enlarged portrait may cover a different seat underneath it.
  const face=lifted?.view
  if(face&&Math.hypot(aim.x-face.x,aim.y-face.y)<face.d*.49)hover=lifted.id
  tapped=0
  // Give a portrait tap a chance to finish without starting the motor.
  if(hover)press={id:hover,x:aim.x,y:aim.y,start:performance.now()}
  else blow()
}
canvas.onpointermove=e=>{
  const finger=touches.get(e.pointerId)
  if(finger&&touches.size>=2){
    travel((finger.x-e.clientX)/touches.size,(finger.y-e.clientY)/touches.size)
    finger.x=e.clientX;finger.y=e.clientY
  }else if(pointer===e.pointerId||e.pointerType==='mouse'&&!held){
    point(e)
    if(press&&Math.hypot(aim.x-press.x,aim.y-press.y)>9)blow()
  }
}
canvas.onpointerleave=()=>{tracking=false;if(!tapped)hover=0}
function stop(){
  held=false;pointer=press=null
  soundLevel()
  touches.clear();arrows.clear()
  drive.reset()
}
canvas.onpointerup=canvas.onlostpointercapture=canvas.onpointercancel=e=>{
  touches.delete(e.pointerId)
  if(pointer===e.pointerId){
    const tap=e.type==='pointerup'&&press
    held=false;pointer=press=null
    soundLevel()
    if(e.type==='pointercancel')drive.reset()
    if(tap){
      hover=tap.id
      tracking=false
      tapped=performance.now()+3400
      if(hover===myId)editMessage()
    }
  }
}
canvas.addEventListener('wheel',e=>{
  if(e.ctrlKey||e.metaKey)return
  e.preventDefault()
  if(!map||map.small)return
  closeEditor()
  const scale=e.deltaMode===1?16:e.deltaMode===2?H:1
  drive.reset()
  travel((e.deltaX||(e.shiftKey?e.deltaY:0))*scale,e.shiftKey?0:e.deltaY*scale)
},{passive:false})
function goHome(){
  stop()
  focusId=0
  if(sharedNumber())history.replaceState(null,'',location.pathname+location.search)
  returnTo(myId)
}
home.onclick=goHome
$('#you').onclick=editMessage
window.addEventListener('blur',stop)
document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()})
window.addEventListener('keydown',e=>{
  if(editor.contains(e.target)||!visible()||e.altKey||e.ctrlKey||e.metaKey||!map)return
  if(debug&&!e.shiftKey&&!e.isComposing&&/^[cfnm]$/i.test(e.key)){
    e.preventDefault()
    if(!e.repeat)debugKey(e.key.toLowerCase())
    return
  }
  if(e.code==='Home'){e.preventDefault();goHome();return}
  if(e.code.startsWith('Arrow')){
    e.preventDefault()
    if(!e.repeat){
      arrows.add(e.code)
      const nudge=Math.min(W,H)*.09
      travel(nudge*((e.code==='ArrowRight')-(e.code==='ArrowLeft')),
        nudge*((e.code==='ArrowDown')-(e.code==='ArrowUp')))
    }
    return
  }
  if(e.code==='Space'&&!e.target.closest('button')){
    e.preventDefault()
    if(!e.repeat){
      if(travelled)goHome()
      const a=byId.get(myId)
      aim=a?{x:a.x,y:a.y}:{x:fan.x,y:H*.22}
      enableAudio()
      blow()
    }
  }
})
window.addEventListener('keyup',e=>{
  arrows.delete(e.code)
  if(e.code==='Space')stop()
})
function advanceCamera(dt,blowing){
  if(map.small)return
  if(homePan){
    const t=clamp((performance.now()-homePan.start)/300,0,1)
    camera=map.center(myId)
    map.pan(camera,homePan.dx*(1-t)**3,homePan.dy*(1-t)**3)
    refreshHeads()
    if(t===1)homePan=null
    return
  }
  const {dx,dy}=drive.step(blowing&&pointer!==null?aim:null,W,H,dt,quietMotion.matches)
  const distance=dt*Math.min(W,H)*.8
  travel(dx+distance*(arrows.has('ArrowRight')-arrows.has('ArrowLeft')),
    dy+distance*(arrows.has('ArrowDown')-arrows.has('ArrowUp')))
}
function writeLines(selector,lines){
  $(selector).replaceChildren(...lines.map(text=>{
    const p=document.createElement('p')
    p.textContent=text
    return p
  }))
}
function notice(text){
  const el=$('#receipt')
  el.textContent=text
  el.hidden=false
}
$('.help').onclick=async()=>{
  stop()
  if(!base)return
  try{
    const response=await fetch(base+'help')
    if(!response.ok)throw Error()
    const help=await response.json()
    $('#help .office').textContent=help.office
    $('#formTitle').textContent=help.title
    $('.reference span').textContent=help.reference
    $('.reference span:last-child').textContent=help.label
    $('.fig').textContent=help.figure
    writeLines('#help .body',help.lines)
    $('#help .stamp').textContent=help.stamp
    $('#help .dismiss').textContent=help.dismiss
    placePreference()
    dialog.showModal()
    visibility()
  }catch{notice('Could not load help. Try again.')}
}
$('#help .dismiss').onclick=$('#help .close').onclick=()=>dialog.close()
for(const button of document.querySelectorAll('.share')){
  const label=button.querySelector('span')
  let timer
  button.onclick=async()=>{
    const link=debug?location.origin+'/?debug=1':location.origin+'/'+(previewCount?'?preview='+previewCount:'')+(myId?'#fan-'+myId:'')
    try{
      await navigator.clipboard.writeText(link)
      label.textContent='Link copied!'
      clearTimeout(timer)
      timer=setTimeout(()=>label.textContent=label.dataset.copy,3600)
    }catch{
      if(navigator.share){
        try{await navigator.share({title:document.title,url:link});return}
        catch(err){if(err.name==='AbortError')return}
      }
      window.prompt('Copy this link to share with others',link)
    }
  }
}
function cutout(img,x,y,w,a=0,pen=ink){
  if(!img)return
  const h=w*img.height/img.width
  pen.save()
  pen.translate(x,y);pen.rotate(a)
  pen.drawImage(img,-w/2,-h/2,w,h)
  pen.restore()
}
function drawOverlay(pen,id,x,y,d,{offset,scale,color,shapes,points,inner}){
  if(!offset)return
  pen.save()
  pen.translate(x+d*offset[0],y+d*offset[1])
  pen.scale(d*scale,d*scale)
  pen.fillStyle=color
  pen.strokeStyle='#352216';pen.lineWidth=.065
  pen.beginPath()
  for(const path of shapes){
    pen.moveTo(path[0],path[1])
    for(let i=2;i<path.length;i+=2)pen.lineTo(path[i],path[i+1])
    pen.closePath()
  }
  pen.fill();pen.stroke()
  pen.beginPath()
  for(let i=0;i<points*2;i++){
    const angle=Math.PI*i/points,r=i%2?inner:1
    pen.lineTo(r*Math.cos(angle),r*Math.sin(angle))
  }
  pen.closePath();pen.fill();pen.stroke()
  pen.fillStyle='#ffedb9'
  pen.beginPath();pen.arc(0,0,.73,0,Math.PI*2);pen.fill();pen.stroke()
  pen.fillStyle='#312017';pen.font='bold 0.62px Georgia'
  pen.textAlign='center';pen.textBaseline='middle'
  pen.fillText(String(id),0,.05,1.28)
  pen.restore()
}
// Tuck cutouts behind the fixed paper and motor as the camera passes.
// Use the physical position for hit testing even while a portrait is enlarged.
function clearance(a){
  const dx=Math.abs(a.x-fan.x),dy=a.y-fan.y
  let gap=Math.min(Math.hypot(dx,dy)-fan.d*.49,
    Math.max(dx-fan.d*.27,-dy,dy-fan.d*.85),
    Math.max(titleBox.left-a.x,a.x-titleBox.right,a.y-titleBox.bottom))
  for(const {box} of widgets){
    gap=Math.min(gap,Math.max(box.left-a.x,a.x-box.right,box.top-a.y,a.y-box.bottom))
  }
  return clamp((gap/a.d+.09)*2.1,0,1)
}
function drawHead(h,now,pen=ink){
  h.painted=false
  const {x,y,d}=h.view??h
  if(x<-d*.6||y<-d*.6||x>W+d*.6||y>H+d*.6)return
  if(pen===ink&&!h.room)return
  const pixels=Math.ceil(d*(pen===detail?zoomRatio:stageRatio*h.room))
  const face=portraits.get(h.id)
  if(!face)drawn.add(h.id)
  const sprite=now<movingUntil&&pen===ink?face?.image:large.pick(h.id,face?.image,pixels,now)
  if(!sprite)return
  if(h.arrival===null)h.arrival=now
  const arrival=clamp((now-(h.arrival??-2000))/680,0,1)
  const scale=(pen===detail?1:h.room)*(arrival<1?1-Math.pow(1-arrival,3)*Math.cos(arrival*9):1)
  if(!scale)return
  const side=h.homeX<W*.5?1:-1
  const wave=quietMotion.matches?0:Math.sin(Math.floor(now/85)*.12+h.id*3.1)
  const turn=h.skew*.41+wave*.054+(quietMotion.matches?0:h.angle)
  pen.save()
  pen.translate(x,y)
  pen.rotate(turn);pen.scale(side*scale,scale)
  paintPortrait(pen,sprite,d,face.flip)
  h.painted=true
  pen.restore()
  if(face.decoration&&scale>0){
    drawOverlay(pen,h.id,x,y,d*scale,face.decoration)
  }
}
function paintPortrait(pen,sprite,d,flip){
  const ratio=Math.min(d/sprite.width,d/sprite.height)
  const w=sprite.width*ratio,b=sprite.height*ratio
  if(flip)pen.scale(-1,1)
  pen.drawImage(sprite,-w/2,-b/2,w,b)
}
// Lift the selected face above the grille without moving the wind or crowd.
function showPortrait(a,now){
  portrait.hidden=!a
  if(!a)return
  const {x,y,d}=a.view??a
  const size=Math.ceil(Math.max(320,d)*1.6)
  const pixels=Math.ceil(size*zoomRatio)
  const ratio=pixels/size
  if(portrait.width!==pixels){
    portrait.width=portrait.height=pixels
    detail.imageSmoothingQuality='high'
  }
  if(portrait.style.width!==size+'px')portrait.style.width=size+'px'
  portrait.style.left=x-size/2+'px'
  portrait.style.top=y-size/2+'px'
  detail.setTransform(ratio,0,0,ratio,0,0)
  detail.clearRect(0,0,size,size)
  detail.translate(size/2-x,size/2-y)
  drawHead(a,now,detail)
}

// Short engraved curls and broad paper streamers.
function draught(wind,t){
  const s=Math.min(W,H)
  const length=Math.hypot(W,H)
  const time=quietMotion.matches?0:Math.floor(t*13)/13*wind.fan.flow.travel
  ink.save()
  ink.translate(wind.x,wind.y);ink.rotate(Math.atan2(wind.dy,wind.dx))
  ink.globalAlpha=Math.min(1,wind.gust*1.35)
  ink.lineCap='round'
  const curls=Math.round(7+wind.spread*17)
  for(let i=0;i<curls;i++){
    const u=(time*(.54+.31*noise(i))+noise(i+31))%1
    const x=u*length,sign=i%2?1:-1
    const lane=sign*(.08+noise(i+3)*.78)+Math.sin(time*8+i*12)*.07
    const y=windOffset(wind,x)+lane*windRadius(wind,x)
    const r=(.016+noise(i+83)*.035)*s*(.65+wind.spread)
    if(x<wind.fan.d*.26)continue
    ink.save()
    ink.translate(x,y);ink.rotate(wind.bend+lane*wind.spread);ink.scale(1,sign)
    for(let k=0;k<3;k++){
      ink.beginPath()
      ink.moveTo(-r*5,k*3)
      ink.bezierCurveTo(-3*r,-.6*r+k*3,-1.7*r,1.4*r+k*3,0,r+k*3)
      for(let j=0;j<=42;j++){
        const a=Math.PI/2-j*.23,rad=r*(1-j/46)+k*3
        ink.lineTo(Math.cos(a)*rad,Math.sin(a)*rad)
      }
      ink.strokeStyle=k===0?'#523d2d':'#fff4d2';ink.lineWidth=k===0?5:1.55
      ink.stroke()
      if(k===0){ink.strokeStyle='#ffefc7';ink.lineWidth=3.2;ink.stroke()}
    }
    ink.restore()
  }
  for(let i=0;i<9;i++){
    const progress=(time*.72+i*.37)%1,x=length*progress
    const y=windOffset(wind,x)+(noise(i+62)-.5)*1.6*windRadius(wind,x)
    ink.save();ink.translate(x,y);ink.rotate(time*5+i)
    const w=s*(.01+.017*noise(i+21))
    ink.fillStyle=['#a82d12','#ffe7a7','#382820'][i%3]
    ink.fillRect(-w/2,-w*.22,w,w*.44);ink.restore()
  }
  ink.restore()
}
const eyeMotion=cutoutMotion(),hatMotion=cutoutMotion()
function scenery(wind,dt,now){
  const space=W>H?Math.min(W*.185,H*.265):W*.31
  const eye=eyeMotion(wind,W*.826,H*(total===1?.44:.235),space*.78,dt)
  const hat=hatMotion(wind,W*.79,H*.756,space*.48,dt)
  cutout(artwork.eye,eye.x,eye.y,space*.78,eye.turn+(quietMotion.matches?0:Math.sin(now*.0018)*.16))
  cutout(artwork.hat,hat.x,hat.y,space*.48,hat.turn-.4)
}
function smoke(m,t){
  const time=quietMotion.matches?1:Math.floor(t*12)/12
  for(let i=0;i<7;i++){
    const u=(time*.54+i/7)%1,side=i%2?1:-1
    ink.save()
    ink.globalAlpha=Math.min(1,(1-u)*3)
    cutout(artwork.soot,m.x+side*m.d*u*.62,m.y-m.d*(.35+u*.85),m.d*(.11+.54*u),side*u*1.8)
    ink.restore()
  }
}
const letter=$('.letter'),presenter=$('#presenter'),dialog=$('#help'),editor=$('#editor')
const register=$('#roster'),assignment=$('#assignment')
const profile=$('#profile'),idle=$('#idle')
const inbox=$('#inbox'),mail=mailbox(visibility,command)
const visible=()=>!document.hidden&&!idle.open&&!dialog.open&&!register.open&&!assignment.open&&!profile.open&&!inbox.open
let registry,registerNames,collection
function handle(id){
  return '@'+(usernames.get(id)||defaultUsername(id))
}
function refreshRoster(){
  roster(base,myId,registry,id=>id===myId||!registerNames?handle(id):
    '@'+(registerNames[id]||defaultUsername(id)),id=>{
    if(id===myId){
      // Opening the editor goes home and clears any previous pointer.
      editMessage()
      pointAt(id)
    }else{
      focusId=id
      returnTo(id)
    }
  },collection)
}
$('#count').onclick=()=>openRegister()
async function openRegister(showModels=false){
  refreshRoster()
  register.showModal()
  visibility()
  await loadRegister()
  if(showModels&&register.open)$('#roster [data-model]')?.scrollIntoView({block:'start'})
}
async function loadRegister(){
  const path=base
  try{
    const route=debug?'roster/'+(allModels?'all':discoveredModels):'roster'
    const response=await fetch(path+route)
    if(!response.ok)return
    const {usernames:names,collection:cards}=await response.json()
    if(register.open&&base===path){
      registerNames=names
      collection=cards
      refreshRoster()
    }
  }catch{/* The streamed slots are still usable offline. */}
}
register.addEventListener('close',()=>{registerNames=collection=undefined;visibility()})
assignment.addEventListener('close',()=>{
  command('acknowledge')
  goHome()
  visibility()
})
function updateOwner(state){
  myId=state.id||0
  $('.share').setAttribute('aria-description',myId?'Share your face':'Share the game')
  applicationState(base,channel,state.allocation)
  if(myId)present(myId,state.allocation?.letter,visible,()=>{
    visibility()
    if(sound&&ctx)facePop(ctx)
  })
}
let connection,channel,queue=Promise.resolve(),presenterTimer,retrySync,view=0
// Serialize visibility, display receipts and motor transitions for this tab.
function command(action){
  const current=channel
  if(!current)return
  queue=queue.then(async()=>{
    if(channel!==current)return
    const response=await fetch(base+action,{
      method:'POST',headers:{'X-Play':current},keepalive:true,signal:AbortSignal.timeout(5000)
    })
    if(!response.ok)throw Error()
    if(response.status===200&&channel===current)return response.json()
  }).catch(()=>{
    if(channel===current){
      stop()
      notice('Lost contact with the machine. Reconnecting…')
      // A missed display receipt must not stall a banner or transition forever.
      clearTimeout(retrySync)
      retrySync=setTimeout(()=>{
        if(channel===current)visibility()
      },1500)
    }
  })
  return queue
}
function shown(ticket){
  // Allow a visible frame to paint before acknowledging the timeline.
  const current=channel,frame=view
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
    if(visible()&&current===channel&&frame===view)command('shown/'+ticket)
  }))
}
function showPhrase(state){
  flight?.cancel()
  landing?.cancel()
  flight=landing=null
  peeling=false
  bannerId=state.bannerId
  banner.classList.remove('bending')
  banner.textContent=state.phrase
  measurePhrase()
  shown(bannerId)
}
function replacePhrase(next,side=1,dx=0){
  if(!visible())return
  if(quietMotion.matches||flight||landing)return showPhrase(next)
  // Keep the old printing until the entire tilted strip has left the stage.
  const drift=dx*W*.42+side*phrase.halfW*.35
  const rise=phrase.y+phrase.halfW+phrase.halfH*2
  flight=banner.animate([
    {transform:'rotate(-2.3deg)'},
    {transform:'translate('+drift*.22+'px,'+(-rise*.24)+'px) rotate('+(-side*13)+'deg) rotateX(42deg)',offset:.45},
    {transform:'translate('+drift+'px,'+(-rise)+'px) rotate('+(-side*34)+'deg) rotateX(-54deg)'}
  ],{duration:420,easing:'ease-in',fill:'forwards'})
  flight.onfinish=()=>{
    showPhrase(next)
    landing=banner.animate([
      {transform:'translateY(-1.6em) rotate(5deg) scale(1.23)',opacity:0},
      {transform:'translateY(.12em) rotate(-3.4deg) scale(.98)',opacity:1,offset:.60},
      {transform:'translateY(-.05em) rotate(-1.9deg) scale(1.01)',offset:.82},
      {transform:'rotate(-2.3deg)'}
    ],{duration:310,easing:'ease-out'})
    landing.onfinish=()=>{landing=null}
  }
}
function pauseTransition(){
  // Keep the marker in place until the server sends the remaining time on resume.
  fan.timelinePaused=true
  // Clearing the notice must not cut off the arrival tone.
  markerSound.stopPulse()
  presenterSound.stop()
  clearTimeout(presenterTimer)
  $('#presenter img').onload=$('#presenter img').onerror=null
  presenter.hidden=true
}
function clearTransition(){
  pauseTransition()
  // The new fan can start immediately while the last puff fades on the notice.
  if(!arrivalEffect)letter.hidden=true
  fan.busy=0
  fan.ticket=undefined
  fan.el.style.filter=''
}
const speaker=$('#presenter button'),caption=$('#presenter-tip')
// The first reading is automatic. Keep the line available for the rest of the visit.
presenter.onpointerenter=e=>{if(e.pointerType!=='touch')caption.hidden=false}
presenter.onpointerleave=e=>{
  if(e.pointerType!=='touch'&&!speaker.matches(':focus-visible'))caption.hidden=true
}
speaker.onfocus=()=>{if(speaker.matches(':focus-visible'))caption.hidden=false}
speaker.onblur=()=>{if(!presenter.matches(':hover'))caption.hidden=true}
speaker.onclick=e=>caption.hidden=e.pointerType==='mouse'?false:!caption.hidden
window.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&!presenter.hidden)caption.hidden=true
  if(e.key==='Escape'&&!fanTip.hidden)tipDismissed=true
})
function showPresenter(event,ticket){
  const image=$('#presenter img')
  const fileButton=$('#presenter-file')
  fileButton.hidden=!event.profile
  fileButton.onclick=()=>{
    presenterFile({...event.profile,label:event.label},$('#presenter img').currentSrc)
    profile.addEventListener('close',visibility,{once:true})
    visibility()
  }
  const {duration,elapsed}=event
  presenter.classList.toggle('left',event.left)
  presenter.classList.toggle('flip',Boolean(event.flip))
  presenter.style.setProperty('--offset',-elapsed+'ms')
  presenter.style.setProperty('--duration',duration+'ms')
  caption.hidden=false
  caption.textContent=event.caption
  image.alt=event.alt
  image.dataset.motion=event.motion??0
  image.onload=()=>{
    if(!visible()||fan.ticket!==ticket)return
    image.onload=null
    presenter.hidden=false
    presenterSound.play(sound?ctx:null,event)
    shown(event.ticket)
    presenterTimer=setTimeout(()=>presenter.hidden=true,Math.max(1,duration-elapsed))
  }
  function load(){
    loadFanArt(image,event.image,()=>{
      if(visible()&&fan.ticket===ticket)presenterTimer=setTimeout(load,1500)
    })
  }
  load()
}
const marker=$('.marker'),scaleLabels=$('.timeline ol')
let milestones=[],puffs=[]
function configurePanel({label,steps,sprite,layout}){
  milestones=steps.map(text=>{
    const item=document.createElement('li')
    item.textContent=text
    return item
  })
  scaleLabels.setAttribute('aria-label',label)
  scaleLabels.replaceChildren(...milestones)
  fan.milestone=-1
  marker.replaceChildren()
  marker.removeAttribute('style')
  const set=(key,value)=>marker.style.setProperty('--'+key,value)
  set('sprite','url("'+new URL(sprite,location.origin).href+'")')
  set('w',(layout?.width??2)+'em')
  set('h',(layout?.height??2)+'em')
  puffs=[]
  if(!layout)return
  set('mask','polygon('+layout.mask.map(([x,y])=>x+'% '+y+'%').join(',')+')')
  set('diameter',layout.diameter+'em')
  set('crop',layout.crop.map(v=>-v+'em').join(' '))
  for(const [x,y,factor] of layout.parts){
    const part=document.createElement('i')
    part.style.setProperty('--factor',factor)
    part.style.left=x+'em'
    part.style.top=y+'em'
    marker.append(part)
  }
  set('x',layout.origin[0]+'em')
  set('y',layout.origin[1]+'em')
  puffs=Array.from({length:3},()=>{
    const img=new Image()
    img.crossOrigin='anonymous'
    img.src=new URL('./art/soot.webp',import.meta.url).href
    marker.append(img)
    return img
  })
}
let arrivalEffect
function markerArrives(){
  const first=markerSound.arrive(sound&&visible()?ctx:null,fan.ticket)
  if(!first||quietMotion.matches)return
  // Reuse a particle for the final pulse.
  arrivalEffect=puffs[0].animate([
    {transform:'translate(0,-.08em) scale(.3)',opacity:.55},
    {transform:'translate(-.48em,-.53em) scale(1.65)',opacity:1,offset:.24},
    {transform:'translate(-.9em,-.8em) scale(2.2)',opacity:.8,offset:.58},
    {transform:'translate(-1.48em,-1.05em) scale(2.7)',opacity:0}
  ],toneMs)
  arrivalEffect.onfinish=()=>{
    arrivalEffect=null
    if(!fan.busy)letter.hidden=true
  }
}
let trackWidth=0
new ResizeObserver(([entry])=>{
  trackWidth=entry.contentRect.width
}).observe(marker.parentElement)
function timelineProgress(remaining){
  const progress=clamp(1-remaining/fan.spanMs,0,1)
  const stop=Math.floor(progress*(milestones.length-1))
  if(fan.milestone!==stop){
    fan.milestone=stop
    for(const [i,mark] of milestones.entries()){
      mark.classList.toggle('passed',i<=stop)
      if(i===stop)mark.setAttribute('aria-current','step')
      else mark.removeAttribute('aria-current')
    }
  }
  const position=quietMotion.matches?stop/(milestones.length-1):progress
  marker.style.left=position*100+'%'
  if(!puffs.length)return
  const trackInRadii=2*trackWidth/Math.max(1,marker.querySelector('i').offsetWidth)
  const motion=markerMotion(quietMotion.matches?0:progress,fan.spanMs,trackInRadii)
  if(!remaining)markerArrives()
  else if(quietMotion.matches)markerSound.stopPulse()
  else if(motion.beat!==null)markerSound.play(sound&&visible()?ctx:null,fan.ticket,motion.beat)
  marker.style.setProperty('--roll',motion.angle+'rad')
  marker.style.setProperty('--bounce',motion.bounce+'em')
  marker.style.setProperty('--pitch',motion.pitch+'rad')
  puffs.forEach((image,i)=>{
    const puff=motion.puffs[i]
    image.style.opacity=puff?.opacity??0
    if(puff)image.style.transform=`translate(${puff.x}em,${puff.y}em) scale(${puff.scale})`
  })
}
function showTransition({ticket,effect,note,event,wait,spanMs}){
  fan.effect=effect
  if(effect)loadPicture('soot')
  if(ticket!==fan.ticket&&arrivalEffect){
    arrivalEffect.cancel()
    arrivalEffect=null
    letter.hidden=true
  }
  pauseTransition()
  fan.ticket=ticket
  fan.busy=note?performance.now()+wait:Infinity
  fan.timelinePaused=false
  fan.spanMs=spanMs
  stop()
  speed=gust=0
  soundLevel()
  fan.el.style.filter='grayscale(.74)'
  if(!note){
    letter.hidden=true
    return
  }
  configurePanel(note)
  $('.letterhead').textContent=note.heading
  $('.letter .body').replaceChildren(...letterParagraphs(note))
  if(!visible())return
  letter.hidden=false
  shown(ticket)
  if(event)showPresenter(event,ticket)
}
function syncFan({model,transition},opening=false){
  // Wait for the post-resume sync to start a presenter visit, or it cuts off the voice cue.
  if(transition)showTransition(opening?{...transition,event:undefined}:transition)
  else clearTransition()
  if(fan.model?.src!==model.src||fan.model.rpm!==model.rpm||fan.model.displayName!==model.displayName){
    fitModel(model)
    if(map)positionFan()
  }
}
function visibility(opening){
  view++
  clearTimeout(retrySync)
  const playing=visible()
  if(!playing){
    stop()
    speed=gust=0
    soundLevel()
    pauseTransition()
    clearTimeout(listenTimer)
  }
  connection?.playback(playing,opening===true)
}
document.addEventListener('visibilitychange',visibility)
dialog.addEventListener('close',visibility)

const messages=new Map(),usernames=new Map(),idleSpeaker=chatter()
const bubble=$('#bubble'),input=$('#message'),feedback=$('#save-state')
const username=$('#username'),nameState=$('#name-state'),signature=$('#signature')
let writer,nameWriter
function setUsername(id,name){
  if(name)usernames.set(id,name)
  else usernames.delete(id)
  if(registerNames)registerNames[id]=name
  if(register.open)refreshRoster()
}
let listening='',listenTimer,listenPending=false,echoUntil=0
// Subscribe once the visible seats settle, never once per frame or per face.
function listenNearby(){
  if(preview||listenPending||!channel||!visible())return
  clearTimeout(listenTimer)
  listenTimer=setTimeout(async()=>{
    const ids=[...byId.keys()].join(',')
    if(!channel||!visible()||!ids||ids===listening)return
    const current=channel
    listenPending=true
    try{
      const response=await fetch(base+'nearby',{
        method:'POST',headers:{'X-Play':current},body:ids,signal:AbortSignal.timeout(5000)
      })
      if(response.ok&&current===channel)listening=ids
    }catch{/* Retry the current neighbourhood after a connection loss. */}
    finally{
      listenPending=false
      if(current!==channel||ids!==[...byId.keys()].join(','))listenNearby()
      else if(listening!==ids)listenTimer=setTimeout(listenNearby,2000)
    }
  },160)
}
function showSpeech(indicated,now){
  if(!editor.hidden){
    const owner=byId.get(myId)
    if(owner)placeBubble(owner.view??owner)
    return
  }
  const busy=held||!visible()||now<movingUntil||!letter.hidden||!presenter.hidden
  const direct=indicated||(now<echoUntil?myId:0)
  const random=idleSpeaker(now,heads,messages,W,H,busy||direct||quietMotion.matches)
  const id=direct||random,a=byId.get(id)
  const text=(id===myId?writer?.pendingText:null)??messages.get(id)
  const face=a?.view??a
  if(busy||!text||!a?.painted||a.room<.4||face.x<0||face.x>W||face.y<0||face.y>H){
    bubble.hidden=true
    return
  }
  if(bubble.firstElementChild.textContent!==text)bubble.firstElementChild.textContent=text
  const byline=handle(id)
  if(signature.textContent!==byline)signature.textContent=byline
  bubble.hidden=false
  placeBubble(face)
}
function placeBubble(face){
  const viewport=editor.hidden?null:window.visualViewport
  const offset=viewport?.offsetTop??0
  // The editing view has already reserved space above the owner's head.
  const {left,top,below,tail}=bubblePosition({...face,y:face.y-offset},W,viewport?.height??H,
    bubble.offsetWidth,bubble.offsetHeight,editor.hidden?widgets[0].box.bottom:0)
  bubble.classList.toggle('below',below)
  bubble.style.setProperty('--tail',tail+'px')
  bubble.style.left=left+'px'
  bubble.style.top=(top+offset)+'px'
}
let feedbackTimer
function showFeedback(status=''){
  clearTimeout(feedbackTimer)
  feedback.textContent=status||(preview?'Preview only':'')
  if(status==='Saved'||status==='Removed')feedbackTimer=setTimeout(()=>showFeedback(),1600)
}
async function saveField(field,text){
  if(preview)return 204
  const response=await fetch(base+field,{
    method:'POST',headers:{'X-Play':channel},body:text,keepalive:true,signal:AbortSignal.timeout(5000)
  })
  return response.status
}
function messageWriter(id){
  return autosave(text=>saveField('message',text),(status,text)=>{
    if(text!==undefined){
      messages.set(id,text)
      if(writer.draft!==text)return
      if(editor.hidden&&text)echoUntil=performance.now()+3600
    }
    if(!editor.hidden)showFeedback(preview?'Preview only':status)
    else if(status==='Not saved')notice('Message not saved. Reopen the bubble to retry.')
  })
}
function updateDraft(composing=false){
  const length=[...input.value.normalize('NFC').trim()].length
  const text=messageText(input.value)
  $('#length').textContent=length+'/'+messageLimit
  showFeedback(length>messageLimit?'Too long':text===null?'One line only':'')
  writer.edit(composing?null:text)
}
input.oninput=e=>updateDraft(e.isComposing)
input.oncompositionend=()=>updateDraft()
function usernameWriter(id){
  return autosave(name=>saveField('username',name),(status,name)=>{
    if(name!==undefined){
      setUsername(id,name)
      if(nameWriter.draft!==name)return
    }
    const error=status==='Not saved'||status==='Name taken'
    if(status==='Name taken')username.setAttribute('aria-invalid','true')
    if(error&&editor.hidden)notice(status==='Name taken'?'Username taken. Try another.':'Username not saved. Reopen the bubble to retry.')
    else if(!editor.hidden)nameState.textContent=error||status==='Saving…'?status:''
  })
}
function updateUsername(composing=false){
  if(!composing&&username.value.startsWith('@'))username.setRangeText('',0,1,'preserve')
  const name=usernameText(username.value,myId)
  username.setAttribute('aria-invalid',String(name===null))
  nameState.textContent=name!==null?'':username.value.trim().length>usernameLimit?
    'Max '+usernameLimit+' characters':numberedUsername(username.value.trim().replace(/^@/,''))?'Reserved fan number':'Use letters, numbers or _'
  nameWriter.edit(composing?null:name)
}
username.oninput=e=>updateUsername(e.isComposing)
username.oncompositionend=()=>updateUsername()
username.onfocus=()=>username.select()
function closeEditor(){
  if(editor.contains(document.activeElement))document.activeElement.blur()
}
editor.onkeydown=e=>{
  if(!e.isComposing&&(e.key==='Enter'||e.key==='Escape')){
    e.preventDefault()
    if(e.key==='Enter'&&username.getAttribute('aria-invalid')==='true'){
      username.focus({preventScroll:true})
      return
    }
    closeEditor()
  }
}
editor.onpointerdown=e=>{
  if(e.target.closest('.byline')&&e.target!==username){
    e.preventDefault()
    username.focus({preventScroll:true})
  }else if(e.target!==input&&e.target!==username)e.preventDefault()
}
function editMessage(){
  if(!myId||!map)return
  const from=camera
  goHome()
  const owner=byId.get(myId)
  if(!owner)return
  delete owner.arrival
  if(!quietMotion.matches){
    // Ease the last part of long journeys without fetching every seat in between.
    const {dx,dy}=map.distance(camera,from)
    const scale=Math.max(1,Math.abs(dx)/(W*.2),Math.abs(dy)/(H*.2))
    if(dx||dy)homePan={dx:dx/scale,dy:dy/scale,start:performance.now()}
  }
  writer??=messageWriter(myId)
  nameWriter??=usernameWriter(myId)
  if(nameWriter.draft!==null)$('#receipt').hidden=true
  username.placeholder=defaultUsername(myId)
  username.value=nameWriter.draft??(usernames.get(myId)||username.placeholder)
  username.removeAttribute('aria-invalid')
  nameState.textContent=''
  input.value=writer.draft??messages.get(myId)??''
  $('#length').textContent=[...input.value].length+'/'+messageLimit
  showFeedback()
  $('#you').setAttribute('aria-expanded','true')
  bubble.firstElementChild.hidden=true
  bubble.classList.add('editing')
  bubble.hidden=editor.hidden=false
  placeBubble(owner)
  // Focus within the original tap so mobile keyboards open immediately.
  input.focus({preventScroll:true})
  input.setSelectionRange(input.value.length,input.value.length)
}
editor.addEventListener('focusout',e=>{
  if(editor.contains(e.relatedTarget))return
  editor.hidden=true
  bubble.classList.remove('editing')
  bubble.firstElementChild.hidden=false
  $('#you').setAttribute('aria-expanded','false')
  if(homePan)returnTo(myId)
  flushEdits()
  const now=performance.now()
  echoUntil=now+2600
  showSpeech(myId,now)
})
function flushEdits(){writer?.flush();nameWriter?.flush()}
window.addEventListener('pagehide',flushEdits)
document.addEventListener('visibilitychange',()=>{if(document.hidden)flushEdits()})

function replaceFan(model){
  stop()
  // The ready event can beat the animation's last frame.
  if(!letter.hidden&&!fan.timelinePaused)timelineProgress(0)
  clearTransition()
  fitModel(model)
  positionFan()
  if(!quietMotion.matches)fan.el.animate([{translate:'0 -100vh',rotate:'11deg'},{translate:'0 0',rotate:'0deg'}],{duration:480,easing:'steps(8)'})
}
let heading=0
function animate(now){
  const elapsed=Math.max(0,(now-last)/1000)
  const dt=Math.min(.066,elapsed)
  last=now
  if(!map||idle.open){requestAnimationFrame(animate);return}
  drawn.clear()
  ink.clearRect(0,0,W,H)
  if(fan.busy){
    const remaining=Math.max(0,fan.busy-now)
    if(!letter.hidden&&!fan.timelinePaused)timelineProgress(remaining)
    if(fan.effect)smoke(fan,now/1000)
  }
  if(press&&now-press.start>=180)blow()
  const blowing=held&&!fan.busy&&visible()
  if(speed!==Number(blowing)){speed=Number(blowing);soundLevel();command(blowing?'start':'stop')}
  gust+=(speed-gust)*(1-Math.exp(-dt*(speed?fan.flow.attack:fan.flow.release)))
  if(blowing){
    const x=aim.x-fan.x,y=aim.y-fan.y
    if(Math.hypot(x,y)>12)heading=Math.atan2(y,x)
    else heading=now*.0026
  }
  advanceCamera(dt,blowing&&!fan.busy)
  const swept=dt*(blowing?runningDegreesPerSecond(fan.model):92)
  if(!fan.busy&&!quietMotion.matches){
    fan.angle+=swept
    fan.rotor.style.transform='rotate('+fan.angle+'deg)'
  }
  const wind=!fan.busy&&gust>.03?fanWind(fan,heading,gust,swept,quietMotion.matches):null
  blowBackdrop(wind,dt,now)
  flutter(wind,now)
  blowPhrase(blowing?wind:null,dt,now)
  flutterControls(quietMotion.matches?null:wind,now)
  if(wind)draught(wind,now/1000)
  if(heads.length<=2)scenery(wind,dt,now)
  for(const a of heads)a.d+=(a.targetD-a.d)*Math.min(1,dt*9)
  if(!quietMotion.matches||wind){
    const steps=Math.ceil(dt*90)
    for(let i=0;i<steps;i++)move(heads,W,H,wind,dt/steps,now/1000,flight?null:phrase)
  }else for(const a of heads){
    a.x=a.homeX;a.y=a.homeY
    if(!flight)pushFromPhrase(a,phrase,false)
  }
  for(const a of heads)a.room=clearance(a)
  if(tapped&&now>tapped){tapped=0;hover=0}
  if(tracking&&!held&&now>=movingUntil)hover=pick(aim.x,aim.y)
  updateFanTip()
  const selected=!editor.hidden?myId:held?0:hover
  // The cutouts pass behind the appliance. Keep the grille transparent
  // to the sky without making faces on either side look translucent.
  ink.save()
  ink.beginPath()
  ink.rect(0,0,W,H)
  ink.moveTo(fan.x+fan.d*.486,fan.y)
  ink.arc(fan.x,fan.y,fan.d*.486,0,Math.PI*2)
  ink.clip('evenodd')
  const ease=quietMotion.matches?1:1-Math.exp(-dt*20)
  for(const a of heads){
    const target=Number(a.id===selected)
    if(target||a.zoom){
      a.zoom=(a.zoom||0)*(1-ease)+target*ease
      if(Math.abs(target-a.zoom)<.005)a.zoom=target
    }
    a.view=a.zoom?magnify(a,W,H,a.zoom):null
    if(!editor.hidden&&a.id===myId&&a.view){
      // Keep the owner and caret above an on-screen keyboard.
      const viewport=window.visualViewport
      const top=viewport?.offsetTop??0,bottom=top+(viewport?.height??H)
      const available=bottom-top
      const toolbar=Math.max(0,widgets[0].box.bottom-top)
      const gap=bubble.offsetHeight+32+Math.min(toolbar,Math.max(0,available-bubble.offsetHeight-190))
      a.view.d=Math.min(a.view.d,Math.max(56,bottom-top-gap-36))
      const half=a.view.d/2
      a.view.y=clamp(a.view.y,top+gap+half,bottom-half-32)
    }
    if(a.id!==myId&&a.id!==selected)drawHead(a,now)
  }
  const mine=byId.get(myId)
  if(mine&&selected!==myId)drawHead(mine,now)
  ink.restore()
  showPortrait(byId.get(selected),now)
  if(drawn.size&&pending<4&&!document.hidden){
    requestPortraits(portraitRequests(drawn,portraits,[selected,focusId,myId],4-pending))
  }
  large.trim(now)
  const focus=byId.get(focusId)
  if(focus?.painted&&now<pointingUntil&&!held){
    const a=focus.view??focus
    const width=clamp(a.d*.72,48,W*.18)
    const nudge=quietMotion.matches?0:Math.sin(Math.floor(now/85)*.65)*width*.08
    ink.save()
    ink.translate(a.x,a.y)
    if(a.x<W/2)ink.scale(-1,1)
    cutout(artwork.hand,-a.d*.41-width*.5+nudge,width*.12,width,.17)
    ink.restore()
  }
  badge($('#you'),myId)
  homeIndicator(mine)
  const indicated=selected||(now<pointingUntil&&!held?focusId:0)
  badge($('#other'),indicated!==myId?indicated:0)
  showSpeech(indicated,now)
  requestAnimationFrame(animate)
}
function setInterface(state){
  const {office,stamp,dismiss,share}=state.ui
  for(const node of document.querySelectorAll('dialog:not(#help) .office'))node.textContent=office
  $('#roster .stamp').textContent=stamp
  $('#roster .dismiss').textContent=dismiss
  const label=$('.recruit .share span')
  label.textContent=label.dataset.copy=share
  $('.recruit>span').textContent=state.registryNotice??''
}

// Debug pages never create a view, open the event stream, or acquire a
// control channel. The counters and preview edits belong to this page only.
async function debugData(route){
  const response=await fetch('/events/debug/'+route,{credentials:'omit',signal:AbortSignal.timeout(10000)})
  if(!response.ok)throw Error()
  return response.json()
}
async function startDebug(){
  try{
    const state=await debugData('start')
    base='/events/debug/'
    myId=1
    registry={size:state.size,ids:[1]}
    setInterface(state)
    $('#mail').hidden=true
    banner.textContent='Debug · C add character · N next fan · F all faces · M all models'
    fitModel(state.model)
    population(1)
    requestAnimationFrame(animate)
  }catch{notice('Could not start debug mode. Reload to try again.')}
}
function debugKey(key){
  if(key==='n'){
    queue=queue.then(async()=>{
      const {number,model}=await debugData('next/'+modelNumber)
      modelNumber=number
      discoveredModels=Math.max(discoveredModels,number)
      $('#receipt').hidden=true
      replaceFan(model)
    }).catch(()=>notice('Could not load the next fan. Press N to retry.'))
    return
  }
  if(key==='m'){
    allModels=!allModels
    openRegister(true)
    return
  }
  if(key==='c'&&total===registry.size)return
  const count=key==='c'?total+1:total===registry.size?1:registry.size
  registry.ids=Array.from({length:count},(_,i)=>i+1)
  population(count)
  if(key==='c'){
    focusId=count
    returnTo(count)
  }else goHome()
}
function start(){
  loadPicture('eye')
  loadPicture('hat')
  if(focusId)loadPicture('hand')
  if(debug)return startDebug()
  const query=new URLSearchParams()
  if(previewCount){
    query.set('preview',previewCount)
    if(params.has('model'))query.set('model',params.get('model'))
  }
  let storage
  try{storage=window.sessionStorage}catch{/* Disabled by the browser. */}
  const tab=previewCount?null:streamView(performance.getEntriesByType('navigation')[0]?.type==='reload',storage)
  const resume=$('#idle button'),status=$('#idle p'),pausedText=status.textContent
  connection=viewConnection(ready=>join(tab?tab.url():'/events?'+query,state=>{
    tab?.remember(state.viewId)
    ready()
    if(idle.open)idle.close()
  }),()=>{
    // A proxy can delay socket close. End only this tab's hosted lease so
    // the server also exits its loop at the next pulse in that case.
    if(channel&&batchEnabled){
      fetch(base+'close',{method:'POST',headers:{'X-Play':channel},keepalive:true,
        signal:AbortSignal.timeout(5000)}).catch(()=>{})
    }
    channel=undefined
    clearTimeout(listenTimer)
    clearTimeout(retrySync)
  },{
    command,nearby:listenNearby,
    exhausted(){
      if(!idle.open)return notice('Unable to join. Please try again later.')
      status.textContent='Unable to reconnect. Try again.'
      resume.disabled=false
    },
    idle:tab&&{
      busy:()=>held||pointer!==null||touches.size||arrows.size||!editor.hidden||applying()||
        (visible()&&(fan.busy||!presenter.hidden)),
      pause(){
        stop()
        status.textContent=pausedText
        resume.disabled=false
        if(!idle.open)idle.showModal()
      }
    }
  })
  if(tab){
    for(const type of ['pointerdown','pointermove','pointerup','wheel','keydown','keyup','input','click'])
      document.addEventListener(type,connection.activity,{capture:true,passive:true})
    resume.onclick=()=>{
      resume.disabled=true
      status.textContent='Reconnecting…'
      connection.resume()
    }
    idle.oncancel=event=>{event.preventDefault();resume.click()}
  }
  const syncConnection=()=>connection.visibility(document.hidden)
  document.addEventListener('visibilitychange',syncConnection)
  window.addEventListener('pagehide',connection.leave)
  window.addEventListener('pageshow',syncConnection)
  syncConnection()
  requestAnimationFrame(animate)
}
function join(url,ready){
  const stream=new EventSource(url)
  stream.onerror=()=>{
    notice('Reconnecting to the crowd…')
  }
  stream.addEventListener('session',event=>{
    const state=JSON.parse(event.data)
    ready(state)
    $('#receipt').hidden=true
    if(state.id!==myId){
      writer?.dispose()
      nameWriter?.dispose()
      writer=nameWriter=null
      closeEditor()
    }
    channel=state.channel
    batchEnabled=state.portraitBatch===4
    if(!preview){
      messages.clear()
      messages.set(state.id,state.message)
      usernames.clear()
      if(state.username)usernames.set(state.id,state.username)
      listening=''
    }
    const path='/events/'+state.sid+'/'
    if(base!==path){
      base=path
      myId=state.id
      total=0
      map=null
      byId.clear()
      retainPortraits(portraits,byId,0)
      large.clear()
    }
    syncFan(state,true)
    updateOwner(state)
    setInterface(state)
    registry=state.roster
    if(register.open){
      registerNames=collection=undefined
      refreshRoster()
      loadRegister()
    }
    mail.sync(base,state)
    visibility(true)
  })
  stream.addEventListener('mailbox',event=>mail.advance(JSON.parse(event.data)))
  stream.addEventListener('roster',event=>{
    registry=JSON.parse(event.data)
    if(register.open)refreshRoster()
  })
  stream.addEventListener('blown',event=>progress(Number(event.data)))
  stream.addEventListener('ownership',event=>{
    const state=JSON.parse(event.data)
    updateOwner(state)
    population(state.total)
    if(myId)goHome()
  })
  stream.addEventListener('nearby',event=>{
    const own=messages.get(myId),name=usernames.get(myId)
    messages.clear()
    usernames.clear()
    messages.set(myId,own)
    if(name)usernames.set(myId,name)
    for(const {id,text,username} of JSON.parse(event.data)){
      if(id===myId)continue
      messages.set(id,text)
      if(username)usernames.set(id,username)
    }
  })
  stream.addEventListener('speech',event=>{
    const {id,text,username}=JSON.parse(event.data)
    messages.set(id,text)
    setUsername(id,username)
  })
  stream.addEventListener('sync',event=>{
    if(!visible())return
    const state=JSON.parse(event.data)
    $('#receipt').hidden=true
    updateOwner(state)
    mail.sync(base,state)
    showPhrase(state)
    syncFan(state)
    if(!state.transition&&speed)command('start')
  })
  stream.addEventListener('transition',event=>{
    if(visible())showTransition(JSON.parse(event.data))
  })
  stream.addEventListener('ready',event=>{
    if(visible())replaceFan(JSON.parse(event.data))
  })
  stream.addEventListener('phrase',event=>replacePhrase(JSON.parse(event.data)))
  stream.onmessage=event=>population(Number(event.data))
  return stream
}
start()
