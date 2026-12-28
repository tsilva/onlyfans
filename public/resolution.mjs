// Retain 3x on phones and on the small zoom canvas. Keep desktop stages at 2x.
export function pixelRatio(dpr,w=0,h=0){
  return Math.min(w*h>1_000_000?2:3,Math.max(1,dpr||1))
}

export const detailPath=id=>'portrait/'+id+'/detail'

// Keep active large portraits plus a few recent selections.
export function portraitCache(load){
  const entries=new Map()
  function pick(type,base,pixels,now){
    if(!base||pixels<=Math.max(base.width,base.height))return base
    let entry=entries.get(type)
    if(!entry||now>=entry.retryAt){
      entry={retryAt:Infinity}
      entries.set(type,entry)
      load(detailPath(type)).then(image=>{entry.image=image},()=>{
        entry.retryAt=now+30000
      })
    }
    entry.used=now
    return entry.image??base
  }
  function trim(now){
    if(entries.size<=4)return
    const idle=[]
    for(const [type,entry] of entries){
      if(entry.used!==now)idle.push([type,entry.used])
    }
    if(idle.length>4){
      idle.sort((a,b)=>b[1]-a[1])
      for(const [type] of idle.slice(4))entries.delete(type)
    }
  }
  return {pick,trim}
}
