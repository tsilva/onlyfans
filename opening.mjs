import {createHash} from 'node:crypto'
import {viewGrid} from './public/layout.mjs'

// Only reloads inherit the previous document's public view label. A new
// tab may receive a copy of sessionStorage, but must get its own label.
// This is never the owner cookie, session ID or channel used for commands.
export function sessionView(reload,storage){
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

// The server needs only the camera target and coarse grid, never screen dimensions.
function openPage(sessionView,viewGrid){
  const params=new URLSearchParams(location.search)
  const debug=['','1','true'].includes(params.get('debug'))
  const count=Number(params.get('preview'))
  const previewCount=Number.isSafeInteger(count)&&count>0?count:0
  const query=new URLSearchParams()
  if(previewCount){
    query.set('preview',previewCount)
    if(params.has('model'))query.set('model',params.get('model'))
  }
  let storage
  try{storage=window.sessionStorage}catch{/* Disabled by the browser. */}
  const tab=debug||previewCount?null:sessionView(performance.getEntriesByType('navigation')[0]?.type==='reload',storage)
  const shared=()=>Number(location.hash.match(/^#fan-(\d+)$/)?.[1])||0
  async function connect(signal,initial=false){
    const url=debug?'/events/debug/start':tab?tab.url():'/events?'+query
    const headers={Accept:'application/json'}
    if(initial&&!debug){
      const focus=shared()
      headers['X-Opening-View']=[focus<=2147483647?focus:0,...viewGrid(window.innerWidth,window.innerHeight)].join(',')
    }
    const response=await fetch(url,{
      headers,cache:'no-store',priority:'high',
      credentials:debug?'omit':'same-origin',
      signal:AbortSignal.any([signal,AbortSignal.timeout(debug?10000:15000)])
    })
    if(!response.ok||!response.headers.get('content-type')?.startsWith('application/json'))throw Error()
    const state=await response.json()
    signal.throwIfAborted()
    tab?.remember(state.viewId)
    return state
  }
  let first,preview
  if(!document.hidden){
    const controller=new AbortController()
    const pending=connect(controller.signal,true).then(state=>{
      if(document.hidden||!debug&&!state.total)return {state,batches:[]}
      const focus=shared()
      const id=debug?1:focus&&focus<=state.total?focus:state.id||1
      const path=debug?'/events/debug/':'/events/'+state.sid+'/'
      const batches=[]
      const opening=state.opening
      delete state.opening
      // An older worker can still return a plain session snapshot.
      let ids=[id]
      if(opening?.ids[0]===id){
        const decoded=new Map()
        for(const {id,webp,flip,decoration} of opening.images){
          const image=async()=>{
            const bytes=Uint8Array.fromBase64?Uint8Array.fromBase64(webp):Uint8Array.from(atob(webp),c=>c.charCodeAt(0))
            const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/webp'}))
            return {image:bitmap,flip,decoration}
          }
          decoded.set(id,image().catch(()=>null))
        }
        if(decoded.size)batches.push({ids:[...decoded.keys()],decoded})
        ids=opening.ids.filter(id=>!decoded.has(id))
      }else if(!debug&&state.portraitBatch===4&&state.total<=24){
        for(let seat=1;seat<=state.total&&ids.length<8;seat++)if(seat!==id)ids.push(seat)
      }
      while(ids.length){
        const group=ids.splice(0,4)
        const route=(group.length===1?'portrait/':'portraits/')+group.join(',')
        const response=fetch(path+route,{priority:'high',signal:controller.signal,
          credentials:debug?'omit':'same-origin'}).catch(()=>null)
        batches.push({ids:group,response})
      }
      return {state,batches}
    }).catch(()=>null)
    // A small scene module can paint ready bitmaps while play.js downloads.
    // Once open() takes ownership only the animation loop may touch the canvas.
    let clearFrame
    preview=prepare=>pending.then(result=>{
      if(!first||debug||!result?.batches||result.state.transition)return
      clearFrame=prepare(result,shared(),()=>!!first&&!document.hidden)
    })
    function discard(){
      if(!first)return
      release()
      controller.abort()
      clearFrame?.()
      pending.then(result=>{
        for(const batch of result?.batches??[]){
          for(const image of batch.decoded?.values()??[])image.then(face=>face?.image.close())
        }
        const state=result?.state
        if(state?.channel)fetch('/events/'+state.sid+'/close',{method:'POST',
          headers:{'X-Play':state.channel},keepalive:true}).catch(()=>{})
      })
    }
    function hidden(){if(document.hidden)discard()}
    document.addEventListener('visibilitychange',hidden)
    window.addEventListener('pagehide',discard)
    function release(){
      first=null
      document.removeEventListener('visibilitychange',hidden)
      window.removeEventListener('pagehide',discard)
    }
    first=signal=>{
      release()
      const abort=()=>controller.abort()
      signal.addEventListener('abort',abort,{once:true})
      return pending.then(result=>{
        signal.removeEventListener('abort',abort)
        if(!result)throw Error()
        return result
      })
    }
  }
  return {debug,previewCount,tab,preview,open:async signal=>first?first(signal):{state:await connect(signal)}}
}

// Hash the exact static bytes permitted by CSP on both local and hosted pages.
export const openingScript=('window.openGame=('+openPage+')('+sessionView+','+viewGrid+')').replaceAll('\r\n','\n')
export const openingHash="'sha256-"+createHash('sha256').update(openingScript).digest('base64')+"'"
export const gamePage=html=>html.replace('<!-- opening -->',()=>'<script>'+openingScript+'</script>')
