import {readFile,lstat} from 'node:fs/promises'
import {join} from 'node:path'

const positive=n=>Number.isSafeInteger(n)&&n>0
const text=s=>typeof s==='string'&&s.trim().length>0
const lines=a=>Array.isArray(a)&&a.length>0&&a.every(text)
const validPath=s=>text(s)&&/^art(?:\/[a-zA-Z0-9_-]+)+\.webp$/.test(s)
const image=a=>validPath(a.src)&&validPath(a.detail)&&positive(a.width)&&text(a.sizes)

function validOverlay(o){
  if(o===undefined)return true
  return Array.isArray(o.offset)&&o.offset.length===2&&o.offset.every(Number.isFinite)&&
    Number.isFinite(o.scale)&&o.scale>0&&lines(o.colors)&&o.colors.every(c=>/^#[a-f0-9]{6}$/i.test(c))&&
    Array.isArray(o.shapes)&&o.shapes.every(a=>Array.isArray(a)&&a.length>=6&&a.length%2===0&&a.every(Number.isFinite))&&
    positive(o.points)&&positive(o.range)&&o.points+o.range<=128&&Number.isFinite(o.inner)
}

function validLayout(value){
  if(value===undefined)return true
  const tuple=(v,n)=>Array.isArray(v)&&v.length===n&&v.every(Number.isFinite)
  const {width,height,mask,parts,diameter,crop,origin}=value??{}
  return tuple([width,height,diameter],3)&&Math.min(width,height,diameter)>0&&
    tuple(crop,2)&&tuple(origin,2)&&Array.isArray(mask)&&mask.length>=3&&mask.every(v=>tuple(v,2))&&
    Array.isArray(parts)&&parts.length>0&&parts.every(v=>tuple(v,3)&&v[2]>0)
}

function validEvent(e){
  const {id,once,pool,slot,tracks}=e
  if(!text(id)||!text(e.label)||typeof once!=='boolean'||(slot!==undefined&&!text(slot))||
    (pool!==undefined&&(!lines(pool)||new Set(pool).size!==pool.length)))return false
  return Array.isArray(tracks)&&tracks.length>0&&tracks.every((t,i)=>
    positive(t.from)&&(!i||t.from>tracks[i-1].from)&&positive(t.duration)&&
    (t.left===undefined||typeof t.left==='boolean')&&
    Array.isArray(t.frames)&&t.frames.length>0&&t.frames.every((f,j)=>
      Number.isSafeInteger(f.at)&&(j?f.at>t.frames[j-1].at:f.at===0)&&f.at<t.duration&&
      (f.caption===undefined?!!pool:text(f.caption))&&text(f.alt)&&image(f.image)&&
      (f.flip===undefined||typeof f.flip==='boolean')&&
      (f.motion===undefined||[0,1,2,3,4].includes(f.motion))))
}

function validTarget(target){
  const {area,action}=target??{}
  if(!text(action)||!Array.isArray(area)||area.length!==4||!area.every(Number.isFinite))
    return false
  const [x,y,w,h]=area
  return x>=0&&y>=0&&w>0&&h>0&&x+w<=100&&y+h<=100
}

function validConversation(c){
  if(c===undefined)return true
  return text(c?.id)&&text(c.speaker)&&Array.isArray(c.outline)&&c.outline.length>=3&&
    c.outline.every(p=>Array.isArray(p)&&p.length===2&&p.every(n=>Number.isSafeInteger(n)&&n>=0))&&
    validMotion(c.motion)&&(c.effectMp3===undefined||validEffect(c.effectMp3))&&
    Array.isArray(c.exchanges)&&c.exchanges.length>0&&c.exchanges.every(e=>
      text(e?.reply)&&(e.question===undefined||text(e.question)))
}

function validMotion(motion){
  if(motion===undefined)return true
  const tuple=(p,n)=>Array.isArray(p)&&p.length===n&&p.every(Number.isFinite)
  if(!tuple(motion?.box,4)||!motion.box.slice(2).every(v=>positive(v)&&v<=2048))return false
  const {layers}=motion
  return Array.isArray(layers)&&layers.length>0&&layers.every(layer=>
    text(layer?.path)&&/^[Mm][MmLlHhVvCcQqSsTtAaZz0-9., +\-]+$/.test(layer.path)&&
    (layer.offset===undefined||tuple(layer.offset,2))&&
    (layer.fill===undefined||/^#[a-f0-9]{6}([a-f0-9]{2})?$/i.test(layer.fill))&&
    (layer.pivot===undefined||tuple(layer.pivot,2))&&
    (layer.inPortrait===undefined||typeof layer.inPortrait==='boolean')&&
    (layer.frames===undefined||Array.isArray(layer.frames)&&layer.frames.length>=2&&
      layer.frames.every((f,i)=>tuple(f,6)&&(i?f[0]>layer.frames[i-1][0]:f[0]===0)&&
        f[0]<=30000&&f[4]>0&&f[5]>=0&&f[5]<=1)))&&layers.some(layer=>layer.frames)
}

function validEffect(encoded){
  return text(encoded)&&encoded.length<=131072&&
    /^(?:SUQz|\/\/)[A-Za-z0-9+/]+={0,2}$/.test(encoded)&&encoded.length%4===0
}

function validInteraction(d){
  if(!validTarget(d)||!validMotion(d.motion))return false
  if(d.effectMp3===undefined)return lines(d.lines)&&validConversation(d.conversation)
  return d.conversation===undefined&&(d.lines===undefined||lines(d.lines))&&validEffect(d.effectMp3)
}

function validExit(exit){
  if(exit===undefined)return true
  if(!validTarget(exit))return false
  const {shape}=exit
  return shape===undefined||Array.isArray(shape)&&shape.length>=3&&shape.every(p=>
    Array.isArray(p)&&p.length===2&&p.every(v=>Number.isFinite(v)&&v>=0&&v<=100))
}

const rank=n=>Number.isSafeInteger(n)&&n>=0&&n<=2147483647
// The authoring and server passes resolve references against the full story.
const gate=n=>n&&rank(n.from??0)
const end=n=>typeof n.until!=='number'||rank(n.until)&&n.until>(n.from??0)
const validLine=l=>text(l?.text)&&(l.speaker===undefined||text(l.speaker))&&
  (l.mirror===undefined||typeof l.mirror==='boolean')&&(l.other===undefined||typeof l.other==='boolean')&&
  (l.anonymous===undefined||typeof l.anonymous==='boolean')
const validTurn=t=>rank(t?.step??0)&&Array.isArray(t?.lines)&&t.lines.length>0&&t.lines.every(validLine)

function validStage(s,dialogues){
  if(!positive(s?.slot)||!gate(s)||!rank(s.step??0)||!end(s))return false
  if(s.slot>dialogues.length+1||s.area){
    if(!validExit(s))return false
  }else if(s.action!==undefined&&!text(s.action))return false
  if(s.actor!==undefined&&(!positive(s.actor)||!dialogues[s.actor-1]?.conversation))return false
  const {panel,field,mark}=s
  if(mark!==undefined&&!(mark?.paper===true||text(mark?.path)&&
    /^[Mm][MmLlCcQq0-9., +\-]+$/.test(mark.path)&&positive(mark.width)&&positive(mark.height)))return false
  if(panel)return (panel.note===undefined||text(panel.note))&&text(panel.title)&&text(panel.body)&&
    (panel.link===undefined||screenPath(panel.link)&&text(panel.label))&&
    (!panel.rows||Array.isArray(panel.rows)&&panel.rows.every(row=>lines(row)&&row.length===2))
  if(!field)return validTurn(s)
  return [field.title,field.hint,field.submit].every(text)&&positive(field.limit)&&field.limit<=512&&
    (field.effectMp3===undefined||validEffect(field.effectMp3))&&
    (!field.wheel||Array.isArray(field.wheel)&&field.wheel.length===10&&
      field.wheel.every(n=>rank(n)&&n<10)&&new Set(field.wheel).size===10&&text(field.erase))&&
    Array.isArray(s.matches)&&s.matches.length>0&&s.matches.every(m=>gate(m)&&validTurn(m)&&
      (m.personal===undefined||typeof m.personal==='boolean')&&
      (m.value===undefined||text(m.value))&&(!m.options||Array.isArray(m.options)&&m.options.length>0&&
        new Set(m.options.map(o=>o?.key)).size===m.options.length&&
        m.options.every(o=>positive(o?.key)&&text(o.text)&&validTurn(o))))
}

function validScene(scene){
  if(scene===undefined)return true
  const {src,alt,frame,dialogues=[],requiresFace=false}=scene??{}
  return validTarget(scene)&&validPath(src)&&text(alt)&&(frame===undefined||validPath(frame))&&
    typeof requiresFace==='boolean'&&Array.isArray(dialogues)&&(!dialogues.length||requiresFace)&&
    dialogues.every(validInteraction)&&validExit(scene.exit)&&
    (scene.stages===undefined||requiresFace&&Array.isArray(scene.stages)&&scene.stages.every(s=>validStage(s,dialogues)))
}

const screenPath=path=>text(path)&&/^\/[a-z][a-z0-9-]{0,62}$/.test(path)&&!['/game','/events'].includes(path)

function validView(view){
  const {path,title,scene,step,idle,sequence}=view??{}
  return screenPath(path)&&text(title)&&(view.requires!==undefined||positive(step)&&rank(step))&&
    validScene(scene)&&scene?.requiresFace&&!scene.frame&&!scene.dialogues?.length&&
    positive(idle?.period)&&idle.period>=1000&&idle.period<=60000&&
    validEffect(idle.effectMp3)&&validMotion(idle.motion)&&(typeof idle.until!=='number'||rank(idle.until))&&rank(sequence?.step??0)&&
    validPath(sequence?.image)&&validMotion(sequence.motion)&&validEffect(sequence.effectMp3)&&
    validEffect(sequence.closeMp3)&&text(sequence.close)&&Array.isArray(sequence.lines)&&sequence.lines.length>0&&
    sequence.lines.every(l=>text(l?.text)&&(l.speaker===undefined||text(l.speaker))&&typeof l.mirror==='boolean')
}

function validProgram(p){
  if(p===undefined)return true
  const note=p?.annotation
  if(note!==undefined&&(!(note?.requires!==undefined||positive(note?.from)&&rank(note.from)&&rank(note.until))||!end(note)||
    !text(note.text)||/[<>]|--/.test(note.text)))return false
  if(!text(p?.id)||!Array.isArray(p.modes)||!p.modes.length||(p.modes[0]?.from??0)!==0||p.modes[0]?.requires!==undefined)return false
  if(p.views!==undefined&&(!Array.isArray(p.views)||!p.views.every(validView)))return false
  if(p.mail!==undefined&&(!Array.isArray(p.mail)||!p.mail.every((m,i)=>
    (m?.requires!==undefined||rank(m?.from)&&m.from>(p.mail[i-1]?.from??0))&&text(m.letter?.subject)&&lines(m.letter.lines))))return false
  const mode=n=>rank(n)&&n<p.modes.length
  return p.modes.every(m=>rank(m?.from??0)&&text(m?.prompt)&&
    (m.masked===undefined||typeof m.masked==='boolean')&&(!m.masked||text(m.failure)))&&
    !p.modes[0].masked&&Array.isArray(p.rules)&&p.rules.every(r=>
      lines(r?.on)&&typeof r.text==='string'&&(r.mode===undefined||mode(r.mode))&&
      (r.invalidArguments===undefined||text(r.invalidArguments))&&
      (r.next===undefined||mode(r.next))&&rank(r.from??0)&&rank(r.step??0)&&
      (r.pace===undefined||rank(r.pace)&&r.pace<=2000)&&
      (r.complete===undefined||typeof r.complete==='boolean'&&(!r.complete||!p.modes[r.mode??0].masked))&&
      (r.typing===undefined||positive(r.typing?.interval)&&r.typing.interval<=1000&&
        text(r.typing.prefix)&&r.text.split('\n').some(line=>line.startsWith(r.typing.prefix))))
}

function checkScreens({screens=[]}){
  if(!Array.isArray(screens)||new Set(screens.map(s=>s?.path)).size!==screens.length||
    screens.filter(s=>s?.program?.mail).length>1||
    !screens.every(s=>(!s?.scene?.stages||s.program)&&validScene(s?.scene)&&validProgram(s?.program)&&(!s.program||s.scene?.requiresFace)&&
      text(s?.path)&&/^\/[a-z][a-z0-9-]{0,62}$/.test(s.path)&&
      !['/game','/events'].includes(s.path)&&[s.title,s.banner,s.label,s.prompt,s.unknown].every(text)&&
      Array.isArray(s.boot)&&s.boot.every(line=>typeof line==='string')&&
      s.replies&&typeof s.replies==='object'&&!Array.isArray(s.replies)&&
      Object.entries(s.replies).every(([key,value])=>/^[a-z][a-z0-9-]*$/.test(key)&&typeof value==='string')))
    throw Error('Invalid screen')
  const paths=new Set(screens.map(s=>s.path))
  for(const s of screens)for(const view of s.program?.views??[]){
    if(paths.has(view.path)||view.requires===undefined&&!s.program.rules.some(r=>r.step===view.step))throw Error('Invalid screen')
    paths.add(view.path)
  }
  const ids=screens.flatMap(s=>s.scene?.dialogues??[]).map(d=>d.conversation?.id).filter(Boolean)
  for(const s of screens)if(s.program)ids.push(s.program.id)
  if(new Set(ids).size!==ids.length)throw Error('Duplicate conversation')
}

export function validate(data){
  checkScreens(data)
  const {portraits,models,notes,phrases,rules,help,events,panel,ui,archive=[]}=data
  if(data.version!==1||!validOverlay(data.overlay)||!lines(phrases)||!portraits.length||!models.length||
    !validLayout(panel?.layout)||!lines(panel?.steps)||panel.steps.length<2||!text(panel.label)||!validPath(panel.sprite)||
    ![ui?.office,ui?.share,ui?.stamp,ui?.dismiss].every(text)||
    !['input','active'].includes(rules.clock)||typeof rules.opening!=='boolean'||typeof rules.rotate!=='boolean'||
    (rules.effect!==undefined&&typeof rules.effect!=='boolean')||
    ![rules.goal,rules.rate,rules.period,rules.wait].every(positive)||!Number.isSafeInteger(rules.delay)||
    rules.delay<0||rules.delay>=rules.wait||
    !lines(help.lines)||![help.office,help.title,help.reference,help.label,help.figure,help.stamp,help.dismiss].every(text)||
    !Array.isArray(notes)||!notes.length||!notes.every(n=>lines(n.lines)&&[n.heading,n.due,n.stamp].every(text))||
    new Set(events.map(e=>e.id)).size!==events.length||!events.every(validEvent)||
    !portraits.every(p=>text(p.key)&&Number.isSafeInteger(p.index)&&p.index>=0&&validPath(p.src)&&validPath(p.detail))||
    !archive.every(path=>/^(art|artwork)(\/[a-zA-Z0-9_-]+)+\.webp$/.test(path))||
    new Set(portraits.map(p=>p.index)).size!==portraits.length||
    new Set(portraits.map(p=>p.key)).size!==portraits.length||
    !models.every(m=>image(m)&&image(m.rotor)&&positive(m.blades)&&m.blades<=64&&
      (m.note===undefined||Number.isInteger(m.note)&&notes[m.note])&&lines(m.hub)&&m.hub.length===4&&
      [m.axis,m.span].every(n=>Number.isFinite(n)&&n>0)&&[m.top,m.grille,m.finish].every(text)&&
      m.profile.length===6&&m.profile[1].length===6&&m.profile.slice(1).flat().every(Number.isFinite)))
    throw Error('Invalid catalogue')
  const images=events.flatMap(e=>e.tracks.flatMap(t=>t.frames.map(f=>f.image)))
  const scenes=(data.screens??[]).flatMap(({scene})=>scene?[scene.src,...(scene.frame?[scene.frame]:[])]:[])
  for(const screen of data.screens??[])for(const view of screen.program?.views??[])
    scenes.push(view.scene.src,view.sequence.image)
  if(scenes.some(src=>archive.includes(src)))throw Error('Archived scene')
  return new Set([...portraits,...models,...models.map(m=>m.rotor),...images]
    .flatMap(a=>[a.src,a.detail]).concat(panel.sprite,scenes,archive))
}

export function portraitFor(portraits,id){
  if(!positive(id))throw RangeError('Invalid fan number')
  const face=portraits[(id-1)%portraits.length]
  if(id<=portraits.length)return face
  return {...face,key:'copy:'+id+':'+face.index,decoration:true}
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
