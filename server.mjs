import {prepareStory} from './milestones.mjs'
import {gamePage,openingHash} from './opening.mjs'
import http from 'node:http'
import {randomUUID} from 'node:crypto'
import fs from 'node:fs'
import {fileURLToPath} from 'node:url'
import {isIPv4} from 'node:net'
import {openCrowd} from './crowd.mjs'
import {artworkReader,openingPortraits,characterProfile,checkNotices,decorationContent,helpContent,assignmentContent,inboxRoute,inboxContent,mailFor,
  collectionRoute,collectionArt,collectionCards,discoveryOrder,portraitIds,portraitFrame} from './roster.mjs'
import {localCatalogue} from './catalogue.mjs'
import {screenReader,variantCookie} from './screens.mjs'
import {game,playLease,settleViews} from './game.mjs'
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

export function createServer(catalogue,dir,{sample=false,debug=false,previewFlags,clock=Date.now,
  guard=debug?null:protection(sample?'sample':'r2',process.env)}={}){
  if(debug&&process.env.NODE_ENV==='production')throw Error('Debug mode requires local development')
  const data=prepareStory(catalogue.data)
  checkNotices(data)
  if(previewFlags&&(debug||process.env.NODE_ENV==='production'||!Array.isArray(previewFlags)||
    !previewFlags.every(id=>data.milestones.some(m=>m.id===id))))throw Error('Invalid story preview')
  const crowd=debug?null:openCrowd(previewFlags?null:dir,data.portraits,data.roster,data,clock)
  let synthetic
  if(previewFlags){
    const visitor=crowd.visit()
    synthetic=visitor.cookie
    crowd.assign(synthetic,visitor.seed,{},randomUUID())
    crowd.flags(synthetic,()=>previewFlags)
  }
  const preloads=[...routes].filter(name=>name.endsWith('.mjs')&&!['world.mjs','layout.mjs','resolution.mjs'].includes(name))
    .map(name=>'<link rel="modulepreload" href="/'+name+'">').join('\n')
  const home=gamePage(fs.readFileSync(root+'public/index.html','utf8')).replace('</head>',preloads+'\n</head>')
  const screen=screenReader(data,key=>catalogue.read(key),cookie=>crowd?.assigned(cookie),
    (cookie,choose)=>crowd.flags(cookie,choose),
    debug?undefined:home)
  const faces=debug?data.portraits:discoveryOrder(data.portraits,data.roster)
  const inspect=debugReader(data,faces,key=>catalogue.read(key),clock)
  const thumbnails=artworkReader(catalogue)
  const sessions=new Map(),visitors=new Map(),limits=new Map()
  const cookieName=synthetic?'previewFan':sample?'sampleFan':'fan'
  const cookiePattern=new RegExp('^'+cookieName+'=([a-f0-9]{64}(?:[.][a-f0-9]{64})?)$')
  const ownerCookie=value=>cookieName+'='+value+'; Path=/; Max-Age=34560000; HttpOnly; SameSite=Lax'+(process.env.NODE_ENV==='production'?'; Secure':'')
  function visitorCookie(header){
    // Local sample servers share a host across ports. A stale, narrower
    // path can precede the game cookie set at the root on every opening.
    const pairs=header.split(/;\s*/)
    if(sample)pairs.reverse()
    for(const pair of pairs){
      const match=cookiePattern.exec(pair)
      if(match)return match[1]
    }
  }
  function checkpoint(s){
    if(!s.preview&&s.dirty){
      if(s.play.id)crowd.saveProgress(s.play.id,s.play.snapshot())
      else if(s.play.blownMs||s.play.messageOffset||s.play.activeMs)crowd.saveApplicant(s.cookie,s.seed,s.play.snapshot())
      s.dirty=false
    }
  }
  function allocation(s){
    if(s.preview)return
    if(s.play.id){
      if(!crowd.unread(s.play.id))return
      return {letter:assignmentContent(data)}
    }
    return {blown:s.play.blownMs,goal:data.rules.goal,siteKey:guard.siteKey,challenge:s.challenge}
  }
  function state(s){return {...s.play.state(),allocation:allocation(s)}}
  function registry(preview){
    const size=crowd.size
    const ids=preview?Array.from({length:Math.min(preview,size)},(_,i)=>i+1):crowd.roster()
    return {size,ids}
  }
  function snapshot(s,peer,count){
    const events=peer.events,total=s.preview||crowd.total
    peer.events={}
    if(s.play.id&&data.screens?.some(s=>s.program?.mail))events.mailbox=s.play.mailbox()
    if(Number(count)!==total)events.roster=registry(s.preview)
    return {events,total,visible:peer.visible,blowing:peer.blowing,blown:s.play.blownMs,id:s.play.id,
      message:s.preview?'':crowd.message(s.play.id),username:s.preview?'':crowd.username(s.play.id),
      nearby:peer.nearby?crowd.messages(peer.nearby):[]}
  }
  function advance(s,now){
    const {elapsed,installed}=settleViews(s.play,[...s.peers.values()],s.last,now)
    if(elapsed){
      s.dirty=true
      if(installed!==undefined&&data.rules.rotate&&!s.preview)
        crowd.recordInstallation(installed,s.owner,now,()=>checkpoint(s))
      else{
        if(s.preview&&installed!==undefined&&!s.models.includes(installed))s.models.push(installed)
        checkpoint(s)
      }
    }
    s.last=Math.max(now,s.last)
    s.expires=now+120000
  }
  function expire(now){
    for(const [address,limit] of limits)if(limit.until<=now)limits.delete(address)
    for(const [sid,s] of sessions)if(s.expires<=now){
      sessions.delete(sid)
      if(!s.preview)visitors.delete(s.owner)
    }
  }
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
    const challengePolicy="script-src 'self' "+openingHash+(guard?.siteKey?" https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; ":"; ")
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
    if(debug&&get&&file==='index.html'){
      res.setHeader('Content-Type',mime.html)
      return res.end(home)
    }
    if(get&&path==='/neoprint.js'){
      res.setHeader('Content-Type',mime.js)
      return fs.createReadStream(fileURLToPath(import.meta.resolve('@neoprintjs/core')))
        .on('error',()=>res.headersSent?res.destroy():finish(404)).pipe(res)
    }
    if(get&&routes.has(file)&&file!=='index.html'){
      res.setHeader('Content-Type',mime[file.split('.').pop()])
      const stream=fs.createReadStream(root+'public/'+file)
      stream.on('error',()=>res.headersSent?res.destroy():finish(404))
      return stream.pipe(res)
    }
    const now=clock()
    const address=req.socket.remoteAddress
    const cookie=synthetic??visitorCookie(req.headers.cookie??'')
    function restore(device){
      const value=crowd.restoreDevice(device)
      if(!value)return false
      const variant=variantCookie(data,crowd.flags(value))
      res.setHeader('Set-Cookie',[ownerCookie(value),variant].filter(Boolean))
      json({restored:true})
      return true
    }
    try{
      if(await screen(req,res,cookie))return
      if(path.startsWith(debugPath))return await inspect(req,res,address)
      if(debug)return finish(404)
      expire(now)
      if(get&&path==='/events'){
        const params=new URLSearchParams(query)
        const preview=Number(params.get('preview'))
        const viewId=params.get('view')??randomUUID()
        if(params.has('view')){
          if(params.size!==1||!/^[a-f0-9-]{36}$/.test(viewId))return finish(404)
        }else if(params.size&&(!sample||!Number.isSafeInteger(preview)||preview<1))return finish(404)
        let s=preview?undefined:visitors.get(crowd.ownerKey(cookie))
        let value=cookie
        const replaced=s&&[...s.peers.values()].find(peer=>peer.viewId===viewId)
        let active=0
        for(const game of sessions.values())for(const tab of game.peers.values())
          if(tab.address===address&&tab!==replaced&&tab.until>=now)active++
        if(active>=64)return finish(429)
        if(!s){
          const limit=limits.get(address)
          if(limit&&limit.until>now){
            if(++limit.count>12)return finish(429)
          }else limits.set(address,{count:1,until:now+60000})
          const visitor=preview?{id:Math.min(3,preview),seed:preview}:crowd.visit(cookie)
          value=visitor.cookie
          const first=preview?data.models.find(m=>m.name===params.get('model')):undefined
          const play=game(data,visitor.id,visitor.seed,visitor.state,first,undefined,
            preview?undefined:()=>crowd.flags(visitor.cookie))
          s={play,preview,cookie:visitor.cookie,seed:visitor.seed,challenge:randomUUID(),
            peers:new Map(),last:now,credits:120,updated:now}
          sessions.set(play.sid,s)
          if(preview)s.models=[play.modelIndex]
          else{
            s.owner=crowd.ownerKey(value)
            visitors.set(s.owner,s)
          }
        }
        if(!preview)res.setHeader('Set-Cookie',ownerCookie(value))
        advance(s,now)
        if(replaced)s.peers.delete(replaced.channel)
        if(s.peers.size>=8){
          for(const [key,tab] of s.peers)if(tab.until<now){s.peers.delete(key);break}
          if(s.peers.size>=8)return finish(429)
        }
        const channel=randomUUID()
        s.peers.set(channel,{channel,viewId,address,visible:false,blowing:false,events:{},until:now+playLease})
        const initial={...state(s),channel,viewId,portraitBatch:4,total:preview||crowd.total,message:preview?'':crowd.message(s.play.id),
          username:preview?'':crowd.username(s.play.id),roster:registry(preview),registryNotice:data.registryNotice}
        initial.opening=openingPortraits(req.headers['x-opening-view'],initial,s,data,
          id=>preview?crowd.preview(id):crowd.portrait(id),thumbnails.cached)
        return json(initial)
      }
      const route=/^\/events\/([0-9a-f-]{36})\/(.+)$/.exec(path)
      const s=route&&sessions.get(route[1])
      if(!s||!s.preview&&(!cookie||crowd.ownerKey(cookie)!==s.owner)||query!==undefined)return finish(404)
      const action=route[2]
      const count=req.headers['x-population']
      const combined=count!==undefined&&(action==='stop'||action==='nearby')
      if(req.method==='POST'){
        const peer=s.peers.get(req.headers['x-play'])
        if(!peer)return finish(403)
        if(action==='device'){
          if(s.preview||s.play.id)return finish(403)
          if(Number(req.headers['content-length'])!==32)return finish(400)
          let device=''
          for await(const chunk of req)device+=chunk
          if(!/^[a-f0-9]{32}$/.test(device))return finish(400)
          if(!s.peers.has(peer.channel)||s.play.id)return finish(403)
          if(peer.checkedDevice)return finish(429)
          peer.checkedDevice=true
          if(!restore(device))json({duplicate:false})
          return
        }
        if(action==='close'){
          advance(s,now)
          s.peers.delete(peer.channel)
          return finish(204)
        }
        if(action==='sync'||combined){
          if(action!=='nearby'&&(req.headers['transfer-encoding']||Number(req.headers['content-length']??0)!==0))return finish(400)
          if(count!==undefined&&(!/^\d{1,10}$/.test(count)||Number(count)>2147483647))return finish(400)
          if(action==='sync'){
            advance(s,now)
            peer.until=now+playLease
            return json(snapshot(s,peer,count))
          }
        }
      }
      if(req.method==='POST'&&action==='claim'){
        const peer=s.peers.get(req.headers['x-play'])
        if(!peer||s.preview)return finish(403)
        if(s.play.id)return json({id:s.play.id})
        advance(s,now)
        if(s.play.blownMs<data.rules.goal||s.verifying)return finish(409)
        const length=Number(req.headers['content-length'])
        if(!Number.isInteger(length)||length>2500)return finish(413)
        let body=''
        for await(const chunk of req)body+=chunk
        let input
        try{input=JSON.parse(body)}catch{return finish(400)}
        if(typeof input?.device!=='string'||!(/^[a-f0-9]{32}$/).test(input.device)||
          typeof input.token!=='string'||!input.token||input.token.length>2048)return finish(400)
        if(s.verifying||s.play.id||!s.peers.has(peer.channel))return finish(409)
        if(clock()<s.nextAttempt)return finish(429)
        s.verifying=true
        s.nextAttempt=clock()+2000
        try{
          if(!await guard.verify(input.token,s.challenge))return finish(422)
          if(!s.peers.has(peer.channel))return finish(409)
          const id=crowd.assign(s.cookie,s.seed,s.play.snapshot(),input.device)
          if(!id){
            if(!restore(input.device))return finish(409)
            return
          }
          s.play.assign(id)
          for(const tab of s.peers.values())tab.events.ownership={id,allocation:allocation(s),total:crowd.total}
          return json({id})
        }finally{s.verifying=false}
      }
      if(req.method==='POST'&&/^read\/[1-9]\d{0,15}$/.test(action)){
        if(!s.peers.has(req.headers['x-play']))return finish(403)
        if(!s.play.readMessage(Number(action.slice(5))))return finish(409)
        s.dirty=true
        checkpoint(s)
        for(const tab of s.peers.values())tab.events.mailbox=s.play.mailbox()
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
          if(ids.length>144||ids.some(id=>!Number.isSafeInteger(id)||id<1||id>2147483647))return finish(400)
          if(clock()<peer.nextRead)return finish(429)
          peer.nextRead=clock()+100
          peer.nearby=ids
          if(combined){
            const at=clock()
            advance(s,at)
            peer.until=at+playLease
            return json(snapshot(s,peer,count))
          }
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
        }
        return finish(204)
      }
      if(req.method==='POST'&&(/^(start|stop|pause|resume|(?:shown|peel)\/[0-9a-f-]{36})$/.test(action))){
        const peer=s.peers.get(req.headers['x-play'])
        if(!peer)return finish(403)
        advance(s,now)
        peer.until=now+playLease
        if(action==='pause'){
          peer.visible=peer.blowing=false
          checkpoint(s)
        }else if(action==='resume'){
          peer.visible=true
          peer.events={sync:state(s)}
        }else if(!peer.visible)return finish(409)
        else if(action.startsWith('peel/')){
          const next=s.play.peel(action.slice(5),peer.blowing)
          if(next){
            s.dirty=true
            checkpoint(s)
            for(const other of s.peers.values())if(other!==peer&&other.visible)other.events.phrase=next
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
          if(combined)return json(snapshot(s,peer,count))
        }
        return finish(204)
      }
      if(!get)return finish(405)
      if(action==='roster'){
        const roster=registry(s.preview)
        roster.collection=collectionCards(data,s.preview?s.models:crowd.collection())
        if(!s.preview)roster.usernames=crowd.usernames(roster.ids)
        return json(roster)
      }
      if(action==='help')return json(helpContent(data))
      if(inboxRoute.test(action)){
        const content=inboxContent(mailFor(data,()=>crowd.flags(s.cookie)),s.play.messageOffset,action,s.play.priorityAt)
        return content?json(content):finish(404)
      }
      // Allow a whole viewport to arrive at once, then pace further reads.
      function spend(cost){
        s.credits=Math.min(120,s.credits+Math.max(0,now-s.updated)/50)
        s.updated=now
        if(s.credits<cost)return false
        s.credits-=cost
        return true
      }
      const portrait=id=>s.preview?crowd.preview(id):crowd.portrait(id)
      const ids=portraitIds(action)
      if(ids){
        if(!spend(ids.length))return finish(429)
        if(ids.some(id=>id>(s.preview||crowd.total)))return finish(404)
        const frames=await Promise.all(ids.map(async id=>{
          const face=portrait(id)
          return portraitFrame(face,await thumbnails(face.src),face.decoration?decorationContent(data,id):'')
        }))
        res.setHeader('Content-Type','application/octet-stream')
        return res.end(Buffer.concat(frames.flat()))
      }
      const match=/^portrait\/([1-9]\d{0,15})(\/detail|\/profile)?$/.exec(action)
      const collection=action.match(collectionRoute)
      let key,profile
      if(match){
        const id=Number(match[1])
        if(!Number.isSafeInteger(id)||id>(s.preview||crowd.total))return finish(404)
        const face=portrait(id)
        if(match[2]==='/profile')profile=characterProfile(face)
        else{
          key=match[2]?face.detail:face.src
          if(face.flip)res.setHeader('X-Flip','1')
          if(face.decoration)res.setHeader('X-Decoration',decorationContent(data,id))
        }
      }else if(collection){
        const number=Number(collection[1])
        key=collectionArt(data,s.preview?s.models[number-1]:crowd.discoveredModel(number),collection)
      }
      else if(action.startsWith('media/'))key=s.play.assets.get(action.slice(6))
      if(!key&&!profile)return finish(404)
      if(!spend(1))return finish(429)
      if(profile)return json(profile)
      const bytes=match&&!match[2]?await thumbnails(key):await catalogue.read(key)
      res.setHeader('Content-Type','image/webp')
      res.end(bytes)
    }catch{
      if(res.headersSent)res.destroy()
      else finish(503)
    }
  })
  server.on('close',()=>crowd?.close())
  return server
}

