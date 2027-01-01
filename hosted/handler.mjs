import {prepareStory} from '../milestones.mjs'
import {createHash,randomBytes,randomUUID,verify} from 'node:crypto'
import {screenReader} from '../screens.mjs'
import {sessions,requireState} from './session.mjs'
import {prepare,storyProgress,readContent} from './store.mjs'
import {debugPath,debugReader} from '../debug.mjs'
import {artworkReader,openingPortraits,characterProfile,checkNotices,decorationContent,helpContent,inboxRoute,inboxContent,mailFor,
  collectionRoute,collectionArt,collectionCards,portraitIds,portraitFrame} from '../roster.mjs'

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const ownerCookie=value=>'__Host-fan='+value+'; Path=/; Max-Age=34560000; HttpOnly; Secure; SameSite=Lax'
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

// SHA-256 of the authorized reporter's public P-256 SPKI. Rotation requires
// a reviewed release. No report key or signing material ships to browsers.
const reporterPin='b307c694753802c8e5316a3c7ebafe58fe32fb3787b752713c75be1056bb0521'
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')

function signedReport(req,hostname,now,pin){
  if(req.method!=='POST'||req.headers.cookie||req.headers['transfer-encoding']||
    Number(req.headers['content-length']??0)!==0)return false
  const match=/^Report (\d{10})\.([A-Za-z0-9+/]{122}==)\.([A-Za-z0-9+/]{88,96}={0,2})$/.exec(req.headers.authorization??'')
  if(!match||Math.abs(now-Number(match[1])*1000)>30000)return false
  const key=Buffer.from(match[2],'base64')
  if(digest(key)!==pin)return false
  const payload=Buffer.from([req.method,hostname,req.url,match[1]].join('\n'))
  return verify('sha256',payload,{key,format:'der',type:'spki'},Buffer.from(match[3],'base64'))
}

async function counts(pool,data){
  const flags=data.milestones.filter(m=>m.scope!=='global').map(m=>m.id)
  // One achievement per owner and flag. Keep the join inside PostgreSQL
  // so even the application receives only counts, including empty slots.
  const {rows}=await pool.query(`SELECT count(a.flag)::int AS players,
      count(a.flag) FILTER (WHERE a.earned_at IS NULL)::int AS migrated
    FROM unnest($1::text[]) WITH ORDINALITY AS m(flag,position)
    LEFT JOIN fan_game.achievements a ON a.flag=m.flag AND NOT a.shared
    GROUP BY m.position ORDER BY m.position`,[flags])
  return {order:digest(flags.join('\n')),rows}
}

export async function createHandler({pool,catalogue,guard,hostname,home,clock=Date.now,snapshot,reportPin=reporterPin}){
  const data=prepareStory(catalogue.data)
  checkNotices(data)
  const artwork=artworkReader(catalogue)
  const store=await prepare(pool,data,snapshot)
  const screen=screenReader(data,artwork,async cookie=>{
    const {rows}=await pool.query('SELECT id,portrait FROM fan_game.claims WHERE owner=$1',[store.cookies.resolve(cookie)])
    const face=store.byKey.get(rows[0]?.portrait)
    return face&&{...face,id:rows[0].id}
  },(cookie,choose)=>storyProgress(pool,store.cookies.resolve(cookie),data.shared,clock,choose),home)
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
      if(req.url==='/events/report'){
        if(!signedReport(req,hostname,clock(),reportPin))return finish(404)
        return json(await counts(pool,data))
      }
      const token=req.headers.cookie?.match(/(?:^|;\s*)__Host-fan=([^;]+)(?:;|$)/)?.[1]
      const ownerKey=store.cookies.resolve(token)
      const cookie=ownerKey&&token
      if(await screen(req,res,cookie))return
      requireState(req.headers['sec-fetch-site']!=='cross-site',403)
      const address=req.headers['x-vercel-forwarded-for']?.split(',')[0].trim()||req.socket.remoteAddress
      if(req.url.startsWith(debugPath))return await inspect(req,res,store.digest('debug',address))
      const viewId=/^\/events\?view=([a-f0-9-]{36})$/.exec(req.url)?.[1]
      const opening=get&&(req.url==='/events'||viewId!==undefined)
      requireState(cookie||opening)
      const value=cookie||randomBytes(32).toString('hex')
      const owner=ownerKey??store.digest('owner',value)
      const update=(...args)=>transition(owner,...args)
      function deviceReply(result){
        if(!result.restoreCookie)return json(result)
        res.setHeader('Set-Cookie',[ownerCookie(result.restoreCookie),result.variant].filter(Boolean))
        return json({restored:true})
      }
      if(opening){
        const view=req.headers['x-opening-view']
        const state=await update(null,randomUUID(),'open',address,viewId,(state,session)=>
          openingPortraits(view,state,session,data,id=>{
            const pinned=store.pinned.get(id)
            if(pinned&&state.roster.ids[pinned.slot-1]===id)return pinned.face
          },artwork.cached))
        res.setHeader('Set-Cookie',ownerCookie(value))
        return json({...state,portraitBatch:4})
      }
      const [,prefix,sid,...rest]=req.url.split('/')
      requireState(prefix==='events'&&uuid.test(sid))
      const action=rest.join('/')
      if(req.method==='POST'){
        const channel=req.headers['x-play']
        requireState(uuid.test(channel),403)
        const count=req.headers['x-population']
        if(action==='sync'||count!==undefined&&(action==='stop'||action==='nearby')){
          requireState(count===undefined||/^\d{1,10}$/.test(count)&&Number(count)<=2147483647,400)
          if(action!=='nearby')requireState(!req.headers['transfer-encoding']&&Number(req.headers['content-length']??0)===0,400)
          const population=count===undefined?null:Number(count)
          const input=action==='sync'?population:{population,text:action==='nearby'?await body(req,3000):undefined}
          return json(await update(sid,channel,action,input))
        }
        if(action==='device'){
          const device=await body(req,32)
          requireState(/^[a-f0-9]{32}$/.test(device),400)
          return deviceReply(await update(sid,channel,'device',device))
        }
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
          return deviceReply(await update(sid,channel,'verified',{challenge,device:input.device}))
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
        const ids=portraitIds(action)
        requireState(ids)
        const result=await readContent(pool,owner,sid,clock(),{portraits:ids})
        requireState(result)
        requireState(result.allowed,429)
        const records=new Map(result.faces?.map(row=>[row.id,row]))
        const images=await Promise.all(ids.map(async id=>{
          const row=records.get(id)
          const face=store.byKey.get(row?.portrait)
          requireState(face)
          const bytes=await artwork(face.src)
          return portraitFrame(face,bytes,row.slot===null?decorationContent(data,id):'')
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
        media:media?action.slice(6):null,portrait:portrait?.[1],roster:action==='roster',collection:collection?.[1],inbox:inboxRoute.test(action)
      })
      requireState(content)
      requireState(content.allowed,429)
      let key=content.media
      if(action==='help')return json(helpContent(data))
      if(inboxRoute.test(action)){
        const value=inboxContent(mailFor(data,()=>new Set(content.flags)),content.messageOffset??0,action,content.priorityAt??undefined)
        requireState(value)
        return json(value)
      }
      if(action==='roster')return json({size:store.order.length,ids:content.ids,usernames:content.usernames??{},
        collection:collectionCards(data,content.collection??[])})
      if(collection)key=collectionArt(data,content.model,collection)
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
