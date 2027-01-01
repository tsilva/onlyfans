import {randomUUID} from 'node:crypto'
import {characterProfile,letterBody,mailFor,mailPosition} from './roster.mjs'

const step=0x6d2b79f5

export function checkModels({models}){
  const names=new Set()
  for(const {displayName,rpm} of models){
    const name=typeof displayName==='string'&&displayName.trim().toLowerCase()
    if(!name||names.has(name))throw Error('Missing or duplicate fan display name')
    if(!Number.isSafeInteger(rpm)||rpm<=0)throw Error('Invalid fan RPM')
    names.add(name)
  }
}

// Mulberry32 keeps the shuffle reproducible across browsers, including seed 0.
export function* fanSequence(models,seed,first,previous,size=models.length){
  function randomIndex(length){
    seed=(seed+step)>>>0
    let t=Math.imul(seed^(seed>>>15),seed|1)
    t^=t+Math.imul(t^(t>>>7),t|61)
    return Math.floor(((t^(t>>>14))>>>0)/4294967296*length)
  }
  for(;;){
    const remaining=models.slice(0,size)
    size=models.length
    // At a round boundary, keep the last machine out of the first draw.
    const choices=remaining.length===1?remaining:remaining.filter(model=>model!==previous)
    const draw=choices[randomIndex(choices.length)]
    const start=first??draw
    first=undefined
    remaining.splice(remaining.indexOf(start),1)
    yield start
    while(remaining.length){
      previous=remaining.splice(randomIndex(remaining.length),1)[0]
      yield previous
    }
  }
}

// A draw consumes one random number. Jump to the current round and
// replay only its prefix. Keep its original size when the catalogue grows.
function deck(items,seed,saved={},first){
  let {offset=0,start=0,size=items.length,boundary}=saved
  if(size>items.length){
    start=offset
    size=items.length
  }
  const sequence=fanSequence(items,seed+Math.imul(start,step),start===0?first:undefined,items[boundary],size)
  for(let i=start;i<offset;i++)sequence.next()
  let current=sequence.next().value,upcoming=sequence.next().value
  return {
    get value(){return current},
    next(){
      if(++offset===start+size){
        boundary=items.indexOf(current)
        start=offset
        size=items.length
      }
      current=upcoming
      upcoming=sequence.next().value
    },
    position(){
      const position={offset,start,size,boundary}
      if(start===0&&first)position.first=items.indexOf(first)
      return position
    }
  }
}

function specs({displayName,rpm}){return {displayName,rpm}}
export function presentModel(m,art){
  const {blades,span,hub,finish,axis,top,grille,profile,tall}=m
  return {...art(m),rotor:art(m.rotor,'rotor'),...specs(m),blades,span,hub,finish,axis,top,grille,profile,tall}
}