if(import.meta.main){
  const args=process.argv.slice(2)
  const debug=args.at(-1)==='--debug'
  const simulate=args.at(-1)==='--story-preview'
  if(debug||simulate)args.pop()
  const bind=args[3]??'127.0.0.1'
  const local=isIPv4(bind)&&/^(127\.0\.0\.1$|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(bind)
  if(!local||args[0]!=='--port'||args[1]!=='auto'||!(args.length===2||args.length===4&&args[2]==='--host')){
    throw Error('Use npm run dev -- --port auto [--host PRIVATE_IPV4 | --debug]')
  }
  const mode=process.env.CATALOGUE_MODE??'sample'
  const sample=mode==='sample'
  if((debug||simulate)&&(bind!=='127.0.0.1'||!['sample','local'].includes(mode)))
    throw Error('Debug mode requires loopback and a sample or local catalogue')
  const previewFlags=simulate?JSON.parse(fs.readFileSync(root+'.local/preview-flags.json','utf8')):undefined
  if(simulate&&!Array.isArray(previewFlags))throw Error('Expected an array of preview flags')
  const guard=debug?null:protection(simulate?'sample':mode,process.env)
  const server=createServer(await source(mode),root+(sample?'.local/sample':'.local'),{sample,debug,guard,previewFlags})
  server.listen(0,bind,()=>console.log('http://'+bind+':'+server.address().port+'/'))
}
