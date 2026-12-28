import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdir,mkdtemp,readFile,readdir,realpath,rm,writeFile,symlink,stat} from 'node:fs/promises'
import {spawnSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {localCatalogue} from './catalogue.mjs'
import {manifest,publish,verifyR2} from './r2.mjs'
import {download} from './scripts/download-catalogue.mjs'
import {pull,sync} from './scripts/sync-catalogue.mjs'

const sample=await localCatalogue('sample')
const active='catalogue/current.json'

async function setup(t){
  const dir=await realpath(await mkdtemp(join(tmpdir(),'fixture-pull-')))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const local=join(dir,'.local'),root=join(local,'catalogue')
  const files=new Map()
  const store=async(key,bytes)=>{
    if(!bytes)return files.get(key)
    files.set(key,{bytes,etag:'"fixture"'})
  }
  const receive=stage=>download(async(key,...rest)=>{
    assert.equal(rest.length,0)
    return store(key)
  },stage)
  const data=structuredClone(sample.data)
  const extra='artwork/archive/sample.webp'
  data.archive=[extra]
  const source={data,read:key=>sample.read(key===extra?data.portraits[0].src:key)}
  const first=await publish(source,store)
  const receipt=()=>readFile(join(local,'catalogue.revision'),'utf8')
  return {local,root,files,store,source,extra,first,receive,receipt}
}

test('fresh read-only pull restores the manifest, archive, receipt and every playable file',async t=>{
  const {local,root,first,extra,receive,receipt}=await setup(t)
  await pull(local,receive)
  const catalogue=await localCatalogue(root)
  assert.equal((await manifest(catalogue)).revision,first)
  assert.equal(await receipt(),first+'\n')
  assert(catalogue.files.has(extra))
  assert.equal(catalogue.files.size,sample.files.size+1)
  if(process.platform!=='win32'){
    assert.equal((await stat(root)).mode&0o077,0)
    assert.equal((await stat(join(root,extra))).mode&0o077,0)
  }
  const before=await stat(root)
  await pull(local,receive)
  assert.equal((await stat(root)).ino,before.ino)
  assert.deepEqual((await readdir(local)).sort(),['catalogue','catalogue.revision'])
})

test('clean updates keep the previous catalogue and local artwork notes',async t=>{
  const {local,root,first,receive,receipt,source,store}=await setup(t)
  await pull(local,receive)
  await writeFile(join(root,'Artwork.md'),'Local notes')
  source.data.phrases.push('Updated sample')
  const second=await publish(source,store,first)
  await pull(local,receive)
  assert.equal(await receipt(),second+'\n')
  assert.equal(await readFile(join(root,'Artwork.md'),'utf8'),'Local notes')
  const backup=(await readdir(local)).find(s=>s.startsWith('catalogue-backup-'))
  assert.equal((await manifest(await localCatalogue(join(local,backup,'catalogue')))).revision,first)
})

test('a restored checkout can publish and a second machine can safely catch up',async t=>{
  const {local,root,first,receive,receipt,source,store}=await setup(t)
  const other=join(local,'other')
  await mkdir(root,{recursive:true})
  await pull(local,receive)
  await pull(other,receive)
  source.data.phrases.push('New sample line')
  await writeFile(join(root,'catalogue.json'),JSON.stringify(source.data))
  const execute=async(op,target,previous)=>{
    if(op==='privacy')return 'private'
    if(op==='publish'){
      assert.equal(previous,first)
      return publish(await localCatalogue(root),store,previous,target)
    }
    assert.equal(op,'verify')
    await verifyR2(store,target)
    return 'verified'
  }
  await sync(local,execute)
  assert.notEqual(await receipt(),first+'\n')
  await pull(other,receive)
  const updated=await localCatalogue(join(other,'catalogue'))
  assert.deepEqual(updated.data,source.data)
  assert.equal((await manifest(updated)).revision+'\n',await receipt())
})

test('interruption, unexpected files and receipt failure preserve the original cache',async t=>{
  const {local,root,first,receive,receipt,source,store}=await setup(t)
  await pull(local,receive)
  source.data.phrases.push('Another sample')
  await publish(source,store,first)
  await assert.rejects(pull(local,async stage=>{
    await writeFile(join(stage,'partial'),'partial')
    throw Error('Interrupted')
  }),/Interrupted/)
  await assert.rejects(pull(local,async stage=>{
    const target=await receive(stage)
    await writeFile(join(stage,'unexpected'),'extra')
    return target
  }),/Unexpected file/)
  assert.equal(await receipt(),first+'\n')
  assert.deepEqual((await readdir(local)).sort(),['catalogue','catalogue.revision'])
  await assert.rejects(pull(local,async stage=>{
    const target=await receive(stage)
    // Simulate a filesystem conflict at receipt commit time.
    await rm(join(local,'catalogue.revision'))
    await mkdir(join(local,'catalogue.revision'))
    return target
  }),{code:process.platform==='win32'?'EPERM':'EISDIR'})
  assert.equal((await manifest(await localCatalogue(root))).revision,first)
})

test('refuse unsynced or concurrent edits, active locks and symlink destinations',async t=>{
  const {local,root,first,receive,receipt,source}=await setup(t)
  await pull(local,receive)
  const lock=join(local,'catalogue.revision.lock')
  await writeFile(lock,'held')
  await assert.rejects(pull(local,receive),{code:'EEXIST'})
  await rm(lock)
  source.data.phrases.push('Work in progress')
  const edit=JSON.stringify(source.data)
  await assert.rejects(pull(local,async stage=>{
    const revision=await receive(stage)
    await writeFile(join(root,'catalogue.json'),edit)
    return revision
  }),/unverified changes/)
  await assert.rejects(pull(local,receive),/unverified changes/)
  assert.equal(await readFile(join(root,'catalogue.json'),'utf8'),edit)
  assert.equal(await receipt(),first+'\n')
  if(process.platform!=='win32'){
    await rm(root,{recursive:true})
    await symlink(local,root)
    await assert.rejects(pull(local,receive),/Invalid local/)
  }
})

test('reject incomplete, corrupt, unsafe or changing snapshots without installing them',async t=>{
  const {local,files,store,receive}=await setup(t)
  const key=[...files.keys()].find(k=>k!==active)
  const original=files.get(key)
  files.delete(key)
  await assert.rejects(pull(local,receive),/verification failed/)
  files.set(key,{bytes:Buffer.from('bad')})
  await assert.rejects(pull(local,receive),/verification failed/)
  files.set(key,original)
  let reads=0
  await assert.rejects(pull(local,stage=>download(k=>
    k===active&&++reads===2?null:store(k),stage)),/changed during download/)
  await assert.rejects(pull(local,async stage=>{
    await receive(stage)
    return '0'.repeat(64)
  }),/failed verification/)
  const bad=JSON.parse(files.get(active).bytes)
  bad.data.archive=['artwork/../escape.webp']
  files.set(active,{bytes:Buffer.from(JSON.stringify(bad))})
  await assert.rejects(pull(local,receive),/Invalid catalogue/)
  assert.deepEqual(await readdir(local),[])
})

test('CI cannot invoke private pull even with an executor',()=>{
  const result=spawnSync(process.execPath,['scripts/sync-catalogue.mjs','pull','--executor',process.execPath],
    {env:{CI:'true'},encoding:'utf8'})
  assert.notEqual(result.status,0)
  assert.match(result.stderr,/disabled in CI/)
})
