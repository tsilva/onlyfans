import {randomUUID} from 'node:crypto'
import {game,unlockMs} from '../game.mjs'
import {messageText} from '../public/speech.mjs'
import {admit,allocate,player,transaction} from './store.mjs'

const lease=6000
export function requireState(ok,status=404){
  if(!ok)throw Object.assign(Error('Invalid game request'),{status})
}

// Postgres owns the clock, tab leases and display receipts. No request has
// to reach the worker holding the event stream. One row lock per browser.
export function sessions(pool,data,store,guard,clock){
  return async function transition(owner,sid,channel,action,input){
    return transaction(pool,async db=>{
      const opening=action==='open'
      if(opening)requireState(await admit(db,store.digest('address',input)),429)
      const row=await player(db,owner,opening)
      const now=clock()
      requireState(row)
      let s=row.session
      if(opening&&(!s||now-s.last>120000))
        s={last:now,tabs:{},challenge:randomUUID(),credits:120,updated:now}
      requireState(s&&(opening||s.live.sid===sid&&now-s.last<=120000))
      const play=game(data,row.id,Number(row.seed),row.progress,undefined,s.live)
      const tabs=Object.values(s.tabs)
      const active=tabs.filter(t=>t.visible)
      const moving=active.filter(t=>t.blowing)
      const elapsed=group=>Math.max(0,Math.min(now,Math.max(...group.map(t=>t.until)))-s.last)
      const motor=elapsed(moving)
      const changes=play.advance(motor,true)
      Object.assign(changes,play.advance(Math.max(0,elapsed(active)-motor),false))
      if(changes.repair)for(const t of tabs)t.blowing=false
      s.last=now
      for(const [key,t] of Object.entries(s.tabs)){
        if(t.until<now){
          t.blowing=t.visible=false
          if(now-t.until>30000)delete s.tabs[key]
        }else Object.assign(t.events,changes)
      }
      const allocation=()=>row.id?(row.unread?{letter:data.assignment?{lines:data.assignment.lines}:true}:undefined):
        {blown:play.blownMs,goal:unlockMs,siteKey:guard.siteKey,challenge:s.challenge,duplicate:s.duplicate}
      const state=()=>({...play.state(),allocation:allocation()})
      let result
      if(opening){
        requireState(Object.keys(s.tabs).length<8,429)
        s.tabs[channel]={visible:false,blowing:false,until:now+lease,events:{}}
        result={...state(),channel,message:row.message}
      }else if(action==='read'){
        s.credits=Math.min(120,s.credits+Math.max(0,now-s.updated)/50)
        s.updated=now
        requireState(s.credits>=1,429)
        s.credits--
        result=play.assets.get(input)
      }else{
        const tab=s.tabs[channel]
        requireState(tab,403)
        if(action==='close')delete s.tabs[channel]
        else if(action==='pulse'){
          tab.until=now+lease
          const {total}=(await db.query('SELECT coalesce(max(id),0) AS total FROM fan_game.claims')).rows[0]
          const nearby=tab.nearby?.length?(await db.query(
            "SELECT id,message AS text FROM fan_game.claims WHERE id=ANY($1::int[]) AND message<>'' ORDER BY id",
            [tab.nearby])).rows:[]
          result={total,nearby,events:tab.events,blown:play.blownMs,message:row.message,
            id:row.id,fast:tab.visible&&(tab.blowing||play.broken)}
          tab.events={}
        }else if(action==='pause')tab.visible=tab.blowing=false
        else if(action==='resume'){
          tab.visible=true
          tab.until=now+lease
          tab.events={sync:state()}
        }else if(action==='start'||action==='stop'){
          requireState(tab.visible,409)
          tab.blowing=action==='start'&&!play.broken
        }else if(action.startsWith('shown/')){
          requireState(tab.visible,409)
          play.shown(action.slice(6))
        }else if(action==='nearby'){
          const ids=input.split(',').map(Number)
          requireState(ids.length<=144&&ids.every(id=>Number.isSafeInteger(id)&&id>0&&id<=2147483647),400)
          requireState(!(tab.readAt>now),429)
          tab.readAt=now+100
          tab.nearby=ids
        }else if(action==='message'){
          requireState(row.id,403)
          const text=messageText(input)
          requireState(text!==null,400)
          requireState(!(s.editAt>now),429)
          s.editAt=now+1000
          await db.query('UPDATE fan_game.claims SET message=$1 WHERE owner=$2',[text,owner])
        }else if(action==='acknowledge'){
          requireState(row.id,403)
          await db.query('UPDATE fan_game.claims SET unread=false WHERE owner=$1',[owner])
        }else if(action==='claim'||action==='verified'){
          requireState(!s.duplicate,403)
          if(row.id)return {id:row.id}
          requireState(play.blownMs>=unlockMs,409)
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
            for(const t of Object.values(s.tabs))t.events.assigned={id,allocation:allocation(),total}
            result={id}
          }
        }else requireState(false)
      }
      s.live=play.liveSession()
      const progress=play.snapshot()
      const saved=row.id||progress.activeMs?progress:{}
      await db.query('UPDATE fan_game.players SET session=$1,progress=$2,touched=now() WHERE owner=$3',[s,saved,owner])
      return result
    })
  }
}
