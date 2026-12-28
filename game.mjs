import {randomUUID} from 'node:crypto'
import {eventKey} from './catalogue.mjs'
import {characterProfile} from './roster.mjs'

export const unlockMs=10_000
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
    const start=first??choices[randomIndex(choices.length)]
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
  const sequence=fanSequence(items,seed+Math.imul(start,step),first,items[boundary],size)
  for(let i=start;i<offset;i++)sequence.next()
  let current=sequence.next().value,upcoming=sequence.next().value
  return {
    get value(){return current},
    get upcoming(){return upcoming},
    next(){
      if(++offset===start+size){
        boundary=items.indexOf(current)
        start=offset
        size=items.length
      }
      current=upcoming
      upcoming=sequence.next().value
    },
    position(){return {offset,start,size,boundary}}
  }
}

// Durable saves and short-lived session data are separate. Hosted workers
// restore the latter so a receipt can arrive on a different worker.
export function game(data,id,seed,saved={},first,live){
  const {models,events,notes,rules,phrases}=data
  // Keep saved progress in catalogue units. Only the visible wagon trip runs at double speed.
  const route=rules.wait-rules.delay
  const deliveryMs=Math.ceil(route/2)
  const fans=deck(models,seed,saved.fans,first)
  // The instruction appears once. Banner draws never consume fan randomness.
  const lines=deck(phrases.length>1?phrases.slice(1):phrases,seed^0x74616773,saved.lines)
  // A pending repair from an older save still uses its model's original note.
  const noticeSeed=seed^0x6e6f7465
  let notices=saved.notices&&deck(notes,noticeSeed,saved.notices)
  const seen=new Set(saved.seen)
  const regular=events.find(e=>e.repeat)
  const complaints=regular&&deck(regular.repeat.complaints,seed^0x67756573,saved.complaints)
  let {blownMs=0,activeMs=0,wear=0,failures=0,intro=true,lineMs=0,wait=0,letterShown=false}=saved
  // An old one-off receipt covers the original visit only.
  let guestShown=saved.guestShown??Boolean(wait&&regular?.after===failures&&seen.has(eventKey(regular)))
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
  function specs({displayName,rpm}){return {displayName,rpm}}
  function present(m){
    const {blades,span,hub,finish,axis,top,grille,profile,tall}=m
    return {...art(m),rotor:art(m.rotor),...specs(m),blades,span,hub,finish,axis,top,grille,profile,tall}
  }
  let model,repair,guest,replacementAssets
  function visit(){
    if(guestShown)return
    guest=events.find(e=>e.after<=failures&&(e.repeat||!seen.has(eventKey(e))))
    if(!guest)return
    const {repeat,after,duration,alt,image,arrivalMp3}=guest
    const line=!repeat||failures===after?guest.caption:repeat.milestones[failures]??complaints.value
    const [caption,aside]=Array.isArray(line)?line:[line]
    const pose=repeat?.poses?.findLast(p=>failures>=p.after)
    const current=pose&&{alt:pose.alt,motion:pose.motion,image:art({...image,src:pose.src,detail:pose.detail})}
    // Two-part visits start in the original pose, then drop the act.
    const opening=current&&!aside?current:{alt,image:art(image)}
    // Keep short voice cues with the dialogue, out of public assets and durable saves.
    return {ticket:randomUUID(),caption,aside,duration,...opening,profile:characterProfile(guest),
      arrivalMp3:typeof arrivalMp3==='string'&&arrivalMp3.length<=16384?arrivalMp3:undefined,
      asidePose:aside?current:undefined,left:failures>=repeat?.switchAt}
  }
  function prepareRepair(){
    const note=notices?.value??notes[fans.value.note]??notes[0]
    // Keep only the preloaded replacement's handles after the repair.
    assets=new Map()
    const replacement=present(fans.upcoming)
    replacementAssets=assets
    assets=new Map(replacementAssets)
    model=present(fans.value)
    repair={ticket:randomUUID(),model:replacement,
      note:{heading:note.heading,lines:note.lines.map(line=>line.replaceAll('{id}',id||'pending')),
        stamp:note.stamp,due:note.due},
      event:visit()}
  }
  if(wait)prepareRepair()
  else model=present(fans.value)
  if(live){
    bannerId=live.bannerId
    bannerShown=live.bannerShown
    // Keep session artwork handles, including for sessions opened before the model update.
    model={...live.model,...specs(fans.value)}
    repair=live.repair&&{...live.repair,model:{...live.repair.model,...specs(fans.upcoming)}}
    assets=new Map(live.assets)
    replacementAssets=live.replacementAssets&&new Map(live.replacementAssets)
  }
  function banner(){
    return {phrase:intro?phrases[0]:lines.value,bannerId}
  }
  function notice(){
    const delay=Math.max(0,wait-route)
    return {...repair,wait:delay+Math.ceil(Math.min(wait,route)/2),deliveryMs,delay}
  }
  return {
    sid,
    get id(){return id},
    get blownMs(){return blownMs},
    assign(number){id=number},
    get assets(){return assets},
    get broken(){return Boolean(repair)},
    liveSession(){
      return {sid,bannerId,bannerShown,model,repair,assets:[...assets],
        replacementAssets:repair&&[...replacementAssets]}
    },
    state(){
      return {id,sid,model,...banner(),repair:repair&&notice()}
    },
    snapshot(){
      return {blownMs,activeMs,wear,failures,intro,lineMs,wait,letterShown,guestShown,complaints:complaints?.position(),
        fans:fans.position(),lines:lines.position(),notices:notices?.position(),seen:[...seen]}
    },
    shown(ticket){
      if(ticket===bannerId){bannerShown=true;return false}
      if(!repair||notice().delay)return false
      if(ticket===repair.ticket&&!letterShown){
        letterShown=true
        return true
      }
      if(repair.event&&ticket===repair.event.ticket){
        guestShown=true
        if(!guest.repeat)seen.add(eventKey(guest))
        else if(failures!==guest.after&&!guest.repeat.milestones[failures])complaints.next()
        repair.event=undefined
        return true
      }
      return false
    },
    // The server supplies elapsed time only while a page is visible.
    advance(ms,blowing){
      activeMs+=ms
      if(!id&&blowing&&!repair)blownMs=Math.min(unlockMs,blownMs+Math.min(ms,rules.wear-wear))
      const changes={}
      if(bannerShown&&(lineMs+=ms)>=rules.interval){
        if(intro)intro=false
        else lines.next()
        lineMs=0
        bannerId=randomUUID()
        bannerShown=false
        changes.phrase=banner()
      }
      if(repair){
        // Keep the notice pending if the page went away before rendering it.
        wait=letterShown?Math.max(0,wait-2*ms):Math.max(route,wait-ms)
        if(!wait){
          fans.next()
          notices?.next()
          assets=replacementAssets
          model=repair.model
          repair=undefined
          letterShown=false
          guestShown=false
          changes.ready=model
        }
      }else if(blowing&&(wear+=ms)>=rules.wear){
        wear=0
        failures++
        wait=rules.wait
        notices??=deck(notes,noticeSeed)
        prepareRepair()
        changes.repair=notice()
      }
      return changes
    }
  }
}
