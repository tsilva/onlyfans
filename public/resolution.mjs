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
  return {pick,trim,clear:()=>entries.clear()}
}

// Keep decoded faces in this page only. Refresh recency when the camera
// returns to a seat. Never evict a current seat to make room for a spare.
export function retainPortraits(entries,seats,limit=8*1024*1024){
  const idle=[]
  let bytes=0
  for(const [id,entry] of entries){
    if(seats.has(id)){
      entry.idle=false
      continue
    }
    if(!entry.image||!limit){
      entry.controller?.abort()
      entry.image?.close()
      entries.delete(id)
      continue
    }
    if(!entry.idle){
      entry.idle=true
      idle.push([id,entry])
    }
    bytes+=entry.image.width*entry.image.height*4
  }
  for(const [id,entry] of idle){
    entries.delete(id)
    entries.set(id,entry)
  }
  for(const [id,entry] of entries){
    if(bytes<=limit)break
    if(!entry.idle)continue
    bytes-=entry.image.width*entry.image.height*4
    entry.image.close()
    entries.delete(id)
  }
}

// Rank neighbouring seats by distance to the viewport, looking one seat
// ahead in the direction of travel. Never walk the full register.
export function nearbyPortraits(seats,w,h,sx,sy,dx,dy,registry){
  const speed=Math.hypot(dx,dy)||1
  const x=w/2+sx*dx/speed,y=h/2+sy*dy/speed
  const distance=a=>Math.max(0,Math.abs(a.x-x)-w/2)/sx+Math.max(0,Math.abs(a.y-y)-h/2)/sy
  // After visible demand, warm the first two unlocked rows on arrival.
  // Panning continues to prioritise the direction of travel.
  const ids=new Set(registry?.slice(0,8).filter(Boolean))
  for(const seat of seats.sort((a,b)=>distance(a)-distance(b)))ids.add(seat.id)
  return ids
}

// Keep speculative work out of a visible batch so it can't delay painting.
export function portraitRequests(drawn,entries,priority,slots,nearby){
  const ids=[],candidates=drawn.size?[...priority,...drawn]:nearby??[]
  for(const id of candidates){
    if(ids.length>=slots)break
    if((!drawn.size||drawn.has(id))&&!entries.has(id)&&!ids.includes(id))ids.push(id)
  }
  return ids
}

