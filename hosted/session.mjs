import {assignmentContent} from '../roster.mjs'
import {randomUUID} from 'node:crypto'
import {game,playLease,settleViews} from '../game.mjs'
import {messageText,usernameText} from '../public/speech.mjs'
import {admit,allocate,discover,flagsSQL,player,sessionLifetime,transaction} from './store.mjs'
import {variantCookie} from '../screens.mjs'

async function restoreDevice(db,store,data,device){
  const {rows}=await db.query(`SELECT owner,
    (${flagsSQL('c.owner')}) AS flags
    FROM fan_game.claims c WHERE device=$1`,[store.digest('device',device)])
  const match=rows[0]
  if(match)return {restoreCookie:store.cookies.issue(match.owner),variant:variantCookie(data,new Set(match.flags))}
}

const maxTabs=8
export function requireState(ok,status=404){
  if(!ok)throw Object.assign(Error('Invalid game request'),{status})
}

// Workers share one locked player row for play time, views and display receipts.
export function sessions(pool,data,store,guard,clock){
  return async function transition(owner,sid,channel,action,input,viewId,openingArt){
    return transaction(pool,async db=>{
      const opening=action==='open'
      if(opening)requireState(await admit(db,store.digest('address',input),owner,clock()),429)
      const combined=(action==='nearby'||action==='stop')&&input?.population!==undefined
      const syncing=action==='sync'||combined
      let ids
      if(action==='nearby'){
        ids=(combined?input.text:input).split(',').map(Number)
        requireState(ids.length<=144&&ids.every(id=>Number.isSafeInteger(id)&&id>0&&id<=2147483647),400)
      }
      // Choose the new viewport under the lock, before querying any messages.
      function selectNearby(s){
        const now=clock()
        requireState(s&&s.live.sid===sid&&now-s.last<=sessionLifetime)
        const tab=s.tabs[channel]
        requireState(tab,403)
        if(ids)requireState(!(tab.readAt>now),429)
        return ids??tab.nearby
      }
      const row=await player(db,owner,opening,syncing?selectNearby:null,combined?input.population:syncing?input:null)
      const now=clock()
      requireState(row)
      let s=row.session
      if(opening&&(!s||now-s.last>sessionLifetime))
        s={last:now,tabs:{},challenge:randomUUID(),credits:120,updated:now}
      requireState(s&&(opening||s.live.sid===sid&&now-s.last<=sessionLifetime))
      const play=game(data,row.id,Number(row.seed),row.progress,undefined,s.live,()=>new Set(row.flags))
      const tabs=Object.values(s.tabs)
      if(s.live?.version!==2)for(const t of tabs)t.events={}
      const {installed}=settleViews(play,tabs,s.last,now)
      s.last=Math.max(now,s.last)
      if(opening){
        for(const [key,t] of Object.entries(s.tabs)){
          if(t.viewId===viewId||t.until<now&&Object.keys(s.tabs).length>=maxTabs)delete s.tabs[key]
        }
      }
      const allocation=()=>row.id?(row.unread?{letter:assignmentContent(data)}:undefined):
        {blown:play.blownMs,goal:data.rules.goal,siteKey:guard.siteKey,challenge:s.challenge}
      const state=()=>({...play.state(),allocation:allocation()})
      const roster=row.roster&&{size:store.order.length,ids:row.roster}
      let result
      if(opening){
        viewId??=randomUUID()
        requireState(Object.keys(s.tabs).length<maxTabs,429)
        s.tabs[channel]={viewId,visible:false,blowing:false,until:now+playLease,events:{}}
        result={...state(),channel,viewId,message:row.message,username:row.username,total:row.total,roster,registryNotice:data.registryNotice}
        if(openingArt)result.opening=openingArt(result,s)
      }else{
        const tab=s.tabs[channel]
        requireState(tab,403)
        tab.until=now+playLease
        if(action==='close')delete s.tabs[channel]
        else if(action==='pause')tab.visible=tab.blowing=false
        else if(action==='resume'){
          tab.visible=true
          tab.events={sync:state()}
        }else if(action==='start'||action==='stop'){
          requireState(tab.visible,409)
          tab.blowing=action==='start'&&!play.busy
        }else if(action.startsWith('peel/')){
          requireState(tab.visible,409)
          result=play.peel(action.slice(5),tab.blowing)
          if(result)for(const t of tabs)if(t!==tab&&t.visible)t.events.phrase=result
        }else if(action.startsWith('shown/')){
          requireState(tab.visible,409)
          play.shown(action.slice(6))
        }else if(action==='nearby'){
          requireState(!(tab.readAt>now),429)
          tab.readAt=now+100
          tab.nearby=ids
        }else if(action==='username'){
          requireState(row.id,403)
          const name=usernameText(input,row.id)
          requireState(name!==null,400)
          requireState(!(s.renameAt>now),429)
          s.renameAt=now+1000
          if(!name)await db.query('DELETE FROM fan_game.usernames WHERE id=$1',[row.id])
          else try{
            await db.query(`INSERT INTO fan_game.usernames(id,username) VALUES ($1,$2)
              ON CONFLICT(id) DO UPDATE SET username=excluded.username`,[row.id,name])
          }catch(error){
            if(error.code==='23505')requireState(false,409)
            throw error
          }
        }else if(action==='message'){
          requireState(row.id,403)
          const text=messageText(input)
          requireState(text!==null,400)
          requireState(!(s.editAt>now),429)
          s.editAt=now+1000
          await db.query('UPDATE fan_game.claims SET message=$1 WHERE owner=$2',[text,owner])
        }else if(action.startsWith('read/')){
          requireState(play.readMessage(Number(action.slice(5))),409)
          for(const t of Object.values(s.tabs))t.events.mailbox=play.mailbox()
        }else if(action==='acknowledge'){
          requireState(row.id,403)
          await db.query('UPDATE fan_game.claims SET unread=false WHERE owner=$1',[owner])
        }else if(action==='device'){
          requireState(!row.id,403)
          requireState(!tab.checkedDevice,429)
          tab.checkedDevice=true
          result=await restoreDevice(db,store,data,input)??{duplicate:false}
        }else if(action==='claim'||action==='verified'){
          if(row.id)return {id:row.id}
          requireState(play.blownMs>=data.rules.goal,409)
          if(action==='claim'){
            requireState(!(s.retryAt>now),429)
            s.retryAt=now+2000
            result={challenge:s.challenge}
          }else{
            requireState(input.challenge===s.challenge,409)
            const id=await allocate(db,store,owner,input.device)
            if(!id){
              const restore=await restoreDevice(db,store,data,input.device)
              requireState(restore,409)
              return restore
            }
            play.assign(id)
            row.id=id
            row.unread=true
            const {total}=(await db.query('SELECT coalesce(max(id),0) AS total FROM fan_game.claims')).rows[0]
            for(const t of Object.values(s.tabs))t.events.ownership={id,allocation:allocation(),total}
            result={id}
          }
        }else requireState(action==='sync')
        if(syncing){
          if(roster)tab.events.roster=roster
          if(row.id&&data.screens?.some(s=>s.program?.mail))tab.events.mailbox=play.mailbox()
          result={total:row.total,nearby:row.nearby,events:tab.events,blown:play.blownMs,message:row.message,username:row.username,
            id:row.id,visible:tab.visible,blowing:tab.blowing}
          tab.events={}
        }
      }
      if(installed!==undefined&&data.rules.rotate)await discover(db,installed,owner,now)
      s.live=play.liveSession()
      const progress=play.snapshot()
      const saved=row.id||progress.activeMs||progress.messageOffset?progress:{}
      await db.query('UPDATE fan_game.players SET session=$1,progress=$2,touched=now() WHERE owner=$3',[s,saved,owner])
      return result
    })
  }
}
