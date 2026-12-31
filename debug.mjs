import {presentModel} from './game.mjs'
import {characterProfile,collectionCards,helpContent,portraitIds,portraitFrame} from './roster.mjs'

export const debugPath='/events/debug/'

// Each request can land on a different worker. The tab owns the counters,
// and this reader has no player, session, or database interface.
export function debugReader(data,playable,artwork,clock){
  // Keep preview numbers independent of real claims and discovery order.
  const faces=playable.toSorted((a,b)=>a.index-b.index)
  const models=data.models
  const indices=Array.from(models.keys())
  const limits=new Map()
  function allow(address,cost){
    const now=clock()
    let bucket=limits.get(address)
    if(!bucket){
      if(limits.size>=1024)limits.delete(limits.keys().next().value)
      bucket={at:now,credits:120}
      limits.set(address,bucket)
    }
    bucket.credits=Math.min(120,bucket.credits+Math.max(0,now-bucket.at)/50)
    bucket.at=now
    if(bucket.credits<cost)return false
    bucket.credits-=cost
    return true
  }
  function show(number){
    const model=models[number-1]
    return {number,model:presentModel(model,({width,sizes},part)=>{
      const src=debugPath+'collection/'+number+(part==='rotor'?'/rotor':'')
      const detail=src+'/detail'
      return {src,detail,sizes,srcset:src+' '+width+'w, '+detail+' '+(width*2)+'w'}
    })}
  }
  return async(req,res,address)=>{
    const finish=status=>{res.writeHead(status);res.end()}
    const json=value=>{
      res.setHeader('Content-Type','application/json')
      res.end(JSON.stringify(value))
    }
    if(req.method!=='GET')return finish(405)
    const action=req.url.slice(debugPath.length)
    const ids=portraitIds(action)
    if(!allow(address,ids?.length??1))return finish(429)
    if(ids){
      const batch=ids.map(id=>faces[id-1])
      if(batch.some(face=>!face))return finish(404)
      const frames=await Promise.all(batch.map(async face=>portraitFrame(face,await artwork(face.src))))
      res.setHeader('Content-Type','application/octet-stream')
      return res.end(Buffer.concat(frames.flat()))
    }
    if(action==='start'){
      const {office,stamp,dismiss,share}=data.ui
      return json({size:faces.length,portraitBatch:4,ui:{office,stamp,dismiss,share},...show(1)})
    }
    if(action==='help')return json(helpContent(data))
    const next=/^next\/([1-9]\d{0,8})$/.exec(action)
    if(next&&Number(next[1])<=models.length)return json(show(Number(next[1])%models.length+1))
    const roster=/^roster\/(all|[1-9]\d{0,8})$/.exec(action)
    if(roster){
      const size=roster[1]==='all'?indices.length:Number(roster[1])
      if(size>indices.length)return finish(404)
      return json({collection:collectionCards(data,indices.slice(0,size))})
    }
    const portrait=/^portrait\/([1-9]\d{0,8})(\/detail|\/profile)?$/.exec(action)
    const part=/^collection\/([1-9]\d{0,8})(\/rotor)?(\/detail)?$/.exec(action)
    let key
    if(portrait){
      const face=faces[Number(portrait[1])-1]
      if(!face)return finish(404)
      if(portrait[2]==='/profile'){
        const profile=characterProfile(face)
        return profile?json(profile):finish(404)
      }
      if(face.flip)res.setHeader('X-Flip','1')
      key=portrait[2]?face.detail:face.src
    }else if(part){
      const model=models[Number(part[1])-1]
      const image=part[2]?model?.rotor:model
      key=part[3]?image?.detail:image?.src
    }
    if(!key)return finish(404)
    const bytes=await artwork(key)
    res.setHeader('Content-Type','image/webp')
    res.end(bytes)
  }
}
