import {arrange,clamp,noise} from './layout.mjs'

// A square spiral grows outwards without changing any existing coordinates.
// Both directions take constant time, including a direct jump to a shared fan.
export function seat(id){
  if(id===1)return {x:0,y:0}
  const r=Math.ceil((Math.sqrt(id)-1)/2)
  const k=(2*r+1)**2-id
  if(k<2*r)return {x:r-k,y:-r}
  if(k<4*r)return {x:-r,y:k-3*r}
  if(k<6*r)return {x:k-5*r,y:r}
  return {x:r,y:7*r-k}
}
export function fanAt(x,y){
  const r=Math.max(Math.abs(x),Math.abs(y))
  const k=y===-r?r-x:x===-r?3*r+y:y===r?5*r+x:7*r-y
  return (2*r+1)**2-k
}
const wrap=(n,size)=>n-size*Math.floor(n/size)
const nearest=(n,size)=>wrap(n+size/2,size)-size/2
const offsetX=id=>(noise(id+20)-.5)*.24
const offsetY=id=>(noise(id+40)-.5)*.24

// Camera coordinates are in seats. Repeating the occupied square at its
// seams lets the visitor travel forever without inventing unclaimed faces.
export function world(w,h,total,fan,blocks){
  const small=total<=24
  const slots=small?arrange(w,h,total,fan,blocks):null
  const margin=small&&total?Math.max(...slots.map(s=>s.d))*1.28:0
  const side=small?1:Math.ceil(Math.sqrt(total))
  const low=-Math.floor((side-1)/2)
  const pitch=Math.sqrt(w*h/25)
  const cols=clamp(Math.round(w/pitch),3,Math.min(10,side-1))
  const rows=clamp(Math.round(h/pitch),3,Math.min(10,side-1))
  const sx=small?w+margin:w/cols
  const sy=small?h+margin:h/rows
  const size=Math.min(sx,sy)
  const normalize=n=>low+wrap(n-low,side)
  function center(id){
    if(small)return {x:0,y:0}
    const p=seat(id||1)
    // At rest frame whole rows. Keep the requested face clear of the
    // motor on wide screens and below its stand on a narrow phone.
    const column=Math.floor(cols*.26-.5)
    const row=h>w*1.18?Math.floor(rows*.8):Math.floor(rows*.5)
    return {
      x:p.x+cols/2-column-.5,
      y:p.y+rows/2-row-.5
    }
  }
  function pan(camera,dx,dy){
    camera.x=normalize(camera.x+dx/sx)
    camera.y=normalize(camera.y+dy/sy)
  }
  function visible(camera){
    if(small)return slots.map(({x,y,d},i)=>({
      id:i+1,d,x:w/2+nearest(x-w/2-camera.x*sx,sx),
      y:h/2+nearest(y-h/2-camera.y*sy,sy)
    }))
    const result=[]
    const rx=Math.min(side/2,w/(2*sx)+1)
    const ry=Math.min(side/2,h/(2*sy)+1)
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
