import {clamp} from './layout.mjs'

// Two unevenly spaced sets of bumps, with the body settling at each end of the road.
function suspension(progress,trackInRadii){
  const distance=progress*trackInRadii
  const strength=Math.min(1,progress*20,(1-progress)*20)
  return {
    bounce:strength*(.05*Math.sin(distance*2.3)+.025*Math.sin(distance*3.9)),
    pitch:strength*.016*Math.cos(distance*2.3)
  }
}

const puffMs=360,cycleMs=3*puffMs
// Derive the animation from elapsed time, including after a pause or reload.
export function markerMotion(progress,duration,trackInRadii){
  const elapsed=progress*duration
  // Only sound a fresh puff. Never play a backlog after a stall or resync.
  const beat=progress>0&&progress<1&&elapsed%puffMs<90?Math.floor(elapsed/puffMs):null
  const puffs=[]
  for(let i=0;i<3;i++){
    const age=((elapsed-i*puffMs)%cycleMs)/cycleMs
    if(age<0||progress===1){puffs.push(null);continue}
    // Let each puff drift free of the origin after it leaves the moving body.
    const launch=suspension((elapsed-age*cycleMs)/duration,trackInRadii)
    const originY=launch.bounce+1.32*Math.sin(launch.pitch)
    puffs.push({
      x:-age*2.7,y:originY*(1-age)-.14-.62*Math.sqrt(age),scale:.26+age*.85,
      opacity:Math.min(1,age*8,1-age,(duration-elapsed)/220)*.85
    })
  }
  return {angle:progress*trackInRadii,...suspension(progress,trackInRadii),puffs,beat}
}

export function fanWind(fan,heading,gust,swept,steady=false){
  const {flow}=fan
  const power=gust*flow.thrust*(steady?1:flow.pressure(fan.angle,swept))
  return {x:fan.x,y:fan.y,dx:Math.cos(heading),dy:Math.sin(heading),
    power,gust,fan,core:fan.d*flow.core,spread:flow.spread,bend:flow.bend}
}

// The stream starts along the aim line and curves progressively downwind.
export function windOffset(wind,reach){
  return wind.bend?wind.bend*reach*reach/(reach+wind.fan.d):0
}
export function windRadius(wind,reach,scale){
  const core=wind.core??(wind.fan?wind.fan.d*.18:scale*.06)
  return core+reach*(wind.spread??.35)
}
export function windStrength(wind,x,y,padding=0){
  const dx=x-wind.x,dy=y-wind.y
  const reach=dx*wind.dx+dy*wind.dy
  if(reach<=0)return 0
  const lateral=dy*wind.dx-dx*wind.dy-windOffset(wind,reach)
  const radius=windRadius(wind,reach)+padding
  return wind.power*Math.max(0,1-(lateral/radius)**2)
}

// Let each part of the backdrop catch the stream independently. Displacements
// are fractions of the painting, with a much shorter travel for the ground.
export function backdropMotion(){
  const layers=[{x:0,y:0},{x:0,y:0},{x:0,y:0}]
  return (wind,w,h,dt,now,reduced=false)=>{
    const strength=(x,y)=>wind&&!reduced?windStrength(wind,x*w,y*h,Math.min(w,h)*.15):0
    for(const [i,layer] of layers.entries()){
      const force=i===2?Math.max(strength(.16,.86),strength(.5,.86),strength(.84,.86)):
        strength(i?.88:.12,.41)
      const amount=Math.min(1,force)*(i===2?.014:.06)*(.87+.13*Math.sin(now*.006+i*2))
      const ease=reduced?1:1-Math.exp(-dt*(force?5:7))
      layer.x+=((wind?.dx??0)*amount-layer.x)*ease
      layer.y+=((wind?.dy??0)*amount-layer.y)*ease
      if(Math.abs(layer.x)+Math.abs(layer.y)<.00005)layer.x=layer.y=0
    }
    return layers
  }
}

// Sample each cutout at rest so a sustained gust holds it offscreen.
export function cutoutMotion(){
  let dx=0,dy=0,turn=0
  return (wind,x,y,width,dt)=>{
    const force=wind?windStrength(wind,x,y,width*.35):0
    const distance=force?Math.hypot(x-wind.x,y-wind.y)*2*force:0
    const ease=1-Math.exp(-dt*(force?5:7))
    dx+=((wind?.dx??0)*distance-dx)*ease
    dy+=((wind?.dy??0)*distance-dy)*ease
    turn+=(force*4-turn)*ease
    return {x:x+dx,y:y+dy,turn}
  }
}

