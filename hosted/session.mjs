import {assignmentContent} from '../roster.mjs'
import {randomUUID} from 'node:crypto'
import {game} from '../game.mjs'
import {messageText,usernameText} from '../public/speech.mjs'
import {admit,allocate,player,renewPaused,sessionLifetime,transaction} from './store.mjs'

const lease=6000,maxTabs=8
export function requireState(ok,status=404){
  if(!ok)throw Object.assign(Error('Invalid game request'),{status})
}

// Postgres owns the clock, tab leases and display receipts. No request has
// to reach the worker holding the event stream. One row lock per browser.
export function sessions(pool,data,store,guard,clock){
  return async function transition(owner,sid,channel,action,input,viewId,lastEventId){
    if(action==='renew'){
      if(await renewPaused(pool,owner,sid,channel,clock(),lease))return {renewed:true}
      action='pulse'
    }
    return transaction(pool,async db=>{
      const opening=action==='open'
      if(opening)requireState(await admit(db,store.digest('address',input),owner,clock()),429)
      const pulse=action==='pulse'
      const row=await player(db,owner,opening,pulse?channel:null,pulse?input:null)
      const now=clock()
      requireState(row)
      let s=row.session
      if(opening&&(!s||now-s.last>sessionLifetime))
        s={last:now,tabs:{},challenge:randomUUID(),credits:120,updated:now}
      requireState(s&&(opening||s.live.sid===sid&&now-s.last<=sessionLifetime))
      // EventSource echoes the previous stream's label. Scope it to the
      // cookie owner's live session. A bare legacy ID cannot identify a tab.
      let nativeRetry=false
      if(opening&&lastEventId&&s.live){
        const label=/^([a-f0-9-]{36})\.([a-f0-9-]{36})\.[a-f0-9-]{36}$/.exec(lastEventId)
        if(label&&label[1]===s.live.sid){
          viewId??=label[2]
          nativeRetry=viewId===label[2]
        }else nativeRetry=lastEventId===s.live.sid
        // Decide under the player lock before replacing the first channel.
        // A new document has no label and can always reload immediately.
        if(nativeRetry&&viewId&&Object.values(s.tabs).some(tab=>
          tab.viewId===viewId&&tab.reconnect?.label===lastEventId&&now-tab.reconnect.at<1000))
          return {overlap:true}
      }
      const play=game(data,row.id,Number(row.seed),row.progress,undefined,s.live)
      const tabs=Object.values(s.tabs)
      if(s.live?.version!==2)for(const t of tabs)t.events={}
      const active=tabs.filter(t=>t.visible)
      const moving=active.filter(t=>t.blowing)
      const elapsed=group=>Math.max(0,Math.min(now,Math.max(...group.map(t=>t.until)))-s.last)
      const motor=elapsed(moving)
      const changes=play.advance(motor,true)
      Object.assign(changes,play.advance(Math.max(0,elapsed(active)-motor),false))
      if(changes.transition)for(const t of tabs)t.blowing=false
      s.last=now
      for(const [key,t] of Object.entries(s.tabs)){
        if(t.until<now){
          t.blowing=t.visible=false
          // Give late pulses a grace period unless a new stream needs the slot.
          if(now-t.until>30000||opening&&Object.keys(s.tabs).length>=maxTabs)delete s.tabs[key]
        }else Object.assign(t.events,changes)
      }
      const allocation=()=>row.id?(row.unread?{letter:assignmentContent(data)}:undefined):
        {blown:play.blownMs,goal:data.rules.goal,siteKey:guard.siteKey,challenge:s.challenge,duplicate:s.duplicate}
      const state=()=>({...play.state(),allocation:allocation()})
      const roster=row.roster&&{size:store.order.length,ids:row.roster}
      let result
      if(opening){
        // A proxy can keep pulsing a replaced document. Retire only that
        // view under the owner lock, before enforcing the concurrent tab cap.
        viewId??=randomUUID()
        for(const [key,tab] of Object.entries(s.tabs))if(tab.viewId===viewId)delete s.tabs[key]
        requireState(Object.keys(s.tabs).length<maxTabs,429)
        s.tabs[channel]={viewId,visible:false,blowing:false,until:now+lease,events:{}}
        if(nativeRetry){
          s.tabs[channel].reconnect={label:lastEventId,at:now}
          // Interaction cancels idle retirement but cannot erase the label.
          s.tabs[channel].retry={opened:now}
        }
        result={...state(),channel,viewId,message:row.message,username:row.username,total:row.total,roster,registryNotice:data.registryNotice}
      }else{
        const tab=s.tabs[channel]
        requireState(tab,403)
        if(tab.retry&&!pulse){
          if(now-tab.retry.opened>12000)delete tab.retry
          else if(action==='pause'&&!tab.retry.paused)tab.retry.paused=true
          else if(action!=='nearby'||tab.nearby)delete tab.retry
        }
        if(action==='close')delete s.tabs[channel]
        else if(pulse&&tab.retry?.paused&&tab.nearby&&!tab.visible&&now-tab.retry.opened>=95000){
          // Retire under the same lock as resume, never on a stale snapshot.
          delete s.tabs[channel]
          result={retired:true}
        }else if(pulse){
          tab.until=now+lease
          if(roster)tab.events.roster=roster
          result={total:row.total,nearby:row.nearby,events:tab.events,blown:play.blownMs,message:row.message,username:row.username,
            id:row.id,visible:tab.visible,renewable:!tab.visible&&Object.keys(s.tabs).length===1,
            fast:tab.visible&&(tab.blowing||play.busy)}
          tab.events={}
        }else if(action==='pause')tab.visible=tab.blowing=false
        else if(action==='resume'){
          tab.visible=true
          tab.until=now+lease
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
          const ids=input.split(',').map(Number)
          requireState(ids.length<=144&&ids.every(id=>Number.isSafeInteger(id)&&id>0&&id<=2147483647),400)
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
        }else if(action==='claim'||action==='verified'){
          requireState(!s.duplicate,403)
          if(row.id)return {id:row.id}
          requireState(play.blownMs>=data.rules.goal,409)
          if(action==='claim'){
            requireState(!(s.retryAt>now),429)
            s.retryAt=now+2000
            result={challenge:s.challenge}
          }else{
            requireState(input.challenge===s.challenge,409)
            const id=await allocate(db,store,owner,input.device)
            if(id){
              play.assign(id)
              row.id=id
              row.unread=true
            }else s.duplicate=true
            const {total}=(await db.query('SELECT coalesce(max(id),0) AS total FROM fan_game.claims')).rows[0]
            for(const t of Object.values(s.tabs))t.events.ownership={id,allocation:allocation(),total}
            result={id}
          }
        }else requireState(false)
      }
      s.live=play.liveSession()
      const progress=play.snapshot()
      const saved=row.id||progress.activeMs||progress.messageOffset?progress:{}
      await db.query('UPDATE fan_game.players SET session=$1,progress=$2,touched=now() WHERE owner=$3',[s,saved,owner])
      return result
    })
  }
}