// Only a held control or a running animation needs another timed reply.
// Community updates follow local input. Quiet pages have no polling loop.
export function viewConnection(connect,drop,{
  schedule=setTimeout,cancel=clearTimeout,now=()=>performance.now(),exhausted=()=>{},idle,
  command,nearby,joined,update,interval=()=>0
}={}){
  let active,hidden=true,retry,paused=false,check,deadline,playing=true
  let timer,due,pending=false,again=false,last=0,generation=0,retryDelay=2000
  function clearUpdate(){
    cancel(timer)
    timer=undefined
    again=false
  }
  function refresh(ms=0){
    if(!active?.ready||hidden||paused||!playing)return
    if(pending){again=true;return}
    const at=now()+ms
    if(timer!==undefined&&due<=at)return
    cancel(timer)
    due=at
    timer=schedule(read,ms)
  }
  // The command queue calls this at dispatch, after earlier replies have settled.
  function commandReply(){
    const current=active,reading=generation
    if(!current?.ready||!playing||hidden||paused)return
    if(!pending)clearUpdate()
    return data=>{
      if(active!==current||reading!==generation||!playing||hidden||paused)return
      if(!data)return refresh() // A previous release acknowledges with 204.
      last=now()
      update(data)
      retryDelay=2000
      const delay=interval()
      if(delay&&!pending)refresh(delay)
      return true
    }
  }
  async function read(){
    timer=undefined
    const current=active,reading=generation
    if(!current?.ready||!playing||hidden||paused)return
    pending=true
    try{
      const data=await command('sync')
      if(active!==current||reading!==generation||!playing||hidden||paused)return
      if(!data)throw Error()
      last=now()
      update(data)
      retryDelay=2000
    }catch{
      if(active===current)failed()
    }finally{
      if(active===current){
        pending=false
        const delay=interval()
        if(again||delay)refresh(again?0:delay)
        again=false
      }
    }
  }
  function activity(event){
    if(hidden||paused)return
    if(!playing&&event?.type==='pointermove')return
    if(playing&&event&&now()-last>=4000&&!pending)refresh()
    if(!idle)return
    // Finish before the two-minute server session expires.
    deadline=now()+(playing?90000:60000)
    if(check===undefined)check=schedule(checkIdle,deadline-now())
  }
  function stopChecking(){
    cancel(check)
    check=undefined
  }
  function checkIdle(){
    check=undefined
    if(hidden||paused)return
    const remaining=deadline-now()
    if(remaining>0)check=schedule(checkIdle,remaining)
    else if(idle.busy())check=schedule(checkIdle,5000)
    else{
      paused=true
      close()
      idle.pause()
    }
  }
  function close(){
    clearUpdate()
    cancel(retry)
    retry=undefined
    pending=false
    const previous=active
    active=undefined
    if(previous){
      previous.abort()
      if(previous.ready)drop()
    }
  }
  function failed(){
    const delay=retryDelay
    retryDelay*=2
    close()
    if(hidden||paused)return
    if(delay>32000){
      stopChecking()
      return exhausted()
    }
    retry=schedule(open,delay)
  }
  async function open(){
    retry=undefined
    if(hidden||paused||active)return
    const current=active=new AbortController()
    try{
      const state=await connect(current.signal)
      if(active!==current)return
      current.ready=true
      last=now()
      joined(state)
    }catch{
      if(active===current)failed()
    }
  }
  return {
    activity,refresh,failed,commandReply,
    rejoin(){
      close()
      retryDelay=2000
      return open()
    },
    playback(visible,opening=false){
      if(playing!==visible){
        playing=visible
        generation++
        stopChecking()
        activity()
      }
      if(!visible)clearUpdate()
      if(!active?.ready||hidden)return
      if(visible){
        command('resume')
        nearby()
        refresh()
      }else if(!opening)command('pause')
    },
    resume(){
      if(hidden||retry!==undefined||active)return
      paused=false
      retryDelay=2000
      activity()
      return open()
    },
    visibility(background){
      if(hidden===background)return
      hidden=background
      if(hidden){
        stopChecking()
        close()
      }else{
        retryDelay=2000
        activity()
        return open()
      }
    },
    leave(){hidden=true;stopChecking();close()}
  }
}

// Opening and interactive reads share the same single-image and batch formats.
export async function readPortraits(response,count){
  if(!response?.ok)throw Error('Missing artwork')
  if(count>1)return portraitFrames(await response.arrayBuffer(),count)
  return [{blob:await response.blob(),flip:response.headers.has('X-Flip'),
    decoration:JSON.parse(response.headers.get('X-Decoration'))}]
}

export async function decodePortrait({blob,flip,decoration}){
  return {image:await createImageBitmap(blob),flip,decoration}
}

// Each frame carries a flip flag, two big-endian sizes, optional JSON and a WebP.
// Validate the whole response before allocating any bitmaps.
export function portraitFrames(buffer,count){
  const view=new DataView(buffer),frames=[]
  let offset=0
  for(let i=0;i<count;i++){
    const flags=view.getUint8(offset),meta=view.getUint16(offset+1),length=view.getUint32(offset+3)
    offset+=7
    if(flags>1||!length||offset+meta+length>buffer.byteLength)throw Error('Invalid portrait')
    const decoration=meta?JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,offset,meta))):null
    offset+=meta
    frames.push({flip:Boolean(flags),decoration,
      blob:new Blob([new Uint8Array(buffer,offset,length)],{type:'image/webp'})})
    offset+=length
  }
  if(offset!==buffer.byteLength)throw Error('Unexpected artwork')
  return frames
}
