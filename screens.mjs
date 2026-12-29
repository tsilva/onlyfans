import {randomBytes} from 'node:crypto'
import {readFileSync} from 'node:fs'

const template=readFileSync(new URL('./screen.html',import.meta.url),'utf8')
const keys=readFileSync(new URL('./keys.wav',import.meta.url),'base64')
const escape=value=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')

// A page view never opens a play session or advances an interaction.
export function screenReader(data,artwork,assigned,advance){
  const pages=new Map()
  for(const {path,title,banner,label,prompt,boot,unknown,replies,scene} of data.screens??[]){
    const display={banner,label,prompt,boot,unknown,replies,keys}
    const targets=scene&&[scene,...scene.dialogues??[]].map(({area,action})=>({area,action}))
    if(scene?.exit){
      const {area,action,shape}=scene.exit
      targets.push({area,action,shape,exit:true})
    }
    const initial=scene?{targets,alt:scene.alt}:{display}
    const config=JSON.stringify(initial).replaceAll('<','\\u003c')
    pages.set(path,{title:escape(title),config,display,scene})
  }
  return async(req,res,cookie)=>{
    const [path,query]=req.url.split('?')
    const page=pages.get(path.replace(/\/$/,''))
    if(!page)return false
    const {title,config,display,scene}=page
    const {src,frame,requiresFace,dialogues=[]}=scene??{}
    const read=req.method==='GET'||req.method==='HEAD'
    const document=read&&query!=='image'
    const {'sec-fetch-site':site,'sec-fetch-mode':mode,'sec-fetch-dest':dest}=req.headers
    if(site==='cross-site'&&(!document||(mode&&mode!=='navigate')||(dest&&dest!=='document'))){
      res.writeHead(403)
      res.end()
      return true
    }
    res.setHeader('X-Robots-Tag','noindex, nofollow')
    const face=requiresFace&&cookie&&await assigned(cookie)
    if(requiresFace&&!face){
      if(document)res.writeHead(302,{Location:'/','Referrer-Policy':'no-referrer'})
      else res.writeHead(403)
      res.end()
      return true
    }
    if(src&&req.method==='POST'){
      const id=req.headers['x-interact']
      if(!/^[1-9]\d*$/.test(id)||Number(id)>dialogues.length+1)return false
      const dialogue=dialogues[Number(id)-2]
      const encode=async key=>(await artwork(key)).toString('base64')
      let payload
      if(dialogue?.effectMp3){
        payload={effectMp3:dialogue.effectMp3,motion:dialogue.motion}
      }else if(dialogue){
        const c=dialogue.conversation
        const portrait=!c||c.exchanges.some(e=>e.question)?await encode(face.src):undefined
        if(c){
          const step=c.exchanges.length===1?0:await advance(cookie,c.id,c.exchanges.length-1)
          const {question,reply}=c.exchanges[step]
          const {speaker,outline,motion,effectMp3}=c
          payload={lines:question?[question]:[],response:{speaker,outline,reply,motion,effectMp3}}
        }else payload={lines:dialogue.lines}
        if(payload.lines.length)Object.assign(payload,{portrait,flip:!!face.flip})
        if(dialogue.motion)payload.motion=dialogue.motion
      }else payload={...display,frame:frame?await encode(frame):undefined}
      res.writeHead(200,{'Content-Type':'application/json'})
      res.end(JSON.stringify(payload))
      return true
    }
    if(!read)return false
    if(src&&query==='image'){
      const bytes=await artwork(src)
      res.writeHead(200,{'Content-Type':'image/webp'})
      res.end(req.method==='HEAD'?undefined:bytes)
      return true
    }
    const nonce=randomBytes(18).toString('base64')
    const fields={title,config,nonce}
    res.writeHead(200,{
      'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store',
      'Referrer-Policy':'no-referrer',
      'Content-Security-Policy':"default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; "+
        "img-src 'self' data:; connect-src 'self'; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'"
    })
    res.end(req.method==='HEAD'?undefined:template.replace(/\{\{(\w+)\}\}/g,(_,name)=>fields[name]))
    return true
  }
}
