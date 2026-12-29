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

// Only request faces that survived clipping and occlusion this frame.
// Discard unstarted work when the camera moves.
export function portraitRequests(drawn,entries,priority,slots){
  const ids=[]
  for(const id of [...priority,...drawn]){
    if(ids.length>=slots)break
    if(drawn.has(id)&&!entries.has(id)&&!ids.includes(id))ids.push(id)
  }
  return ids
}

// Only reloads inherit the previous document's public view label. A new
// tab may receive a copy of sessionStorage, but must get its own label.
// This is never the owner cookie, session ID or channel used for commands.
export function streamView(reload,storage){
  const key='fan-view'
  let id
  function remember(viewId){
    id=viewId
    try{if(id)storage?.setItem(key,id)}catch{/* Reuse in this document only. */}
  }
  try{
    if(reload){
      const saved=storage?.getItem(key)
      // A hard reload can interrupt even the first session response.
      if(saved&&/^[a-f0-9-]{36}$/.test(saved))id=saved
      else if(storage&&crypto.randomUUID)remember(crypto.randomUUID())
    }else storage?.removeItem(key)
  }catch{/* Storage may be disabled. */}
  return {url:()=>id?'/events?view='+id:'/events',remember}
}

// A paused tab still holds a server instance while its event stream is open.
// Keep short switches cheap, but release the stream on a prolonged absence.
export function viewConnection(connect,drop,{
  schedule=setTimeout,cancel=clearTimeout,now=()=>performance.now(),exhausted=()=>{},idle,
  command,nearby
}={}){
  let active,hidden=true,sleep,retry,paused=false,check,deadline
  let playing=true
  // Only local input moves the deadline. Server events and automatic
  // reconnects must not keep an unattended tab alive. Use one timer even
  // when the pointer sends many events per frame.
  function activity(event){
    if(!idle||hidden||paused)return
    if(!playing&&event?.type==='pointermove')return
    const idleMs=playing?180000:60000
    deadline=now()+idleMs
    if(check===undefined)check=schedule(checkIdle,idleMs)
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
    cancel(sleep)
    cancel(retry)
    sleep=retry=undefined
    if(!active)return
    const previous=active
    active=undefined
    previous.close()
    drop()
  }
  function open(delay=2000){
    retry=undefined
    if(hidden||paused||active)return
    const stream=active=connect(()=>{
      if(active===stream)delay=2000
    })
    stream.addEventListener('error',()=>{
      if(active!==stream||stream.readyState!==stream.CLOSED)return
      close()
      if(hidden)return
      if(delay>32000){
        stopChecking()
        return exhausted()
      }
      retry=schedule(()=>open(delay*2),delay)
    })
  }
  return {
    activity,
    playback(visible,opening=false){
      if(playing!==visible){
        playing=visible
        stopChecking()
        activity()
      }
      if(!active)return
      // Both servers start each new channel paused, including native retries.
      if(visible){
        command('resume')
        nearby()
      }else if(!opening)command('pause')
    },
    resume(){
      if(hidden||retry!==undefined||active)return
      paused=false
      activity()
      open()
    },
    visibility(background){
      const returning=hidden&&!background
      hidden=background
      if(hidden)stopChecking()
      if(returning)activity()
      if(!hidden){
        cancel(sleep)
        sleep=undefined
        if(retry===undefined)open()
      }else if(!active)close()
      else if(sleep===undefined)sleep=schedule(close,12000)
    },
    leave(){hidden=true;stopChecking();close()}
  }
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
