// Only these three strings belong in a public character file.
export function characterProfile({profile}){
  if(profile===undefined)return
  const {name,identity,bio}=profile??{}
  if(![name,identity,bio].every(value=>typeof value==='string'&&value.trim()))
    throw Error('Invalid character profile')
  return {name,identity,bio}
}

export function checkNotices({assignment,registryNotice,inbox=[]}){
  const valid=value=>typeof value==='string'&&value.trim()
  if(assignment!==undefined&&(!Array.isArray(assignment?.lines)||!assignment.lines.length||
    !assignment.lines.every(valid)||![assignment.title,assignment.stamp,assignment.dismiss].every(valid)))throw Error('Invalid assignment letter')
  if(registryNotice!==undefined&&!valid(registryNotice))throw Error('Invalid registry notice')
  if(!Array.isArray(inbox)||!inbox.every(item=>valid(item?.subject)&&
    (item.sender===undefined||valid(item.sender))&&Array.isArray(item.lines)&&
    item.lines.length&&item.lines.every(valid)))throw Error('Invalid inbox message')
}

export const inboxRoute=/^inbox(?:\/[1-9]\d{0,15})?$/
export function inboxContent({inbox=[]},offset,action){
  if(action==='inbox')return inbox.slice(0,offset+1).map(item=>item.subject)
  const index=Number(action.slice(6))-1
  if(index>offset||!inbox[index])return
  const {subject,sender,lines}=inbox[index]
  return {subject,sender,lines}
}

export function checkProfiles({portraits,events}){
  if(![...portraits,...events].every(characterProfile))throw Error('Missing character profile')
}

export function assignmentContent({assignment}){
  if(!assignment)return true
  const {title,stamp,dismiss,lines}=assignment
  return {title,stamp,dismiss,lines}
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
