import {randomBytes,randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import {screenReader} from '../screens.mjs'
import {sessions,requireState} from './session.mjs'
import {prepare,readContent} from './store.mjs'
import {debugPath,debugReader} from '../debug.mjs'
import {characterProfile,checkNotices,decorationContent,helpContent,inboxRoute,inboxContent,
  collectionRoute,collectionArt,collectionCards} from '../roster.mjs'

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
async function body(req,limit){
  const size=Number(req.headers['content-length'])
  requireState(Number.isInteger(size)&&size>=0&&size<=limit,413)
  const chunks=[]
  let length=0
  for await(const chunk of req){
    length+=chunk.length
    requireState(length<=limit,413)
    chunks.push(chunk)
  }
  try{return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))}
  catch{requireState(false,400)}
}

// Keep a two-second margin under the six-second tab lease. Never slow
// motor or transition updates. Each connection owns its own idle counter.
export function pulseDelay(){
  let quiet=0
  return ({visible,fast},changed)=>{
    if(!visible||fast||changed)quiet=0
    else quiet++
    if(!visible)return 4000
    if(fast)return 700
    return quiet>=3?3000:2000
  }
}

export async function stream(res,update,address,cookie,viewId,lastEventId,sleep=delay){
  const nextDelay=pulseDelay()
  const channel=randomUUID()
  const send=(event,value)=>res.write((event?'event: '+event+'\n':'')+'data: '+JSON.stringify(value)+'\n\n')
  const {total:initial,...state}=await update(null,channel,'open',address,viewId,lastEventId)
  const headers={'Content-Type':'text/event-stream','X-Accel-Buffering':'no'}
  if(state.overlap){
    // No new channel or cookie. Allow a normal retry if the first socket died.
    if(!res.destroyed){
      res.writeHead(200,headers)
      res.end('retry: 1500\n: reconnect pending\n\n')
    }
    return
  }
  const {sid}=state
  const stop=new AbortController()
  res.once('close',()=>stop.abort())
  let retired=false,renewals=0
  const deadline=Date.now()+240000
  try{
    // The page can disappear while the opening transaction waits for the lock.
    if(res.destroyed)return
    res.writeHead(200,{...headers,
      'Set-Cookie':'__Host-fan='+cookie+'; Path=/; Max-Age=34560000; HttpOnly; Secure; SameSite=Lax'})
    res.write('retry: 1500\nid: '+sid+'.'+state.viewId+'.'+randomUUID()+'\n')
    send('session',{...state,portraitBatch:4})
    send('',initial)
    if(!state.id)send('blown',state.allocation.blown)
    let lastCount=initial,lastMessages='[]',lastBlown=state.allocation?.blown,lastOwn=state.message,lastName=state.username
    // The opening snapshot already contains the first heartbeat.
    await sleep(700,null,{signal:stop.signal})
    while(!res.destroyed&&Date.now()<deadline){
      const pulse=await update(sid,channel,renewals?'renew':'pulse',lastCount)
      if(pulse.retired){
        retired=true
        // Keep the retry inside the two-minute session lifetime. A new
        // EventSource (including a reload) connects immediately.
        res.write('retry: 100000\n\n')
        return
      }
      if(pulse.renewed){
        renewals--
        res.write(': heartbeat\n\n')
        await sleep(nextDelay({visible:false}),null,{signal:stop.signal})
        continue
      }
      renewals=pulse.renewable?3:0
      const {events,total,nearby,blown,id,message,username}=pulse
      for(const [name,value] of Object.entries(events))send(name,value)
      if(!id&&blown!==lastBlown)send('blown',blown)
      if(lastCount!==total)send('',total)
      const changed=lastOwn!==message||lastName!==username
      if(changed)send('speech',{id,text:message,username})
      const messages=JSON.stringify(nearby)
      const wait=nextDelay(pulse,Object.keys(events).length>0||lastCount!==total||
        (!id&&blown!==lastBlown)||changed||messages!==lastMessages)
      if(messages!==lastMessages)send('nearby',nearby)
      lastMessages=messages
      lastCount=total
      lastBlown=blown
      lastOwn=message
      lastName=username
      res.write(': heartbeat\n\n')
      await sleep(wait,null,{signal:stop.signal})
    }
  }finally{
    if(!retired)await update(sid,channel,'close').catch(()=>{})
    res.end()
  }
}

