// Only these three strings belong in a public character file.
export function characterProfile({profile}){
  if(profile===undefined)return
  const {name,identity,bio}=profile??{}
  if(![name,identity,bio].every(value=>typeof value==='string'&&value.trim()))
    throw Error('Invalid character profile')
  return {name,identity,bio}
}

export function checkNotices({assignment,registryNotice}){
  const valid=value=>typeof value==='string'&&value.trim()
  if(assignment!==undefined&&(!Array.isArray(assignment?.lines)||!assignment.lines.length||
    !assignment.lines.every(valid)))throw Error('Invalid assignment letter')
  if(registryNotice!==undefined&&!valid(registryNotice))throw Error('Invalid registry notice')
}

export function checkProfiles({portraits,events}){
  if(![...portraits,...events].every(characterProfile))throw Error('Missing character profile')
}

// Spread historical portraits evenly, preserving both groups' catalogue order.
export function interleave(portraits){
  const regular=portraits.filter(p=>!p.historical),historical=portraits.filter(p=>p.historical)
  let r=0,h=0
  return portraits.map((_,i)=>Math.floor((i+1)*historical.length/portraits.length)>h
    ?historical[h++]:regular[r++])
}

// Only completed discoveries count toward milestones. A missing portrait
// stops the schedule so adding more art can extend it without shifting slots.
export function discoveryOrder(portraits,schedule,claimed=[]){
  if(portraits.some(p=>p.historical!==undefined&&typeof p.historical!=='boolean'))throw Error('Invalid historical flag')
  const taken=new Set(claimed.map(p=>p.key))
  const available=portraits.filter(p=>!taken.has(p.key))
  if(schedule===undefined)return claimed.concat(interleave(available))
  const {first,interval,through,laterInterval,historicalOrder}=schedule??{}
  const historical=new Map(portraits.filter(p=>p.historical).map(p=>[p.key,p]))
  if(![first,interval,through,laterInterval].every(n=>Number.isSafeInteger(n)&&n>0)||
    through<first||(through-first)%interval!==0||!Array.isArray(historicalOrder)||
    historicalOrder.length!==historical.size||new Set(historicalOrder).size!==historical.size||
    !historicalOrder.every(key=>historical.has(key)))throw Error('Invalid roster schedule')
  const ranked=historicalOrder.filter(key=>!taken.has(key)).map(key=>historical.get(key))
  const regular=available.filter(p=>!p.historical)
  const order=claimed.slice()
  let r=0,h=0
  for(let slot=order.length+1;slot<=portraits.length;slot++){
    const milestone=slot>through?(slot-through)%laterInterval===0:
      slot>=first&&(slot-first)%interval===0
    const face=milestone?ranked[h++]:regular[r++]
    if(!face)break
    order.push(face)
  }
  if(!order.length)throw Error('Empty roster')
  return order
}
