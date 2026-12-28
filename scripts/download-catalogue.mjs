import {createHash} from 'node:crypto'
import {lstat,mkdir,readdir,writeFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {readR2} from '../r2.mjs'

// The caller provides a new private staging directory. Never use remote object
// keys as paths. readR2 validates the catalogue and hashes each downloaded file.
export async function download(store,stage){
  if(!(await lstat(stage)).isDirectory()||(await readdir(stage)).length)
    throw Error('Expected an empty staging directory')
  const active='catalogue/current.json'
  const first=await store(active)
  if(!first)throw Error('Missing published catalogue')
  const catalogue=await readR2(key=>key===active?first:store(key))
  const options={flag:'wx',mode:0o600}
  for(const key of catalogue.files){
    if(typeof key!=='string'||!/^(art|artwork)(\/[a-zA-Z0-9_-]+)+\.webp$/.test(key))
      throw Error('Invalid catalogue path')
    const file=join(stage,key)
    await mkdir(dirname(file),{recursive:true,mode:0o700})
    await writeFile(file,await catalogue.read(key),options)
  }
  await writeFile(join(stage,'catalogue.json'),JSON.stringify(catalogue.data,null,2)+'\n',options)
  if(!(await store(active))?.bytes.equals(first.bytes))throw Error('Catalogue changed during download')
  return createHash('sha256').update(first.bytes).digest('hex')
}