// One bounded cache per verified R2 snapshot. Never store responses, player
// state or session URLs here. Normal sessions still go through readContent.
export function artworkReader(catalogue,limit=16*1024*1024){
  const cache=new Map(),pending=new Map()
  let size=0
  return async key=>{
    if(cache.has(key)){
      const bytes=cache.get(key)
      cache.delete(key)
      cache.set(key,bytes)
      return bytes
    }
    if(pending.has(key))return pending.get(key)
    const loading=catalogue.read(key)
    pending.set(key,loading)
    try{
      const bytes=await loading
      if(bytes.length<=limit){
        while(size+bytes.length>limit){
          const oldest=cache.keys().next().value
          size-=cache.get(oldest).length
          cache.delete(oldest)
        }
        cache.set(key,bytes)
        size+=bytes.length
      }
      return bytes
    }finally{pending.delete(key)}
  }
}

export async function createHandler({pool,catalogue,guard,hostname,home,clock=Date.now}){
  const {data}=catalogue
  checkNotices(data)
  const artwork=artworkReader(catalogue)
  const store=await prepare(pool,data)
  const screen=screenReader(data,artwork,async cookie=>{
    const {rows}=await pool.query('SELECT portrait FROM fan_game.claims WHERE owner=$1',[store.digest('owner',cookie)])
    return store.byKey.get(rows[0]?.portrait)
  },async(cookie,item,last)=>{
    const {rows}=await pool.query(`INSERT INTO fan_game.interactions AS i(owner,item,step) VALUES($1,$2,0)
      ON CONFLICT(owner,item) DO UPDATE SET step=least(i.step+1,$3) RETURNING step`,
      [store.digest('owner',cookie),item,last])
    return rows[0].step
  },async(cookie,item,step)=>{
    const key=[store.digest('owner',cookie),item]
    const {rows}=step===undefined
      ?await pool.query('SELECT step FROM fan_game.interactions WHERE owner=$1 AND item=$2',key)
      :await pool.query(`INSERT INTO fan_game.interactions AS i(owner,item,step) VALUES($1,$2,$3)
        ON CONFLICT(owner,item) DO UPDATE SET step=greatest(i.step,excluded.step) RETURNING step`,[...key,step])
    return rows[0]?.step??0
  },home)
  const inspect=debugReader(data,store.order,artwork,clock)
  const transition=sessions(pool,data,store,guard,clock)
  return async(req,res)=>{
    const finish=status=>{res.writeHead(status);res.end()}
    const json=value=>{
      res.setHeader('Content-Type','application/json')
      res.end(JSON.stringify(value))
    }
    res.setHeader('Cache-Control','private, no-store')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('X-Content-Type-Options','nosniff')
    try{
      const get=req.method==='GET'
      requireState(req.headers.host===hostname&&(!req.headers.origin||req.headers.origin==='https://'+hostname),403)
      const cookie=req.headers.cookie?.match(/(?:^|;\s*)__Host-fan=([a-f0-9]{64})(?:;|$)/)?.[1]
      if(await screen(req,res,cookie))return
      requireState(req.headers['sec-fetch-site']!=='cross-site',403)
      const address=req.headers['x-vercel-forwarded-for']?.split(',')[0].trim()||req.socket.remoteAddress
      if(req.url.startsWith(debugPath))return await inspect(req,res,store.digest('debug',address))
      const viewId=/^\/events\?view=([a-f0-9-]{36})$/.exec(req.url)?.[1]
      const opening=get&&(req.url==='/events'||viewId!==undefined)
      requireState(cookie||opening)
      const value=cookie||randomBytes(32).toString('hex')
      const owner=store.digest('owner',value)
      const update=(...args)=>transition(owner,...args)
      if(opening){
        if(res.destroyed)return
        return await stream(res,update,address,value,viewId,req.headers['last-event-id'])
      }
      const [,prefix,sid,...rest]=req.url.split('/')
      requireState(prefix==='events'&&uuid.test(sid))
      const action=rest.join('/')
      if(req.method==='POST'){
        const channel=req.headers['x-play']
        requireState(uuid.test(channel),403)
        if(action==='claim'){
          const raw=await body(req,2500)
          let input
          try{input=JSON.parse(raw)}catch{return finish(400)}
          requireState(typeof input?.device==='string'&&/^[a-f0-9]{32}$/.test(input.device)&&
            typeof input.token==='string'&&input.token&&input.token.length<=2048,400)
          const {id,challenge}=await update(sid,channel,'claim')
          if(id)return json({id})
          // Never hold a row lock while waiting for the external verifier.
          requireState(await guard.verify(input.token,challenge),422)
          return json(await update(sid,channel,'verified',{challenge,device:input.device}))
        }
        if(action.startsWith('peel/')&&uuid.test(action.slice(5))){
          const next=await update(sid,channel,action)
          return next?json(next):finish(204)
        }
        const text=action==='message'||action==='username'||action==='nearby'
        requireState(text||['start','stop','pause','resume','acknowledge','close'].includes(action)||/^read\/[1-9]\d{0,15}$/.test(action)||
          action.startsWith('shown/')&&uuid.test(action.slice(6)))
        await update(sid,channel,action,text?await body(req,action==='nearby'?3000:320):undefined)
        return finish(204)
      }
      requireState(get,405)
      // Bound the query and charge one credit per requested seat, including misses.
      if(action.startsWith('portraits/')){
        const list=action.slice(10)
        requireState(/^[1-9]\d{0,9}(?:,[1-9]\d{0,9}){1,3}$/.test(list))
        const ids=list.split(',').map(Number)
        requireState(new Set(ids).size===ids.length&&ids.every(id=>id<=2147483647))
        const result=await readContent(pool,owner,sid,clock(),{portraits:ids})
        requireState(result)
        requireState(result.allowed,429)
        const records=new Map(result.faces?.map(row=>[row.id,row]))
        const images=await Promise.all(ids.map(async id=>{
          const row=records.get(id)
          const face=store.byKey.get(row?.portrait)
          requireState(face)
          const bytes=await artwork(face.src)
          const decoration=Buffer.from(row.slot===null?decorationContent(data,id):'')
          const header=Buffer.alloc(7)
          header[0]=face.flip?1:0
          header.writeUInt16BE(decoration.length,1)
          header.writeUInt32BE(bytes.length,3)
          return [header,decoration,bytes]
        }))
        res.setHeader('Content-Type','application/octet-stream')
        return res.end(Buffer.concat(images.flat()))
      }
      const portrait=/^portrait\/([1-9]\d{0,9})(\/detail|\/profile)?$/.exec(action)
      const media=action.startsWith('media/')&&uuid.test(action.slice(6))
      const collection=action.match(collectionRoute)
      requireState(media||portrait||collection||action==='roster'||action==='help'||inboxRoute.test(action))
      if(portrait)requireState(Number(portrait[1])<=2147483647)
      const content=await readContent(pool,owner,sid,clock(),{
        media:media?action.slice(6):null,portrait:portrait?.[1],roster:action==='roster',collection
      })
      requireState(content)
      requireState(content.allowed,429)
      let key=content.media
      if(action==='help')return json(helpContent(data))
      if(inboxRoute.test(action)){
        const value=inboxContent(data,content.messageOffset??0,action,content.priorityAt??undefined)
        requireState(value)
        return json(value)
      }
      if(action==='roster')return json({size:store.order.length,ids:content.ids,usernames:content.usernames??{},
        collection:collectionCards(data,content.collection??[])})
      if(collection)key=collectionArt(data,content.collection,collection)
      if(portrait){
        const row=content.face
        const face=store.byKey.get(row?.portrait)
        requireState(face)
        if(portrait[2]==='/profile'){
          const profile=characterProfile(face)
          requireState(profile)
          return json(profile)
        }
        if(face.flip)res.setHeader('X-Flip','1')
        if(row.slot===null)res.setHeader('X-Decoration',decorationContent(data,portrait[1]))
        key=portrait[2]?face.detail:face.src
      }
      requireState(key)
      const bytes=await artwork(key)
      res.setHeader('Content-Type','image/webp')
      res.end(bytes)
    }catch(error){
      if(res.headersSent||res.destroyed)return res.end()
      finish([400,403,404,405,409,413,422,429].includes(error.status)?error.status:503)
    }
  }
}
