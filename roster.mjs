import {meets} from './milestones.mjs'
import {initialSeats} from './public/layout.mjs'

// One bounded cache per verified R2 snapshot. Never store responses, player
// state or session URLs here. Only a verified claim can select a portrait.
export function artworkReader(catalogue,limit=16*1024*1024){
  const cache=new Map(),pending=new Map()
  let size=0
  const read=async key=>{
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
  read.cached=key=>cache.get(key)
  return read
}

// Only include already resident thumbnails. Never wait for storage on open,
// hold a transaction across an artwork read, or exceed the normal seat budget.
export function openingPortraits(view,state,session,data,lookup,cached){
  const match=/^(\d{1,10}),(10|[3-9]),(10|[3-9]),([01])$/.exec(view)
  if(!match||!state.total)return
  const [focus,cols,rows,tall]=match.slice(1).map(Number)
  const target=focus&&focus<=state.total?focus:state.id||1
  const ids=initialSeats(state.total,target,[cols,rows,tall])
  const images=[]
  // Refill before spending, just like a separate content request. Do not
  // let a long idle period restore the same credit a second time.
  const stamp=Math.max(session.last,session.updated)
  let credits=Math.min(120,session.credits+(stamp-session.updated)/50)
  let left=64*1024
  for(const id of ids){
    if(credits<1)break
    const face=lookup(id)
    const bytes=face&&cached(face.src)
    if(!bytes||bytes.length>left)continue
    images.push({id,flip:!!face.flip,decoration:face.decoration?JSON.parse(decorationContent(data,id)):null,
      webp:bytes.toString('base64')})
    left-=bytes.length
    credits--
  }
  if(images.length){
    session.updated=stamp
    session.credits=credits
  }
  return {ids,images}
}

// A batch contains two to four distinct seats in the requested order.
export function portraitIds(action){
  if(!/^portraits\/[1-9]\d{0,9}(?:,[1-9]\d{0,9}){1,3}$/.test(action))return
  const ids=action.slice(10).split(',').map(Number)
  if(new Set(ids).size===ids.length&&ids.every(id=>id<=2147483647))return ids
}
export function portraitFrame(face,bytes,metadata=''){
  const decoration=Buffer.from(metadata)
  const header=Buffer.alloc(7)
  header[0]=face.flip?1:0
  header.writeUInt16BE(decoration.length,1)
  header.writeUInt32BE(bytes.length,3)
  return [header,decoration,bytes]
}

// The URL uses the shared discovery number, independent of catalogue
// indices and the number of people in the register.
export const collectionRoute=/^collection\/([1-9]\d{0,8})(\/rotor)?$/
export function collectionArt({models},index,match){
  const model=models[index]
  return match[2]?model?.rotor.src:model?.src
}
export function collectionCards({models},collection=[]){
  return collection.flatMap((entry,i)=>{
    // Isolated previews pass just their own model indices.
    const {model:index,number,at,id,username}=typeof entry==='number'?{model:entry,number:i+1}:entry
    if(!models[index])return []
    const {displayName,rpm,blades,finish,top,grille,span,tall,hub}=models[index]
    const card={number,displayName,rpm,blades,finish,top,grille,span,tall,hub}
    if(at!==undefined)card.discovery=at===null?null:{at,id,username}
    return [card]
  }).reverse()
}

// Only these three strings belong in a public character file.
export function characterProfile({profile}){
  if(profile===undefined)return
  const {name,identity,bio}=profile??{}
  if(![name,identity,bio].every(value=>typeof value==='string'&&value.trim()))
    throw Error('Invalid character profile')
  return {name,identity,bio}
}

// Match only text already in this letter. Never forward arbitrary markup
// or annotations from a draft or a different letter.
export function letterBody({lines,emphasis},id){
  const fill=text=>id===undefined?text:text.replaceAll('{id}',id)
  const body={lines:lines.map(fill)}
  if(emphasis===undefined)return body
  const invalid=()=>{throw Error('Invalid letter emphasis')}
  if(!emphasis||typeof emphasis!=='object'||Array.isArray(emphasis))invalid()
  const spans=lines.map(()=>[])
  body.emphasis={}
  for(const [style,phrases] of Object.entries(emphasis)){
    if(!['bold','italic','underline'].includes(style)||!Array.isArray(phrases))invalid()
    body.emphasis[style]=phrases.map(phrase=>{
      if(typeof phrase!=='string'||!phrase.trim())invalid()
      const i=lines.findIndex(line=>line.includes(phrase))
      if(i<0)invalid()
      const start=lines[i].indexOf(phrase),end=start+phrase.length
      for(const {0:token,index} of lines[i].matchAll(/\{(?:id|username(?:\|[^{}]+)?)\}/g)){
        const limit=index+token.length
        if(start<limit&&end>index&&(start>index||end<limit))invalid()
      }
      if(lines[i].lastIndexOf(phrase)!==start||lines.some((line,j)=>j!==i&&line.includes(phrase))||
        spans[i].some(([a,b])=>start<b&&end>a))invalid()
      spans[i].push([start,end])
      return fill(phrase)
    })
  }
  return body
}

export function checkNotices({assignment,registryNotice,inbox=[],retiredMail=[],priorityLetter,notes=[],screens=[]}){
  const valid=value=>typeof value==='string'&&value.trim()
  if(assignment!==undefined&&(!Array.isArray(assignment?.lines)||!assignment.lines.length||
    !assignment.lines.every(valid)||![assignment.title,assignment.stamp,assignment.dismiss].every(valid)))throw Error('Invalid assignment letter')
  if(registryNotice!==undefined&&!valid(registryNotice))throw Error('Invalid registry notice')
  if(!Array.isArray(inbox))throw Error('Invalid inbox message')
  if(!Array.isArray(retiredMail)||retiredMail.some((n,i)=>!Number.isSafeInteger(n)||
    n<=(retiredMail[i-1]??0)||n>inbox.length+retiredMail.length))throw Error('Invalid retired mail position')
  for(const s of screens)if(s.program?.mail)inbox=[...inbox,...s.program.mail.map(m=>m.letter)]
  if(priorityLetter!==undefined)inbox=[priorityLetter,...inbox]
  if(!inbox.every(item=>valid(item?.subject)&&
    (item.sender===undefined||valid(item.sender))&&Array.isArray(item.lines)&&
    item.lines.length&&item.lines.every(valid)))throw Error('Invalid inbox message')
  if(assignment)letterBody(assignment)
  for(const letter of [...inbox,...notes])letterBody(letter)
}

// Keep earned mail in one ordered stream so receipt numbers never change.
export function mailFor(data,progress){
  const program=data.screens?.find(s=>s.program?.mail)?.program
  if(!program||!progress)return data
  const earned=progress(program.id)
  const arrivals=[]
  if(earned instanceof Set){
    // Deliver in acquisition order even when independent paths finish in reverse.
    const seen=new Set()
    for(const id of earned){
      seen.add(id)
      for(const m of program.mail)
        if(!arrivals.includes(m)&&meets(m.requires,seen))arrivals.push(m)
    }
  }else arrivals.push(...program.mail.filter(m=>earned>=m.from))
  if(!arrivals.length)return data
  return {...data,inbox:[...data.inbox??[],...arrivals.map(m=>m.letter)]}
}

export const inboxRoute=/^inbox(?:\/[1-9]\d{0,15})?$/
// Stored receipts count original slots. Priority mail was inserted after a
// player-specific number of slots, so it can shift a retired one to the right.
export function mailPosition({retiredMail=[]},number,priorityAt,restore=false){
  let result=number
  for(const slot of retiredMail){
    const position=priorityAt<slot?slot+1:slot
    if(position>(restore?result:number))break
    result+=restore?1:-1
  }
  return result
}
export function inboxContent(data,offset,action,priorityAt){
  let {inbox=[],priorityLetter}=data
  if(priorityLetter){
    priorityAt??=offset
    inbox=inbox.toSpliced(mailPosition(data,priorityAt),0,priorityLetter)
  }
  offset=mailPosition(data,offset,priorityAt)
  if(action==='inbox')return inbox.slice(0,offset+1).map(item=>item.subject)
  const index=Number(action.slice(6))-1
  if(index>offset||!inbox[index])return
  const {subject,sender}=inbox[index]
  return {subject,sender,...letterBody(inbox[index])}
}

export function checkProfiles({portraits,events}){
  if(![...portraits,...events].every(characterProfile))throw Error('Missing character profile')
}

export function assignmentContent({assignment}){
  if(!assignment)return true
  const {title,stamp,dismiss}=assignment
  return {title,stamp,dismiss,...letterBody(assignment)}
}

export function helpContent({help}){
  const {office,title,reference,label,figure,lines,stamp,dismiss}=help
  return {office,title,reference,label,figure,lines,stamp,dismiss}
}

export function decorationContent({overlay},id){
  if(!overlay)return '1'
  const {offset,scale,colors,shapes,points,range,inner}=overlay
  return JSON.stringify({offset,scale,color:colors[id%colors.length],shapes,points:points+id%range,inner})
}

export function interleave(portraits){
  const a=portraits.filter(p=>!p.group),b=portraits.filter(p=>p.group)
  let r=0,h=0
  return portraits.map((_,i)=>Math.floor((i+1)*b.length/portraits.length)>h?b[h++]:a[r++])
}

// Preserve assigned positions. Stop at an unfillable slot so extending a
// catalogue cannot displace an existing assignment.
export function discoveryOrder(portraits,schedule,claimed=[]){
  if(portraits.some(p=>p.group!==undefined&&typeof p.group!=='boolean'))throw Error('Invalid group flag')
  const taken=new Set(claimed.map(p=>p.key))
  const available=portraits.filter(p=>!taken.has(p.key))
  if(schedule===undefined)return claimed.concat(interleave(available))
  const {bands,order}=schedule??{}
  const group=new Map(portraits.filter(p=>p.group).map(p=>[p.key,p]))
  const positive=n=>Number.isSafeInteger(n)&&n>0
  if(!Array.isArray(bands)||!bands.length||!bands.every((b,i)=>positive(b?.start)&&positive(b.every)&&
    (b.end===undefined||positive(b.end)&&b.end>=b.start)&&
    (!i||b.start>(bands[i-1].end??bands[i-1].start)))||!Array.isArray(order)||order.length!==group.size||
    new Set(order).size!==group.size||!order.every(key=>group.has(key)))throw Error('Invalid roster schedule')
  const ranked=order.filter(key=>!taken.has(key)).map(key=>group.get(key))
  const regular=available.filter(p=>!p.group)
  const result=claimed.slice()
  let r=0,h=0
  for(let slot=result.length+1;slot<=portraits.length;slot++){
    const band=bands.findLast(b=>b.start<=slot)
    const face=band&&slot<=(band.end??Infinity)&&(slot-band.start)%band.every===0?ranked[h++]:regular[r++]
    if(!face)break
    result.push(face)
  }
  if(!result.length)throw Error('Empty roster')
  return result
}
