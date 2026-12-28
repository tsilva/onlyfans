import {execFile} from 'node:child_process'
import {lstat,open,readFile,readdir,realpath,rename,unlink} from 'node:fs/promises'
import {isAbsolute,join,resolve} from 'node:path'
import {promisify} from 'node:util'
import {checkArt,localCatalogue} from '../catalogue.mjs'
import {manifest} from '../r2.mjs'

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

async function revision(root){
  const catalogue=await localCatalogue(root)
  for(const path of await readdir(root,{recursive:true})){
    if(/\.webp$/i.test(path)&&!catalogue.files.has(path))
      throw new SyncError('Unlisted WebP. Reference it in the catalogue or add it to archive before syncing.')
  }
  await checkArt(catalogue)
  return (await manifest(catalogue)).revision
}

export async function sync(local,execute){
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
    const target=await revision(root)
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
    await handle.writeFile(target+'\n')
    await handle.sync()
    await rename(lock,receipt)
    committed=true
  }finally{
    await handle.close()
    if(!committed)await unlink(lock)
  }
}

if(import.meta.main){
  if(process.env.CI||process.env.GITHUB_ACTIONS)throw new SyncError('Private sync is disabled in CI')
  const [flag,path,...extra]=process.argv.slice(2)
  if(flag!=='--executor'||!path||!isAbsolute(path)||extra.length)
    throw new SyncError('Supply --executor /absolute/path/to/trusted-executor')
  try{
    await sync('.local',executor(path))
    console.log('Private catalogue published and independently verified.')
  }catch(error){
    console.error(error.code==='EEXIST'?'Another sync owns the receipt lock.':
      error instanceof SyncError?error.message:'Check the local catalogue, artwork and receipt.')
    process.exitCode=1
  }
}
