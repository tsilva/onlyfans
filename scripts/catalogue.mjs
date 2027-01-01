import {prepareStory} from '../milestones.mjs'
import {checkArt,localCatalogue} from '../catalogue.mjs'
import {checkPrivate} from './check-private.mjs'
import {checkModels} from '../game.mjs'
import {checkNotices,checkProfiles,discoveryOrder} from '../roster.mjs'
import {publish,r2,verifyR2} from '../r2.mjs'

const [command,revision,...extra]=process.argv.slice(2)
if(!['check','publish','verify'].includes(command)||extra.length||
  (command==='verify'&&!revision)||
  (revision!==undefined&&(command==='check'||!/^[a-f0-9]{64}$/.test(revision))))
  throw Error('Expected check, publish [previous-revision] or verify revision')
if(process.env.CI)throw Error('Private content is unavailable in CI')
try{
  if(command==='verify'){
    await verifyR2(r2(process.env),revision)
    console.log('Read-only verification passed')
  }else{
    const catalogue=await localCatalogue('.local/catalogue')
    prepareStory(catalogue.data)
    checkNotices(catalogue.data)
    checkProfiles(catalogue.data)
    checkModels(catalogue.data)
    discoveryOrder(catalogue.data.portraits,catalogue.data.roster)
    await checkArt(catalogue)
    if(command==='check')await checkPrivate(catalogue)
    if(command==='publish'){
      const published=await publish(catalogue,r2(process.env,true),revision)
      console.log('Verified revision',published)
    }else console.log('Private catalogue verified')
  }
}catch(error){
  console.error(error.message.startsWith('ENOENT')?'Private content missing':error.message)
  process.exitCode=1
}
