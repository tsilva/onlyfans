import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {lstat,readFile} from 'node:fs/promises'

// Local authoring only. Never put private values in command arguments or diagnostics.
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const normalize=s=>s.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim()

export function privateText(data,files){
  const values=new Set(files)
  function collect(value){
    if(typeof value==='string')values.add(value)
    else if(value&&typeof value==='object')Object.values(value).forEach(collect)
  }
  for(const field of ['phrases','assignment','registryNotice','notes','help'])collect(data[field])
  for(const p of data.portraits)collect(p.profile)
  for(const m of data.models)collect(m.displayName)
  for(const e of data.events){
    collect([e.profile,e.caption,e.alt,e.arrivalMp3,e.repeat?.milestones,e.repeat?.complaints])
    for(const pose of e.repeat?.poses??[])collect(pose.alt)
  }
  // Common short words can occur in code. Check them as complete literals.
  const markers=Array.from(values,normalize).filter(Boolean).flatMap(s=>
    s.length>=10?[s]:["'"+s+"'",'"'+s+'"','>'+s+'<'])
  return text=>{
    const normalized=normalize(text)
    if(markers.some(marker=>normalized.includes(marker)))
      throw Error('Private catalogue text in a tracked file')
  }
}

export async function checkPrivate(catalogue){
  const inspect=privateText(catalogue.data,catalogue.files)
  const images=new Set()
  for(const key of catalogue.files)images.add(digest(await catalogue.read(key)))
  const paths=execFileSync('git',['ls-files','-z'],{encoding:'utf8'}).split('\0').filter(Boolean)
  for(const path of paths){
    if(!(await lstat(path)).isFile())throw Error('Expected regular tracked files')
    const bytes=await readFile(path)
    if(images.has(digest(bytes)))throw Error('Private artwork in a tracked file')
    inspect(path)
    if(!bytes.includes(0))inspect(bytes.toString())
  }
}
