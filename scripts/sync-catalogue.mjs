import {prepareStory} from '../milestones.mjs'
import {execFile} from 'node:child_process'
import {constants,copyFile,lstat,mkdir,mkdtemp,open,readFile,readdir,realpath,rename,rm,rmdir,unlink} from 'node:fs/promises'
import {isAbsolute,join,relative,resolve,sep} from 'node:path'
import {promisify} from 'node:util'
import {checkArt,localCatalogue} from '../catalogue.mjs'
import {checkModels} from '../game.mjs'
import {checkNotices,checkProfiles,discoveryOrder} from '../roster.mjs'
import {manifest,r2} from '../r2.mjs'
import {download} from './download-catalogue.mjs'

class SyncError extends Error {}

const run=promisify(execFile)
const hash=/^[a-f0-9]{64}$/

// The operator supplies a trusted executable explicitly. Each invocation gets
// a single operation and public arguments, never the other role's credentials.
function executor(path){
  return async(operation,...args)=>{
    try{
      const {stdout}=await run(path,[operation,...args],{
        env:{HOME:process.env.HOME,PATH:process.env.PATH},maxBuffer:8192
      })
      return stdout.trim()
    }catch{
      throw new SyncError('Catalogue '+operation+' failed. Check access and the last verified revision.')
    }
  }
}

async function revision(root,{staged=false,publishing=false}={}){
  const catalogue=await localCatalogue(root)
  if(publishing){
    prepareStory(catalogue.data)
    checkNotices(catalogue.data)
    checkProfiles(catalogue.data)
    checkModels(catalogue.data)
  }
  discoveryOrder(catalogue.data.portraits,catalogue.data.roster)
  for(const entry of await readdir(root,{recursive:true,withFileTypes:true})){
    if(entry.isDirectory())continue
    const path=relative(root,join(entry.parentPath,entry.name)).split(sep).join('/')
    if(staged&&(!entry.isFile()||path!=='catalogue.json'&&!catalogue.files.has(path)))
      throw new SyncError('Unexpected file in downloaded catalogue')
    if(/\.webp$/i.test(path)&&!catalogue.files.has(path))
      throw new SyncError('Unlisted WebP. Reference it in the catalogue or add it to archive before syncing.')
  }
  await checkArt(catalogue)
  return (await manifest(catalogue)).revision
}

async function withReceipt(local,operation){
  local=resolve(local)
  if(await realpath(local)!==local)throw new SyncError('Use a regular local directory')
  const root=join(local,'catalogue')
  const receipt=join(local,'catalogue.revision')
  const lock=receipt+'.lock'
  const handle=await open(lock,'wx',0o600)
  let committed=false
  try{
    let previous
    try{
      if(!(await lstat(receipt)).isFile())throw new SyncError('Invalid receipt file')
      previous=(await readFile(receipt,'utf8')).trim()
      if(!hash.test(previous))throw new SyncError('Invalid catalogue receipt')
    }catch(error){
      if(error.code!=='ENOENT')throw error
    }
    await operation(root,previous,async target=>{
      await handle.writeFile(target+'\n')
      await handle.sync()
      await rename(lock,receipt)
      committed=true
    })
  }finally{
    await handle.close()
    if(!committed)await unlink(lock)
  }
}

export function sync(local,execute){
  return withReceipt(local,async(root,previous,save)=>{
    const target=await revision(root,{publishing:true})
    const privacy=async()=>{
      if(await execute('privacy')!=='private')throw new SyncError('Private bucket check failed')
    }
    await privacy()
    // A repeat still checks every object, including recovery after an interrupted verification.
    const result=await execute('publish',target,...(previous?[previous]:[]))
    if(result!==target)throw new SyncError('Publisher receipt mismatch')
    if(await execute('verify',target)!=='verified')throw new SyncError('Independent verification failed')
    await privacy()
    if(await revision(root)!==target)throw new SyncError('Local catalogue changed during sync')
    await save(target)
  })
}

async function present(path){
  try{return await lstat(path)}
  catch(error){
    if(error.code!=='ENOENT')throw error
  }
}

// A pull can initialize an empty checkout or advance a verified, clean cache.
// Never merge independent edits or discard the old directory on replacement.
export async function pull(local,receive){
  local=resolve(local)
  if(!await present(local))await mkdir(local,{mode:0o700})
  return withReceipt(local,async(root,previous,save)=>{
    const original=await present(root)
    if(original&&!original.isDirectory())throw new SyncError('Invalid local catalogue directory')
    const empty=original&&!(await readdir(root)).length
    async function checkLocal(){
      const now=await present(root)
      if(now?.ino===original?.ino&&now?.dev===original?.dev){
        if(!now)return
        if(empty&&!(await readdir(root)).length)return
        if(!empty&&previous&&await revision(root)===previous)return
      }
      throw new SyncError('Local catalogue has unverified changes. Preserve them before pulling.')
    }
    await checkLocal()
    const stage=await mkdtemp(join(local,'catalogue-pull-'))
    let installed=false
    try{
      const target=await receive(stage)
      if(!hash.test(target)||await revision(stage,{staged:true})!==target)
        throw new SyncError('Downloaded catalogue failed verification')
      await checkLocal()
      if(original&&!empty&&target===previous)return
      let backup
      if(original){
        // Keep authoring notes local across updates.
        const notes=join(root,'Artwork.md')
        const info=await present(notes)
        if(info){
          if(!info.isFile())throw new SyncError('Invalid local artwork notes')
          await copyFile(notes,join(stage,'Artwork.md'),constants.COPYFILE_EXCL)
        }
        backup=await mkdtemp(join(local,'catalogue-backup-'))
        await rename(root,join(backup,'catalogue'))
      }
      try{
        await rename(stage,root)
        installed=true
        await save(target)
      }catch(error){
        if(installed){
          await rename(root,stage)
          installed=false
        }
        if(backup)await rename(join(backup,'catalogue'),root)
        throw error
      }
      if(backup&&empty){
        await rmdir(join(backup,'catalogue'))
        await rmdir(backup)
      }
    }finally{
      if(!installed)await rm(stage,{recursive:true,force:true})
    }
  })
}

if(import.meta.main){
  if(process.env.CI||process.env.GITHUB_ACTIONS)throw new SyncError('Private sync is disabled in CI')
  const args=process.argv.slice(2)
  const pulling=args[0]==='pull'
  if(pulling||args[0]==='push')args.shift()
  const [flag,path,...extra]=args
  if((!pulling||args.length)&&(flag!=='--executor'||!path||!isAbsolute(path)||extra.length))
    throw new SyncError('Supply --executor /absolute/path/to/trusted-executor')
  try{
    if(pulling){
      const receive=path?stage=>executor(path)('download',stage):
        stage=>download(r2(process.env),stage)
      await pull('.local',receive)
      console.log('Private catalogue restored and verified.')
    }else{
      await sync('.local',executor(path))
      console.log('Private catalogue published and independently verified.')
    }
  }catch(error){
    console.error(error.code==='EEXIST'?'Another sync owns the receipt lock.':
      error instanceof SyncError?error.message:'Check the catalogue, receipt and storage access.')
    process.exitCode=1
  }
}
