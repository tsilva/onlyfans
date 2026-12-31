import {arrange,appliance,fanBounds,portraitLimit,clamp,noise,seat,fanAt,viewGrid,grid} from './layout.mjs'

import {readPortraits,decodePortrait,pixelRatio} from './resolution.mjs'

export {seat,fanAt}
const wrap=(n,size)=>n-size*Math.floor(n/size)
const nearest=(n,size)=>wrap(n+size/2,size)-size/2
const offsetX=id=>(noise(id+20)-.5)*.24
const offsetY=id=>(noise(id+40)-.5)*.24

export function world(w,h,total,fan,blocks){
  const {small,side,cols,rows,normalize,center}=grid(total,viewGrid(w,h))
  const slots=small?arrange(w,h,total,fan,blocks):null
  const sx=small?w:w/cols
  const sy=small?h:h/rows
  const size=Math.min(sx,sy)
  function pan(camera,dx,dy){
    if(small||(!dx&&!dy))return false
    camera.x=normalize(camera.x+dx/sx)
    camera.y=normalize(camera.y+dy/sy)
    return true
  }
  function visible(camera,margin=1){
    if(small)return slots.map(({x,y,d},i)=>({id:i+1,x,y,d}))
    const result=[]
    const rx=Math.min(side/2,w/(2*sx)+margin)
    const ry=Math.min(side/2,h/(2*sy)+margin)
    for(let row=Math.ceil(camera.y-ry);row<camera.y+ry;row++){
      for(let col=Math.ceil(camera.x-rx);col<camera.x+rx;col++){
        const id=fanAt(normalize(col),normalize(row))
        if(id>total)continue
        const x=w/2+(col-camera.x+offsetX(id))*sx
        const y=h/2+(row-camera.y+offsetY(id))*sy
        const d=size*(.81+.16*noise(id+12))
        result.push({id,x,y,d})
      }
    }
    return result
  }
  function distance(from,to){
    return {dx:nearest(to.x-from.x,side)*sx,dy:nearest(to.y-from.y,side)*sy}
  }
  // Locate a distant seat even when it is outside the simulated neighbourhood.
  function position(camera,id){
    if(small)return visible(camera)[id-1]
    const {dx,dy}=distance(camera,seat(id))
    return {x:w/2+dx+offsetX(id)*sx,y:h/2+dy+offsetY(id)*sy}
  }
  return {center,pan,visible,distance,position,sx,sy,small}
}

export function edgeArrow({x,y},w,h){
  if(y<0)return x<0?'↖':x>w?'↗':'↑'
  if(y>h)return x<0?'↙':x>w?'↘':'↓'
  return x<0?'←':x>w?'→':''
}

export function edgePosition(point,w,h,width,height,widgets){
  // Leave room for the tilt and shadow of the paper tab.
  const dx=width/2+10,dy=height/2+width*.04+8
  const x=clamp(point.x,dx,w-dx)
  let y=clamp(point.y,dy,h-dy)
  for(const {box} of widgets){
    if(x+dx>box.left&&x-dx<box.right&&y-dy<box.bottom)y=Math.min(h-dy,box.bottom+dy)
  }
  return {x,y}
}

// Measure depth inside the edge band independently on each axis. A pass
// through the band shouldn't start a journey. Release lets velocity decay.
export function edgeDrive(){
  let dwell=0,vx=0,vy=0
  function reset(){dwell=vx=vy=0}
  function step(aim,w,h,dt,reduced=false){
    const band=clamp(Math.min(w,h)*.15,44,138)
    const depth=(p,length)=>clamp((p-length+band)/band,0,1)-clamp((band-p)/band,0,1)
    const x=aim?depth(aim.x,w):0,y=aim?depth(aim.y,h):0
    dwell=x||y?dwell+dt:0
    const speed=dwell>=.4?Math.min(w,h)*(reduced?.38:.86)/Math.max(1,Math.hypot(x,y)):0
    const ease=reduced?1:1-Math.exp(-dt*8)
    vx+=(x*speed-vx)*ease
    vy+=(y*speed-vy)*ease
    if(Math.abs(vx)+Math.abs(vy)<.2)vx=vy=0
    return {dx:vx*dt,dy:vy*dt}
  }
  return {step,reset}
}

const $=selector=>document.querySelector(selector)

export function styleModel(prop,model){
  prop.classList.toggle('tall',Boolean(model.tall))
  prop.dataset.finish=model.finish
  prop.style.setProperty('--motor-top',model.top)
  prop.style.setProperty('--grille-width',model.grille)
  prop.style.setProperty('--rotor-width',model.span*100+'%')
  prop.querySelector('radialGradient').querySelectorAll('stop').forEach((stop,i)=>{
    stop.setAttribute('stop-color',model.hub[i])
  })
}

export function loadFanArt(image,art,fallback){
  image.onerror=()=>{
    if(image.srcset&&image.currentSrc.endsWith(art.detail)){
      // Preserve the model if only its large file was unavailable.
      image.removeAttribute('srcset')
    }else{
      image.onerror=null
      fallback?.()
    }
  }
  // Keep the response already selected by the opening frame, including a
  // request still in flight. A failed image must still be retryable.
  if(!image.onload&&image.getAttribute('src')===art.src&&(!image.complete||image.naturalWidth))return
  image.sizes=art.sizes
  image.srcset=art.srcset
  image.src=art.src
}

