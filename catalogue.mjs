import {readFile,lstat} from 'node:fs/promises'
import {join} from 'node:path'

const positive=n=>Number.isSafeInteger(n)&&n>0
const text=s=>typeof s==='string'&&s.trim().length>0
const lines=a=>Array.isArray(a)&&a.length>0&&a.every(text)
const validPath=s=>text(s)&&/^art(?:\/[a-zA-Z0-9_-]+)+\.webp$/.test(s)
const image=a=>validPath(a.src)&&validPath(a.detail)&&positive(a.width)&&text(a.sizes)

// Existing guest appearances were identified by their breakdown number.
export const eventKey=e=>e.id??'breakdown:'+e.after

function validRepeat({repeat,after}){
  if(repeat===undefined)return true
  const {complaints,milestones,switchAt,poses=[]}=repeat??{}
  return lines(complaints)&&new Set(complaints).size===complaints.length&&
    Array.isArray(poses)&&poses.every((p,i)=>positive(p?.after)&&p.after>(i?poses[i-1].after:after)&&
      validPath(p.src)&&validPath(p.detail)&&text(p.alt)&&
      ['firm','sigh','tired','still'].includes(p.motion))&&
    (switchAt===undefined||positive(switchAt)&&switchAt>=after)&&
    milestones&&typeof milestones==='object'&&!Array.isArray(milestones)&&
    Object.entries(milestones).every(([key,value])=>
      positive(+key)&&String(+key)===key&&+key>after&&
      (text(value)||lines(value)&&value.length===2))
}

export function validate(data){
  const {portraits,models,notes,phrases,rules,help,events,archive=[]}=data
  if(data.version!==1||!lines(phrases)||!portraits.length||!models.length||
    ![rules.wear,rules.wait,rules.interval].every(positive)||!Number.isSafeInteger(rules.delay)||
    rules.delay<0||rules.delay>=rules.wait||
    !lines(help.lines)||![help.office,help.title,help.reference,help.label,help.figure,help.stamp,help.dismiss].every(text)||
    !Array.isArray(notes)||!notes.length||!notes.every(n=>lines(n.lines)&&[n.heading,n.due,n.stamp].every(text))||
    new Set(events.map(eventKey)).size!==events.length||
    events.filter(e=>e.repeat).length>1||!events.every(validRepeat)||
    !events.every(e=>(e.id===undefined||text(e.id))&&positive(e.after)&&positive(e.duration)&&text(e.caption)&&text(e.alt)&&image(e.image))||
    !portraits.every(p=>text(p.key)&&Number.isSafeInteger(p.index)&&p.index>=0&&validPath(p.src)&&validPath(p.detail))||
    !archive.every(path=>/^(art|artwork)(\/[a-zA-Z0-9_-]+)+\.webp$/.test(path))||
    new Set(portraits.map(p=>p.index)).size!==portraits.length||
    new Set(portraits.map(p=>p.key)).size!==portraits.length||
    !models.every(m=>image(m)&&image(m.rotor)&&positive(m.blades)&&m.blades<=64&&
      (m.note===undefined||Number.isInteger(m.note)&&notes[m.note])&&lines(m.hub)&&m.hub.length===4&&
      [m.axis,m.span].every(n=>Number.isFinite(n)&&n>0)&&[m.top,m.grille,m.finish].every(text)&&
      m.profile.length===6&&m.profile[1].length===6&&m.profile.slice(1).flat().every(Number.isFinite)))
    throw Error('Invalid catalogue')
  const guests=events.flatMap(e=>[e.image,...(e.repeat?.poses??[])])
  return new Set([...portraits,...models,...models.map(m=>m.rotor),...guests]
    .flatMap(a=>[a.src,a.detail]).concat(archive))
}

export function portraitFor(portraits,id){
  if(!positive(id))throw RangeError('Invalid fan number')
  const face=portraits[(id-1)%portraits.length]
  if(id<=portraits.length)return face
  return {...face,key:'rosette:'+id+':'+face.index,decoration:true}
}

// Local and remote readers have the same allowlist. No request path is a file path.
export async function localCatalogue(dir){
  if((await lstat(dir)).isSymbolicLink())throw Error('Catalogue links are not allowed')
  async function file(key){
    let path=dir
    for(const part of key.split('/')){
      path=join(path,part)
      if((await lstat(path)).isSymbolicLink())throw Error('Catalogue links are not allowed')
    }
    return readFile(path)
  }
  const data=JSON.parse(await file('catalogue.json'))
  const files=validate(data)
  return {data,files,async read(key){
    if(!files.has(key))throw Error('Unknown artwork')
    return file(key)
  }}
}

export async function checkArt(catalogue){
  for(const key of catalogue.files){
    const bytes=await catalogue.read(key)
    if(bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WEBP'||
      bytes.readUInt32LE(4)+8!==bytes.length)throw Error('Invalid artwork')
  }
}