// Measure the stationary target, so the paper's motion cannot feed back into the gust.
export function widgetFlutter(wind,box,index,now){
  if(!wind||!box?.width)return null
  const force=windStrength(wind,box.left+box.width/2,box.top+box.height/2,box.height*.35)
  if(!force)return null
  const phase=Math.floor(now/70)*1.19+index*2.35
  const push=force*box.height*(.06+.03*Math.cos(phase))
  const sway=force*box.height*.06*Math.sin(phase)
  return {
    x:push*wind.dx-sway*wind.dy,
    y:push*wind.dy+sway*wind.dx,
    turn:force*(Math.sin(phase)*12+wind.dx*3)*Math.sqrt(box.height/box.width)
  }
}

// Sample the paper itself, including both ends of a long or wrapped line.
// The loose end sticks back down if the stream leaves before it tears free.
export function phrasePeel(){
  let progress=0,side=1,latched=false
  return (wind,box,dt,blocked=false)=>{
    let force=0
    if(wind&&wind.dy<0&&box.halfW){
      for(let i=-6;i<=6;i++){
        const x=i*box.halfW/6
        const hit=windStrength(wind,box.x+x*box.cos,box.y+x*box.sin,box.halfH)
        if(hit>force){
          force=hit
          if(!progress)side=i<0?-1:1
        }
      }
    }
    if(!force)latched=false
    if(blocked){progress=0;return}
    if(latched)return
    if(!force&&!progress)return
    progress=clamp(progress+dt*(force?Math.min(force,1)*1.8:-4),0,1)
    if(progress===1)latched=true
    const pose={progress,side}
    if(latched)progress=0
    return pose
  }
}

// A circle against the actual tilted strip of paper, including its corners.
export function pushFromPhrase(a,box,animate=true){
  const dx=a.x-box.x,dy=a.y-box.y,r=a.d*.5+2
  const {cos,sin,halfW,halfH}=box
  const y=dy*cos-dx*sin
  if(Math.abs(y)>=halfH+r)return
  const x=dx*cos+dy*sin
  if(Math.abs(x)>=halfW+r)return
  let nx=x-clamp(x,-halfW,halfW),ny=y-clamp(y,-halfH,halfH)
  const dist=Math.hypot(nx,ny)
  if(dist>=r)return
  let depth=r-dist
  if(dist){
    nx/=dist;ny/=dist
  }else if(halfW-Math.abs(x)<halfH-Math.abs(y)){
    // A longer line can cover the centre in a single frame. Take the nearest exit.
    nx=x<0?-1:1
    depth+=halfW-Math.abs(x)
  }else{
    ny=y<0?-1:1
    depth+=halfH-Math.abs(y)
  }
  const ux=nx*cos-ny*sin,uy=nx*sin+ny*cos
  a.x+=ux*depth;a.y+=uy*depth
  if(!animate)return
  const speed=a.vx*ux+a.vy*uy
  // Only a new intrusion gets a kick. A resting contact cancels inward speed.
  const bounce=Math.max(0,-speed*.32,Math.min(a.d*2.4,(depth-1)*6))
  const impulse=Math.max(0,bounce-speed)
  a.vx+=ux*impulse;a.vy+=uy*impulse
}

export {fanBounds,fanGap} from './layout.mjs'

export function pushFromFan(a,box,phrase,animate=true){
  const dx=a.x-box.x,dy=a.y-box.y,pad=a.d*.56+2
  const radius=box.r+pad,floor=box.bottom+pad
  if(dy<=-radius||dy>=floor||Math.abs(dx)>=radius)return
  const side=Math.max(dy>=0?box.halfW+pad:0,Math.sqrt(Math.max(0,radius*radius-dy*dy)))
  if(Math.abs(dx)>=side)return
  let nx=Math.sign(dx)||(a.id%2?1:-1),ny=0
  if(floor-dy<side-Math.abs(dx)){
    // Redirect upward travel along the flat edge so a scrolling column
    // doesn't pile up underneath the stand.
    if(animate){
      a.x+=nx*(floor-dy)
      if(a.vx*nx<0)a.vx=0
    }
    nx=0;ny=1
    a.y=box.y+floor
  }else{
    // Slide around the rim unless the title strip blocks the way above it.
    const distance=Math.hypot(dx,dy)
    const top=phrase?phrase.y+phrase.halfH+pad+Math.abs(phrase.sin)*phrase.halfW:-Infinity
    if(dy<0&&box.y+dy*radius/distance>top){
      nx=dx/distance;ny=dy/distance
      a.x=box.x+nx*radius
      a.y=box.y+ny*radius
    }else a.x=box.x+nx*side
  }
  if(!animate)return
  const inward=Math.min(0,a.vx*nx+a.vy*ny)
  a.vx-=nx*inward;a.vy-=ny*inward
}

