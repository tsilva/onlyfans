import http from 'node:http'
import {randomUUID} from 'node:crypto'
import fs from 'node:fs'
import {fileURLToPath} from 'node:url'
import {isIPv4} from 'node:net'
import {openCrowd} from './crowd.mjs'
import {characterProfile,checkNotices,decorationContent,helpContent,assignmentContent,inboxRoute,inboxContent,
  collectionRoute,collectionArt,collectionCards,discoveryOrder} from './roster.mjs'
import {localCatalogue} from './catalogue.mjs'
import {screenReader} from './screens.mjs'
import {game} from './game.mjs'
import {debugPath,debugReader} from './debug.mjs'
import {protection} from './turnstile.mjs'
import {messageText,usernameText} from './public/speech.mjs'

const root=fileURLToPath(new URL('.',import.meta.url))
const mime={html:'text/html; charset=utf-8',js:'text/javascript',mjs:'text/javascript',css:'text/css',webp:'image/webp',png:'image/png'}
const routes=new Set(['index.html','crowd.css','play.js','layout.mjs','world.mjs','motion.mjs','resolution.mjs','fans.mjs','speech.mjs','allocation.mjs',
  'art/of.png','art/share.png',
  ...['sky','sky-portrait','title','title-750','title-1125','eye','hat','hand','soot'].map(name=>'art/'+name+'.webp')])

export async function source(mode){
  if(mode==='sample'&&process.env.NODE_ENV!=='production')return localCatalogue(root+'sample')
  if(!process.env.CI){
    if(mode==='local'&&process.env.NODE_ENV!=='production')return localCatalogue(root+'.local/catalogue')
    if(mode==='r2'){
      const {r2,readR2}=await import('./r2.mjs')
      return readR2(r2(process.env))
    }
  }
  throw Error('Invalid catalogue mode for this environment')
}