// Durable saves and short-lived session data are separate. Hosted workers
// restore the latter so a receipt can arrive on a different worker.
export function game(data,id,seed,saved={},first,live,progress){
  const {models,events,notes,rules,phrases}=data
  const route=rules.wait-rules.delay
  const spanMs=Math.ceil(route/rules.rate)
  // Old saves used a random first draw. Replay it until that round ends.
  const starter=saved.fans?models[saved.fans.first]:first??models[0]
  const fans=deck(models,seed,saved.fans,starter)
  const lines=deck(rules.opening&&phrases.length>1?phrases.slice(1):phrases,seed^0x74616773,saved.lines)
  const noticeSeed=seed^0x6e6f7465
  let notices=saved.notices&&deck(notes,noticeSeed,saved.notices)
  const seen=new Set(saved.seen)
  const pools=new Map()
  for(const e of events)if(e.pool){
    const position=saved.positions?.[e.id]??(e.slot&&Object.hasOwn(saved,e.slot)?saved[e.slot]:undefined)
    pools.set(e.id,deck(e.pool,seed^0x67756573,position))
  }
  function retained(key){
    const alias=data.legacy?.[key]
    return saved[key]??(alias&&Object.hasOwn(saved,alias)?saved[alias]:undefined)
  }
  let elapsed=retained('elapsed')??0,cycles=retained('cycles')??0,panelShown=retained('panelShown')??false
  let {blownMs=0,activeMs=0,intro=rules.opening,wait=0}=saved
  let {messageOffset=0}=saved
  // Insert priority mail at the first unread position, then keep its number stable.
  const priorityAt=data.priorityLetter?(saved.priorityAt??messageOffset):undefined
  const messageCount=()=>(mailFor(data,progress).inbox?.length??0)+(data.priorityLetter?1:0)
  let cueShown=retained('cueShown')??Boolean(wait&&events.some(e=>!e.once&&e.tracks[0].from===cycles&&seen.has(e.id)))
  // During a rolling upgrade the previous reader may still resume a save.
  function compatible(snapshot){
    for(const key of ['elapsed','cycles','panelShown','cueShown']){
      const alias=data.legacy?.[key]
      if(alias&&!(alias in snapshot))snapshot[alias]=snapshot[key]
    }
    for(const {slot,id} of events)if(slot&&pools.has(id)&&!(slot in snapshot))
      snapshot[slot]=snapshot.positions[id]
    return snapshot
  }
  let bannerId=randomUUID(),bannerShown=false
  const sid=live?.sid??randomUUID(),base='/events/'+sid+'/'
  let assets=new Map()
  function handle(key){
    const token=randomUUID()
    assets.set(token,key)
    return base+'media/'+token
  }
  function art({src,detail,width,sizes}){
    src=handle(src)
    detail=handle(detail)
    return {src,detail,sizes,srcset:src+' '+width+'w, '+detail+' '+(width*2)+'w'}
  }
  // Keep handles stable across workers. An earlier protocol could cache
  // unreleased media in a session, so only restore this protocol's handles.
  // An idle legacy session with no save may still have artwork for a random starter.
  const resume=live?.version===2&&(!live.collection||Boolean(saved.fans))
  if(resume){
    bannerId=live.bannerId
    bannerShown=live.bannerShown
    assets=new Map(live.assets)
  }
  let model=resume?{...live.model,...specs(fans.value)}:presentModel(fans.value,art)
  let transition=resume?live.transition:undefined
  let selected,track,frame
  function select(){
    selected=cueShown?undefined:events.find(e=>e.tracks[0].from<=cycles&&(!e.once||!seen.has(e.id)))
    track=selected?.tracks.findLast(t=>t.from<=cycles)
    frame=undefined
  }
  function currentFrame(){
    if(!track||cueShown)return
    const elapsed=spanMs-Math.ceil(wait/rules.rate)
    const duration=Math.min(track.duration,spanMs)
    return track.frames.findLast(f=>f.at*duration<=elapsed*track.duration)
  }
  function cue(){
    frame=currentFrame()
    if(!frame)return
    const {alt,image,motion,flip}=frame
    const {arrivalMp3}=selected
    const duration=Math.min(track.duration,spanMs)
    const elapsed=spanMs-Math.ceil(wait/rules.rate)
    return {ticket:randomUUID(),caption:frame.caption??pools.get(selected.id).value,
      duration,elapsed,left:track.left,motion,flip,alt,image:art(image),profile:characterProfile(selected),label:selected.label,
      arrivalMp3:!frame.at&&typeof arrivalMp3==='string'&&arrivalMp3.length<=16384?arrivalMp3:undefined}
  }
  function reveal(){
    const note=notices?.value??notes[fans.value.note]??notes[0]
    const {steps,label,sprite,layout}=data.panel
    const {width,height,mask,parts,diameter,crop,origin}=layout??{}
    transition.note={heading:note.heading,...letterBody(note,id||'pending'),
      steps,label,sprite:handle(sprite),
      layout:layout&&{width,height,mask,parts,diameter,crop,origin}}
    transition.event=cue()
  }
  function prepare(){
    select()
    transition={ticket:randomUUID(),effect:rules.effect}
    if(wait<=route)reveal()
  }
  if(wait){
    if(transition){
      select()
      frame=currentFrame()
    }else prepare()
  }
  function banner(){
    return {phrase:intro?phrases[0]:lines.value,bannerId}
  }
  function notice(){
    if(!transition.note)return {ticket:transition.ticket,effect:transition.effect}
    const remaining=Math.ceil(wait/rules.rate)
    const event=transition.event&&{...transition.event,elapsed:spanMs-remaining}
    return {...transition,event,wait:remaining,spanMs}
  }
  return {
    sid,
    get id(){return id},
    get blownMs(){return blownMs},
    get activeMs(){return activeMs},
    get priorityAt(){return priorityAt},
    get messageOffset(){return messageOffset},
    // The badge counts the whole queue. Subjects and bodies still unlock in order.
    mailbox(){return {messageCount:messageCount(),messageOffset:mailPosition(data,messageOffset,priorityAt)}},
    // Receipts are one-based. A retry or a second tab must never skip a letter.
    readMessage(number){
      if(!Number.isSafeInteger(number)||number<1||number>messageCount()||
        number>mailPosition(data,messageOffset,priorityAt)+1)return false
      messageOffset=Math.max(messageOffset,mailPosition(data,number,priorityAt,true))
      return true
    },
    assign(number){id=number},
    get assets(){return assets},
    get modelIndex(){return models.indexOf(fans.value)},
    get busy(){return Boolean(transition)},
    liveSession(){
      return {version:2,sid,bannerId,bannerShown,model,transition,assets:[...assets]}
    },
    state(){
      const {office,stamp,dismiss,share}=data.ui
      return {id,sid,model,...banner(),transition:transition&&notice(),...this.mailbox(),ui:{office,stamp,dismiss,share}}
    },
    snapshot(){
      return compatible({blownMs,activeMs,elapsed,cycles,intro,wait,panelShown,cueShown,messageOffset,priorityAt,
        positions:Object.fromEntries([...pools].map(([key,pool])=>[key,pool.position()])),
        fans:fans.position(),lines:lines.position(),notices:notices?.position(),seen:[...seen]})
    },
    shown(ticket){
      if(ticket===bannerId){bannerShown=true;return false}
      if(!transition?.note)return false
      if(ticket===transition.ticket&&!panelShown){
        panelShown=true
        return true
      }
      if(transition.event&&ticket===transition.event.ticket&&frame===track?.frames.at(-1)){
        cueShown=true
        if(selected.once)seen.add(selected.id)
        if(!frame.caption)pools.get(selected.id).next()
        transition.event=undefined
        return true
      }
      return false
    },
    // A delayed hit from another tab must never dislodge the replacement.
    peel(ticket,blowing){
      if(!blowing||transition||!bannerShown||ticket!==bannerId)return
      if(intro)intro=false
      else lines.next()
      bannerId=randomUUID()
      bannerShown=false
      return banner()
    },
    // The server supplies elapsed time only while a page is visible.
    advance(ms,blowing){
      activeMs+=ms
      if(!id&&blowing&&!transition)blownMs=Math.min(rules.goal,blownMs+Math.min(ms,rules.period-elapsed))
      const changes={}
      if(transition){
        // Keep the notice pending if the page went away before rendering it.
        wait=panelShown?Math.max(0,wait-rules.rate*ms):Math.max(route,wait-ms)
        if(!wait){
          if(rules.rotate)fans.next()
          notices?.next()
          assets=new Map()
          model=presentModel(fans.value,art)
          transition=undefined
          panelShown=false
          cueShown=false
          changes.ready=model
        }else if(wait<=route&&!transition.note){
          reveal()
          changes.transition=notice()
        }else if(transition.note&&!cueShown&&frame!==currentFrame()){
          transition.event=cue()
          changes.transition=notice()
        }
      }else if((rules.clock==='active'||blowing)&&(elapsed+=ms)>=rules.period){
        elapsed=0
        cycles++
        wait=rules.wait
        notices??=deck(notes,noticeSeed)
        prepare()
        changes.transition=notice()
      }
      return changes
    }
  }
}

// A browser may renew a short window of play, never supply elapsed time.
// Overlapping tabs share a single timeline. A lost stop cannot run forever.
export const playLease=6000
export function settleViews(play,tabs,last,now){
  const active=tabs.filter(t=>t.visible)
  const elapsed=group=>Math.max(0,Math.min(now,Math.max(...group.map(t=>t.until)))-last)
  const motor=elapsed(active.filter(t=>t.blowing))
  const total=elapsed(active)
  const changes=motor?play.advance(motor,true):{}
  if(total>motor)Object.assign(changes,play.advance(total-motor,false))
  for(const tab of tabs){
    if(tab.until<now||changes.transition)tab.blowing=false
    if(!tab.visible)continue
    if(changes.ready)delete tab.events.transition
    if(changes.transition)delete tab.events.ready
    Object.assign(tab.events,changes)
  }
  return {elapsed:total,installed:changes.ready?play.modelIndex:undefined}
}