export function move(heads,w,h,wind,dt,t,phrase,housing){
  const scale=Math.min(w,h)
  // Keep the far edge reachable even in a very wide or tall window.
  const span=wind?Math.hypot(w*wind.dx,h*wind.dy):scale
  const drag=Math.exp(-2.95*dt)
  let cell=1
  for(const a of heads){
    const d=a.d
    cell=Math.max(cell,d)
    const dx=a.x-a.homeX,dy=a.y-a.homeY
    let ax=-dx*10+Math.cos(t*1.85+a.id*8)*d*.19
    let ay=-dy*10+Math.sin(t*2.35+a.id*3)*d*.27
    if(wind){
      const x=a.x-wind.x,y=a.y-wind.y
      const reach=x*wind.dx+y*wind.dy
      const offset=reach>0?windOffset(wind,reach):0
      const lateral=y*wind.dx-x*wind.dy-offset
      const width=d*.37+windRadius(wind,reach,scale)
      if(reach>0&&Math.abs(lateral)<width){
        const lift=lateral/width
        const push=span*6.4*wind.power*(1-lift*lift)/(.8+reach/span)
        const drift=offset/reach
        const cross=drift+lift*(wind.spread??.35)*.4
        ax+=push*(wind.dx-cross*wind.dy)
        ay+=push*(wind.dy+cross*wind.dx)
        a.spin+=dt*push/span*(lift*5+drift*14+Math.sin(a.id*5)*2.1)
      }
    }
    a.vx=(a.vx+ax*dt)*drag
    a.vy=(a.vy+ay*dt)*drag
    a.x+=a.vx*dt;a.y+=a.vy*dt
    a.spin=(a.spin-a.angle*11*dt)*Math.exp(-2.25*dt)
    a.angle+=a.spin*dt
  }
  // Check neighbouring buckets only. Every pair is resolved once.
  const bins=new Map(),stride=Math.ceil(w/cell)+2*Math.ceil(scale*.1/cell)+10
  for(const a of heads){
    const key=Math.floor(a.x/cell)+stride*Math.floor(a.y/cell)
    for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++){
      const group=bins.get(key+i*stride+j)
      if(!group)continue
      for(const b of group){
        const dx=b.x-a.x,dy=b.y-a.y,r=(a.d+b.d)*.413
        if(dx*dx+dy*dy>=r*r)continue
        const dist=Math.hypot(dx,dy),nx=dist?dx/dist:1,ny=dist?dy/dist:0
        const overlap=(r-dist)*.49
        a.x-=overlap*nx;a.y-=overlap*ny
        b.x+=overlap*nx;b.y+=overlap*ny
        const closing=(a.vx-b.vx)*nx+(a.vy-b.vy)*ny
        if(closing<=0)continue
        const impulse=.89*closing
        a.vx-=impulse*nx;a.vy-=impulse*ny
        b.vx+=impulse*nx;b.vy+=impulse*ny
        const twist=clamp(impulse/r,-3,3)*ny
        a.spin+=twist;b.spin-=twist
      }
    }
    if(!bins.has(key))bins.set(key,[])
    bins.get(key).push(a)
  }
  // Resolve the outer boundary last. A collision can itself cause an exit.
  for(const a of heads){
    if(phrase)pushFromPhrase(a,phrase)
    if(housing)pushFromFan(a,housing,phrase)
    // The camera also simulates a narrow strip outside the viewport.
    // Don't pin offscreen neighbours to the frame as it scrolls past.
    const pad=Math.max(a.d*.78,scale*.1,-a.homeX,a.homeX-w,-a.homeY,a.homeY-h)
    // The simulation boundary is not a wall. Absorb outward velocity
    // here so a sustained gust can keep the cutout beyond the frame.
    if(a.x < -pad||a.x>w+pad){
      a.x=clamp(a.x,-pad,w+pad)
      if((a.x<0)===(a.vx<0))a.vx=0
    }
    if(a.y < -pad||a.y>h+pad){
      a.y=clamp(a.y,-pad,h+pad)
      if((a.y<0)===(a.vy<0))a.vy=0
    }
  }
}
