export const clamp=(n,lo,hi)=>Math.max(lo,Math.min(n,hi))
export const noise=i=>{const v=Math.sin(i*74.41+42.53)*43758.5453;return v-Math.floor(v)}

// Keep hit testing and collisions at the original size, even near an edge.
export function magnify({x,y,d},w,h,amount){
  const limit=Math.min(320,Math.min(w,h)*.46)
  const size=Math.max(d,Math.min(limit,Math.max(136,d*2.2)))
  const margin=size*.52
  return {
    x:x+(clamp(x,margin,w-margin)-x)*amount,
    y:y+(clamp(y,margin,h-margin)-y)*amount,
    d:d+(size-d)*amount
  }
}

export function appliance(w,h,top){
  const d=.9*Math.min(w*.49,h*.38,(h-top)*.52)
  return {x:w/2,y:Math.max(h*.445,top+d*.55),d}
}

// The canvas receives all pointer events, including those over the transparent housing.
export function overFan({x,y,d,model},point){
  const dx=Math.abs(point.x-x)/d,dy=(point.y-y)/d
  if(Math.hypot(dx,dy)<=.49)return true
  const bottom=(model.tall?1.5:4/3)-model.axis
  const halfWidth=dy>bottom-.22 ? .36 : .13
  return dy>0&&dy<=bottom&&dx<=halfWidth
}

function clearOf(x,y,r,rect){
  return Math.hypot(Math.max(rect.left-x,0,x-rect.right),Math.max(rect.top-y,0,y-rect.bottom))>r
}
function free(x,y,d,fan,blocks){
  const r=d*.46
  if(blocks.some(b=>!clearOf(x,y,r,b)))return false
  const dx=Math.abs(x-fan.x),dy=y-fan.y
  return Math.hypot(dx,dy)>fan.d*.49+r&&
    (dy<0||dy>fan.d+r||dx>fan.d*.34+r)
}

// Find a loose staggered grid that fits the crowd around the title, badges
// and actual appliance silhouettes. A small crowd gets the largest cutouts.
export function arrange(w,h,n,fan,blocks){
  if(!n)return []
  let slots=[],d=Math.min(h*.33,w*.34,Math.sqrt(w*h/n)*1.12)
  for(let pass=0;pass<70;pass++,d*=.948){
    slots=[]
    const cols=Math.floor(w/d),rows=Math.floor((h-d*.15)/(.93*d))
    if(rows*cols<n)continue
    for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
      const x=d*.52+i*(w-d*1.04)/(cols-1)
      const y=d*.54+j*(h-d*1.14)/(rows-1)
      const sx=x+(i&&i<cols-1?(j%2?1:-1)*d*.1:0)
      if(free(sx,y,d,fan,blocks))slots.push({x:sx,y,gap:Infinity})
    }
    if(slots.length>=n)break
  }
  // Maximise separation while space permits. Keep ordering stable per size.
  const places=[]
  if(n>260)slots.sort((a,b)=>noise(a.x+a.y*41)-noise(b.x+b.y*41))
  for(let k=0;k<n;k++){
    let best=slots.length-1
    if(n<=260){
      let score=-Infinity
      for(const [i,p] of slots.entries()){
        if(k){
          const q=places[k-1]
          p.gap=Math.min(p.gap,(p.x-q.x)**2+(p.y-q.y)**2)
        }
        const rank=k<2?-Math.hypot(p.y-.48*h,p.x-w*(k?.81:.19)):p.gap
        if(rank>score){best=i;score=rank}
      }
    }
    const p=slots[best]
    slots[best]=slots.at(-1);slots.pop()
    const size=d*(.895+.128*noise(k+12))
    places.push({x:clamp(p.x+(noise(k+20)-.5)*d*.12,size*.5,w-size*.5),
      y:clamp(p.y+(noise(k+40)-.5)*d*.13,size*.5,h-size*.56),d:size})
  }
  return places
}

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
// The opening script uses this same grid before the full scene is ready.
export function viewGrid(w,h){
  const pitch=Math.sqrt(w*h/25)
  const cells=length=>Math.max(3,Math.min(Math.round(length/pitch),10))
  return [cells(w),cells(h),Number(h>w*1.18)]
}

export function grid(total,[width,height,tall]){
  const small=total<=24
  const side=small?1:Math.ceil(Math.sqrt(total))
  const low=-Math.floor((side-1)/2)
  const cols=Math.min(width,side-1),rows=Math.min(height,side-1)
  const normalize=n=>n-side*Math.floor((n-low)/side)
  function center(id){
    if(small)return {x:0,y:0}
    const p=seat(id||1)
    // Keep the requested face clear of the motor, or below it on a phone.
    const column=Math.floor(cols*.26-.5)
    const row=tall?Math.floor(rows*.8):Math.floor(rows*.5)
    return {x:p.x+cols/2-column-.5,y:p.y+rows/2-row-.5}
  }
  return {small,side,cols,rows,normalize,center}
}

export function initialSeats(total,id,view){
  const ids=[id]
  const {small,cols,rows,normalize,center}=grid(total,view)
  if(small){
    for(let i=1;i<=total&&ids.length<8;i++)if(i!==id)ids.push(i)
  }else{
    // Start on both flanks, away from the title, controls and motor.
    const camera=center(id)
    const left=Math.round(camera.x-cols/2+.5),top=Math.round(camera.y-rows/2+.5)
    for(let inset=0;inset<cols/2;inset++){
      for(let y=1;y<rows;y++)for(const x of [inset,cols-1-inset]){
        const next=fanAt(normalize(left+x),normalize(top+y))
        if(next<=total&&!ids.includes(next))ids.push(next)
        if(ids.length===8)return ids
      }
    }
  }
  return ids
}

// Keep the full housing clear, including the wider foot below the grille.
export function fanBounds({x,y,d,model}){
  return {x,y,r:d*Math.max(.52,parseFloat(model.grille)/200||0),
    halfW:d*.41,bottom:d*((model.tall?1.5:4/3)-model.axis)}
}

export function fanGap(x,y,box){
  const dx=Math.abs(x-box.x),dy=y-box.y
  return Math.min(Math.hypot(dx,dy)-box.r,Math.max(dx-box.halfW,-dy,dy-box.bottom))
}

// Keep the whole bitmap outside the housing even as a portrait rotates.
export function portraitLimit(x,y,d,sprite,bounds){
  const radius=d*.5*Math.hypot(sprite.width,sprite.height)/Math.max(sprite.width,sprite.height)
  return fanGap(x,y,bounds)/radius
}