export function placeFan(el,{x,y,d},model){
  if(!$('#spokes').childElementCount){
    for(let angle=0;angle<360;angle+=15){
      const spoke=$('#wire').cloneNode(true)
      spoke.removeAttribute('id')
      spoke.setAttribute('transform','rotate('+angle+')')
      $('#spokes').append(spoke)
    }
  }
  Object.assign(el.style,{top:(y-d*model.axis)+'px',left:(x-d/2)+'px',width:d+'px'})
  el.hidden=false
}

export function showCount(count){
  const formatted=count.toLocaleString('en-US',{minimumIntegerDigits:3})+' fans'
  $('.fan-count').textContent=count>=100000&&innerWidth<1100?
    count.toLocaleString('en-US',{notation:'compact'})+' fans':formatted
  return formatted
}

export function stageLayout(W,H,titleBox){
  const blocks=[titleBox,$('.fan-tools').getBoundingClientRect(),$('nav').getBoundingClientRect()]
  // During a resize the header can briefly exceed the whole stage.
  // Reserve space for the motor so its diameter stays positive.
  const bottom=Math.min(H*.8,$('header').getBoundingClientRect().bottom+7)
  blocks[0]={left:blocks[0].left-4,right:blocks[0].right+4,top:0,bottom}
  return {blocks,motor:appliance(W,H,bottom)}
}

export function fitCanvas(canvas,ink,W,H,stageRatio){
  const w=Math.ceil(W*stageRatio),h=Math.ceil(H*stageRatio)
  if(canvas.width!==w)canvas.width=w
  if(canvas.height!==h)canvas.height=h
  ink.setTransform(w/W,0,0,h/H,0,0)
  ink.imageSmoothingQuality='high'
}

export function drawCutout(pen,id,x,y,d,turn,side,scale,face,sprite){
  pen.save()
  pen.translate(x,y)
  pen.rotate(turn);pen.scale(side*scale,scale)
  paintPortrait(pen,sprite,d,face.flip)
  pen.restore()
  if(face.decoration&&scale>0){
    drawOverlay(pen,id,x,y,d*scale,face.decoration)
  }
}
function paintPortrait(pen,sprite,d,flip){
  const ratio=Math.min(d/sprite.width,d/sprite.height)
  const w=sprite.width*ratio,b=sprite.height*ratio
  if(flip)pen.scale(-1,1)
  pen.drawImage(sprite,-w/2,-b/2,w,b)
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

// Convert an in-flight packet once. Both the first frame and the animation
// use these promises. A failed decode falls back to the usual individual read.
function preparePacket(batch){
  const {ids,response}=batch
  const frames=response.then(reply=>readPortraits(reply,ids.length))
  batch.decoded=new Map(ids.map((id,i)=>[id,frames.then(data=>decodePortrait(data[i])).catch(()=>null)]))
  delete batch.response
}

// This module runs before the controls, sound and simulation are required.
// Leave arrivals to play.js so linked faces and owners appear with their labels.
function firstFrame({state,batches},focus,active){
  const scene=$('main'),canvas=$('#stage'),ink=canvas.getContext('2d')
  const w=scene.clientWidth,h=scene.clientHeight
  if(!w||!h||!ink)return
  $('.tag').textContent=state.phrase
  showCount(state.total)
  const {blocks,motor}=stageLayout(w,h,$('h1').getBoundingClientRect())
  const machine=$('.machine'),prop=$('.prop')
  styleModel(prop,state.model)
  loadFanArt($('.rotor img'),state.model.rotor)
  loadFanArt(prop.firstElementChild,state.model)
  placeFan(machine,motor,state.model)
  const bounds=fanBounds({...motor,model:state.model})
  const map=world(w,h,state.total,motor,blocks)
  const camera=map.center(focus&&focus<=state.total?focus:state.id)
  const seats=map.visible(camera,0)
  fitCanvas(canvas,ink,w,h,pixelRatio(devicePixelRatio,w,h))
  for(const batch of batches){
    if(!batch.decoded)preparePacket(batch)
    for(const {id,x,y,d} of seats){
      if(id===state.id||id===focus)continue
      if(!map.small&&y-d*.5<blocks[0].bottom)continue
      batch.decoded.get(id)?.then(face=>{
        if(!face||!active())return
        const scale=Math.min(1,portraitLimit(x,y,d,face.image,bounds))
        if(scale>0)drawCutout(ink,id,x,y,d,(noise(id+91)-.5)*.41,x<w*.5?1:-1,scale,face,face.image)
      })
    }
  }
  return ()=>{
    machine.hidden=true
    ink.clearRect(0,0,w,h)
    $('.tag').textContent=$('.fan-count').textContent=''
  }
}
if(typeof window!=='undefined')window.openGame?.preview?.(firstFrame)