export function createServer(catalogue,dir,{sample=false,debug=false,clock=Date.now,
  guard=debug?null:protection(sample?'sample':'r2',process.env)}={}){
  if(debug&&process.env.NODE_ENV==='production')throw Error('Debug mode requires local development')
  const {data}=catalogue
  checkNotices(data)
  const crowd=debug?null:openCrowd(dir,data.portraits,data.roster)
  const screen=screenReader(data,key=>catalogue.read(key),cookie=>crowd?.assigned(cookie),
    (cookie,item,last)=>crowd.interact(cookie,item,last),
    (cookie,item,step)=>crowd.milestone(cookie,item,step),
    debug?undefined:fs.readFileSync(root+'public/index.html','utf8'))
  const faces=debug?data.portraits:discoveryOrder(data.portraits,data.roster)
  const inspect=debugReader(data,faces,key=>catalogue.read(key),clock)
  const sessions=new Map(),visitors=new Map(),limits=new Map()
  const streams=new Set()
  let closed=false
  const cookieName=sample?'sampleFan':'fan'
  const cookiePattern=new RegExp('(?:^|;\\s*)'+cookieName+'=([a-f0-9]{64})(?:;|$)')
  function send(peer,name,value){
    peer.res.write('event: '+name+'\ndata: '+JSON.stringify(value)+'\n\n')
  }
  function checkpoint(s){
    if(!s.preview&&s.dirty){
      if(s.play.id)crowd.saveProgress(s.play.id,s.play.snapshot())
      else if(s.play.blownMs||s.play.messageOffset||s.play.collection.length>1)crowd.saveApplicant(s.cookie,s.seed,s.play.snapshot())
      s.dirty=false
      s.unsaved=0
    }
  }
  function allocation(s){
    if(s.preview)return
    if(s.play.id){
      if(!crowd.unread(s.play.id))return
      return {letter:assignmentContent(data)}
    }
    return {blown:s.play.blownMs,goal:data.rules.goal,siteKey:guard.siteKey,challenge:s.challenge,duplicate:s.duplicate}
  }
  function state(s){return {...s.play.state(),allocation:allocation(s)}}
  function registry(preview){
    const size=crowd.size
    const ids=preview?Array.from({length:Math.min(preview,size)},(_,i)=>i+1):crowd.roster()
    return {size,ids}
  }
  // One clock and one motor per claim, even with multiple streams open.
  // Settle elapsed time before changing a tab's visibility or motor state.
  function advance(s,now){
    const ms=Math.max(0,now-s.last)
    s.last=now
    const visible=[...s.peers.values()].filter(p=>p.visible)
    if(!ms||!visible.length)return
    const before=s.play.blownMs
    const changes=s.play.advance(ms,visible.some(p=>p.blowing))
    s.dirty=true
    s.unsaved+=ms
    const updates=Object.entries(changes)
    if(s.unsaved>=5000||updates.length||before<data.rules.goal&&s.play.blownMs===data.rules.goal)checkpoint(s)
    if(before!==s.play.blownMs)for(const peer of visible)send(peer,'blown',s.play.blownMs)
    for(const [name,value] of updates){
      for(const peer of visible){
        if(name==='transition')peer.blowing=false
        send(peer,name,value)
      }
    }
  }
  function tick(){
    const now=clock()
    for(const [address,limit] of limits)if(limit.until<=now)limits.delete(address)
    for(const [sid,s] of sessions){
      if(s.peers.size)advance(s,now)
      else if(s.expires<=now){
        sessions.delete(sid)
        if(!s.preview)visitors.delete(s.cookie)
      }
    }
    const total=crowd.total
    let roster
    for(const peer of streams){
      if(!peer.s.preview&&peer.count!==total){
        peer.count=total
        send(peer,'roster',roster??=registry())
        peer.res.write('data: '+total+'\n\n')
      }
      if(now>=peer.heartbeat){
        peer.res.write(': heartbeat\n\n')
        peer.heartbeat=now+25000
      }
    }
  }
  const timer=debug?null:setInterval(tick,500).unref()
  const server=http.createServer(async(req,res)=>{
    const finish=status=>{res.writeHead(status);res.end()}
    const json=value=>{
      res.setHeader('Content-Type','application/json')
      res.end(JSON.stringify(value))
    }
    res.setHeader('Cache-Control','private, no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    const challengePolicy=guard?.siteKey?"script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; ":""
    res.setHeader('Content-Security-Policy',challengePolicy+"default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'")
    const host=server.address().address+':'+server.address().port
    if(debug&&server.address().address!=='127.0.0.1')return finish(403)
    if(req.headers.host!==host||req.headers.origin&&req.headers.origin!=='http://'+host||
      req.headers['sec-fetch-site']==='cross-site'&&req.url.startsWith('/events'))return finish(403)
    const [path,query]=req.url.split('?')
    const get=req.method==='GET'
    const file=path==='/'?'index.html':path.slice(1)
    if(debug&&get&&file==='index.html'&&!new URLSearchParams(query).has('debug')){
      res.setHeader('Location','/?debug=1')
      return finish(302)
    }
    if(get&&path==='/neoprint.js'){
      res.setHeader('Content-Type',mime.js)
      return fs.createReadStream(fileURLToPath(import.meta.resolve('@neoprintjs/core')))
        .on('error',()=>res.headersSent?res.destroy():finish(404)).pipe(res)
    }
    if(get&&routes.has(file)&&(debug||file!=='index.html')){
      res.setHeader('Content-Type',mime[file.split('.').pop()])
      const stream=fs.createReadStream(root+'public/'+file)
      stream.on('error',()=>res.headersSent?res.destroy():finish(404))
      return stream.pipe(res)
    }
    const now=clock()
    const address=req.socket.remoteAddress
    const cookie=req.headers.cookie?.match(cookiePattern)?.[1]
    try{
      if(await screen(req,res,cookie))return
      if(path.startsWith(debugPath))return await inspect(req,res,address)
      if(debug)return finish(404)
      if(get&&path==='/events'){
        const params=new URLSearchParams(query)
        const preview=Number(params.get('preview'))
        const viewId=params.get('view')??randomUUID()
        if(params.has('view')){
          if(params.size!==1||!/^[a-f0-9-]{36}$/.test(viewId))return finish(404)
        }else if(params.size&&(!sample||!Number.isSafeInteger(preview)||preview<1))return finish(404)
        const previous=preview?undefined:visitors.get(cookie)
        const replaced=previous&&[...previous.peers.values()].find(peer=>peer.viewId===viewId)
        const active=[...streams].filter(p=>p.address===address&&p!==replaced).length
        if(active>=64||(!replaced&&previous?.peers.size>=8))return finish(429)
        let s=sessions.get(req.headers['last-event-id'])
        if(!s||s.preview!==preview||s.cookie!==(preview?undefined:cookie))
          s=previous
        if(!s){
          const limit=limits.get(address)
          if(limit&&limit.until>now){
            if(++limit.count>12)return finish(429)
          }else limits.set(address,{count:1,until:now+60000})
          const visitor=preview?{id:Math.min(3,preview),seed:preview}:crowd.visit(cookie)
          const first=preview?data.models.find(m=>m.name===params.get('model')):undefined
          const play=game(data,visitor.id,visitor.seed,visitor.state,first)
          s={play,preview,cookie:visitor.cookie,seed:visitor.seed,challenge:randomUUID(),
            peers:new Map(),last:now,unsaved:0,credits:120,updated:now}
          sessions.set(play.sid,s)
          if(!preview)visitors.set(visitor.cookie,s)
        }
        if(!preview)res.setHeader('Set-Cookie',cookieName+'='+s.cookie+'; Path=/; Max-Age=34560000; HttpOnly; SameSite=Lax'+(process.env.NODE_ENV==='production'?'; Secure':''))
        advance(s,now)
        if(replaced){
          streams.delete(replaced)
          s.peers.delete(replaced.channel)
          replaced.res.end()
        }
        const channel=randomUUID()
        const peer={res,s,channel,viewId,address,count:preview||crowd.total,heartbeat:now+25000,visible:false,blowing:false}
        streams.add(peer)
        s.peers.set(channel,peer)
        res.on('close',()=>{
          const now=clock()
          advance(s,now)
          streams.delete(peer)
          s.peers.delete(channel)
          checkpoint(s)
          s.expires=now+120000
          if(closed&&!streams.size)crowd.close()
        })
        res.writeHead(200,{'Content-Type':'text/event-stream','Connection':'keep-alive'})
        res.write('retry: 1800\nid: '+s.play.sid+'\n')
        send(peer,'session',{...state(s),channel,viewId,message:preview?'':crowd.message(s.play.id),
          username:preview?'':crowd.username(s.play.id),roster:registry(preview),registryNotice:data.registryNotice})
        res.write('data: '+peer.count+'\n\n')
        tick()
        return
      }
      const route=/^\/events\/([0-9a-f-]{36})\/(.+)$/.exec(path)
      const s=route&&sessions.get(route[1])
      if(!s||!s.preview&&(!cookie||cookie!==s.cookie)||query!==undefined)return finish(404)
      const action=route[2]
      if(req.method==='POST'&&action==='claim'){
        const peer=s.peers.get(req.headers['x-play'])
        if(!peer||s.preview)return finish(403)
        if(s.play.id)return json({id:s.play.id})
        advance(s,now)
        if(s.play.blownMs<data.rules.goal||s.verifying)return finish(409)
        if(s.duplicate)return finish(403)
        const length=Number(req.headers['content-length'])
        if(!Number.isInteger(length)||length>2500)return finish(413)
        let body=''
        for await(const chunk of req)body+=chunk
        let input
        try{input=JSON.parse(body)}catch{return finish(400)}
        if(typeof input?.device!=='string'||!(/^[a-f0-9]{32}$/).test(input.device)||
          typeof input.token!=='string'||!input.token||input.token.length>2048)return finish(400)
        if(s.verifying||s.play.id||!s.peers.has(peer.channel)||s.duplicate)return finish(409)
        if(clock()<s.nextAttempt)return finish(429)
        s.verifying=true
        s.nextAttempt=clock()+2000
        try{
          if(!await guard.verify(input.token,s.challenge))return finish(422)
          if(!s.peers.has(peer.channel))return finish(409)
          const id=crowd.assign(s.cookie,s.seed,s.play.snapshot(),input.device)
          if(id)s.play.assign(id)
          else s.duplicate=true
          for(const tab of s.peers.values())send(tab,'ownership',{id,allocation:allocation(s),total:crowd.total})
          tick()
          return json({id})
        }finally{s.verifying=false}
      }
      if(req.method==='POST'&&/^read\/[1-9]\d{0,15}$/.test(action)){
        if(!s.peers.has(req.headers['x-play']))return finish(403)
        if(!s.play.readMessage(Number(action.slice(5))))return finish(409)
        s.dirty=true
        checkpoint(s)
        for(const tab of s.peers.values())send(tab,'mailbox',s.play.mailbox())
        return finish(204)
      }
      if(req.method==='POST'&&action==='acknowledge'){
        if(!s.peers.has(req.headers['x-play'])||!s.play.id||s.preview)return finish(403)
        crowd.acknowledge(s.play.id)
        return finish(204)
      }
      if(req.method==='POST'&&(action==='message'||action==='username'||action==='nearby')){
        const channel=req.headers['x-play']
        const peer=s.peers.get(channel)
        if(!peer||s.preview||(action!=='nearby'&&!s.play.id))return finish(403)
        // Bound the body before buffering. Browser string uploads have a known length.
        const size=Number(req.headers['content-length'])
        if(!Number.isInteger(size)||size>(action==='nearby'?3000:320))return finish(413)
        const chunks=[]
        for await(const chunk of req)chunks.push(chunk)
        if(!s.peers.has(channel))return finish(403)
        let body
        try{body=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))}
        catch{return finish(400)}
        if(action==='nearby'){
          // A viewport spans at most ten rows and columns plus a one-seat border.
          const ids=body.split(',').map(Number)
          if(ids.length>144||ids.some(id=>!Number.isSafeInteger(id)||id<1))return finish(400)
          if(clock()<peer.nextRead)return finish(429)
          peer.nextRead=clock()+100
          peer.nearby=new Set(ids)
          send(peer,'nearby',crowd.messages(ids))
        }else{
          const id=s.play.id,rename=action==='username'
          const value=rename?usernameText(body,id):messageText(body)
          if(value===null)return finish(400)
          const limit=rename?'nextRename':'nextEdit'
          if(clock()<s[limit])return finish(429)
          s[limit]=clock()+1000
          if(rename){
            if(!crowd.setUsername(id,value))return finish(409)
          }else crowd.setMessage(id,value)
          const speech={id,text:crowd.message(id),username:crowd.username(id)}
          for(const listener of streams){
            if(listener.s===s||listener.nearby?.has(id))send(listener,'speech',speech)
          }
        }
        return finish(204)
      }
      if(req.method==='POST'&&(/^(start|stop|pause|resume|(?:shown|peel)\/[0-9a-f-]{36})$/.test(action))){
        const peer=s.peers.get(req.headers['x-play'])
        if(!peer)return finish(403)
        advance(s,now)
        if(action==='pause'){
          peer.visible=peer.blowing=false
          checkpoint(s)
        }else if(action==='resume'){
          peer.visible=true
          send(peer,'sync',state(s))
        }else if(!peer.visible)return finish(409)
        else if(action.startsWith('peel/')){
          const next=s.play.peel(action.slice(5),peer.blowing)
          if(next){
            s.dirty=true
            checkpoint(s)
            for(const other of s.peers.values())if(other!==peer&&other.visible)send(other,'phrase',next)
            return json(next)
          }
        }else if(action.startsWith('shown/')){
          if(s.play.shown(action.slice(6))){
            s.dirty=true
            checkpoint(s)
          }
        }else{
          peer.blowing=action==='start'&&!s.play.busy
          if(action==='stop'&&!s.play.id)checkpoint(s)
        }
        return finish(204)
      }
      if(!get)return finish(405)
      if(action==='roster'){
        const roster=registry(s.preview)
        roster.collection=collectionCards(data,s.play.collection)
        if(!s.preview)roster.usernames=crowd.usernames(roster.ids)
        return json(roster)
      }
      if(action==='help')return json(helpContent(data))
      if(inboxRoute.test(action)){
        const content=inboxContent(data,s.play.messageOffset,action,s.play.priorityAt)
        return content?json(content):finish(404)
      }
      const match=/^portrait\/([1-9]\d{0,15})(\/detail|\/profile)?$/.exec(action)
      const collection=action.match(collectionRoute)
      let key,profile
      if(match){
        const id=Number(match[1])
        if(!Number.isSafeInteger(id)||id>(s.preview||crowd.total))return finish(404)
        const face=s.preview?crowd.preview(id):crowd.portrait(id)
        if(match[2]==='/profile')profile=characterProfile(face)
        else{
          key=match[2]?face.detail:face.src
          if(face.flip)res.setHeader('X-Flip','1')
          if(face.decoration)res.setHeader('X-Decoration',decorationContent(data,id))
        }
      }else if(collection)key=collectionArt(data,s.play.collection,collection)
      else if(action.startsWith('media/'))key=s.play.assets.get(action.slice(6))
      if(!key&&!profile)return finish(404)
      // Allow a whole viewport to arrive at once, then pace further reads.
      s.credits=Math.min(120,s.credits+Math.max(0,now-s.updated)/50)
      s.updated=now
      if(s.credits<1)return finish(429)
      s.credits--
      if(profile)return json(profile)
      const bytes=await catalogue.read(key)
      res.setHeader('Content-Type','image/webp')
      res.end(bytes)
    }catch{
      if(res.headersSent)res.destroy()
      else finish(503)
    }
  })
  server.on('close',()=>{
    clearInterval(timer)
    closed=true
    if(!streams.size)crowd?.close()
  })
  return server
}

if(import.meta.main){
  const args=process.argv.slice(2)
  const debug=args.at(-1)==='--debug'
  if(debug)args.pop()
  const bind=args[3]??'127.0.0.1'
  const local=isIPv4(bind)&&/^(127\.0\.0\.1$|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(bind)
  if(!local||args[0]!=='--port'||args[1]!=='auto'||!(args.length===2||args.length===4&&args[2]==='--host')){
    throw Error('Use npm run dev -- --port auto [--host PRIVATE_IPV4 | --debug]')
  }
  const mode=process.env.CATALOGUE_MODE??'sample'
  const sample=mode==='sample'
  if(debug&&(bind!=='127.0.0.1'||!['sample','local'].includes(mode)))
    throw Error('Debug mode requires loopback and a sample or local catalogue')
  const guard=debug?null:protection(mode,process.env)
  const server=createServer(await source(mode),root+(sample?'.local/sample':'.local'),{sample,debug,guard})
  server.listen(0,bind,()=>console.log('http://'+bind+':'+server.address().port+'/'))
}
