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
  for(const field of ['phrases','assignment','registryNotice','inbox','priorityLetter','notes','help','ui','panel'])collect(data[field])
  collect(data.screens)
  for(const m of data.milestones??[])collect([m.id,m.legacy?.item])
  collect(data.registryNotice?.split('\n'))
  for(const p of data.portraits)collect([p.profile,p.key])
  for(const m of data.models)collect(m.displayName)
  for(const e of data.events){
    collect([e.id,e.label,e.profile,e.arrivalMp3,e.pool])
    for(const track of e.tracks)for(const frame of track.frames)collect([frame.alt,frame.caption])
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

export async function fileInspector(catalogue){
  const inspect=privateText(catalogue.data,catalogue.files)
  const images=new Set()
  for(const key of catalogue.files)images.add(digest(await catalogue.read(key)))
  return function check(path,bytes){
    if(images.has(digest(bytes)))throw Error('Private artwork in a tracked file')
    inspect(path)
    if(!bytes.includes(0)){
      const content=bytes.toString()
      inspect(content)
      for(const [,encoded] of content.matchAll(/data:image\/webp;base64,([A-Za-z0-9+/=]+)/gi)){
        if(images.has(digest(Buffer.from(encoded,'base64'))))throw Error('Embedded private artwork')
      }
    }
  }
}

export async function checkPrivate(catalogue){
  const check=await fileInspector(catalogue)
  const paths=(...args)=>execFileSync('git',args,{encoding:'utf8'}).split('\0').filter(Boolean)
  const deleted=new Set(paths('ls-files','--deleted','-z'))
  for(const path of paths('ls-files','--cached','--others','--exclude-standard','-z')){
    if(deleted.has(path))continue
    if(!(await lstat(path)).isFile())throw Error('Expected regular project files')
    check(path,await readFile(path))
  }
  for(const path of paths('diff','--cached','--name-only','--diff-filter=ACMRT','-z')){
    check(path,execFileSync('git',['show',':'+path],{maxBuffer:32*1024*1024}))
  }
}
