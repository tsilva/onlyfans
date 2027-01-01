import {available} from './milestones.mjs'
import {randomBytes} from 'node:crypto'
import {readFileSync} from 'node:fs'

const template=readFileSync(new URL('./screen.html',import.meta.url),'utf8')
const keys=readFileSync(new URL('./keys.wav',import.meta.url),'base64')
const escape=value=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')

const normalize=line=>line.trim().replace(/\s+/g,' ').toLowerCase()

// Recreate the routing hint when a browser resumes an existing save.
export function variantCookie(data,earned){
  if(data.screens?.some(({program:p})=>available(p?.annotation,earned)))
    return '__Host-variant=1; Path=/; Max-Age=34560000; HttpOnly; Secure; SameSite=Lax'
}

async function readInput(req){
  const size=Number(req.headers['content-length'])
  if(!Number.isInteger(size)||size<=0||size>4096)return
  const chunks=[]
  let length=0
  for await(const chunk of req){
    length+=chunk.length
    if(length>size)return
    chunks.push(chunk)
  }
  try{
    const input=JSON.parse(Buffer.concat(chunks).toString())
    if(Number.isSafeInteger(input?.mode)&&typeof input.line==='string'&&input.line.length<=512)return input
  }catch{}
}

// Suggest only explicitly listed inputs usable at this prompt. Never expose
// other rules, masked answers or their conditions to the browser.
function suggestions({modes,rules},mode,earned){
  if(modes[mode].masked||!rules.some(r=>r.complete))return
  const choices=new Set()
  for(const rule of rules){
    if(!rule.complete||(rule.mode??mode)!==mode||!available(rule,earned))continue
    for(const value of rule.on)choices.add(normalize(value))
  }
  return [...choices]
}

function run(program,display,input,earned){
  const {modes,rules}=program
  const {mode}=input
  if(!available(modes[mode],earned))return
  const line=normalize(input.line)
  const eligible=r=>(r.mode===mode||r.mode===undefined&&!modes[mode].masked)&&available(r,earned)
  const rule=rules.find(r=>eligible(r)&&r.on.some(value=>normalize(value)===line))
  const name=line.split(' ',1)[0]
  // An argument error supplies text only. Never run the bare command's effects.
  const error=!rule&&!modes[mode].masked&&line!==name
    ?rules.find(r=>r.invalidArguments&&eligible(r)&&r.on.some(value=>normalize(value)===name))?.invalidArguments
    :undefined
  const next=rule?.next??(modes[mode].masked?0:mode)
  const after=new Set([...earned,...rule?.grants??[]])
  if(!available(modes[next],after))return
  const fallback=Object.hasOwn(display.replies,name)?display.replies[name]:name+': '+display.unknown
  const text=rule?.text??error??(modes[mode].masked?modes[mode].failure:fallback)
  const link=program.views?.find(v=>available(v,after)&&rule?.text.includes(v.path))?.path
  const typing=rule?.typing
  return {grants:rule?.grants,result:{text,link,mode:next,prompt:modes[next].prompt,masked:!!modes[next].masked,pace:rule?.pace,
    typing:typing&&{prefix:typing.prefix,interval:typing.interval},suggestions:suggestions(program,next,after)}}
}

function stageFor(scene,slot,earned){
  return scene.stages?.findLast(s=>s.slot===slot&&available(s,earned))
}

function sceneConfig(scene,idle,earned){
  const targets=[scene,...scene.dialogues??[]]
  const slots=new Set([...targets.keys()].map(i=>i+1))
  for(const s of scene.stages??[])slots.add(s.slot)
  const initial={targets:[],alt:scene.alt,audio:!!idle}
  for(const slot of slots){
    const stage=stageFor(scene,slot,earned)
    if(!stage&&!targets[slot-1])continue
    const {area,action,shape,mark,alt}={...targets[slot-1],...stage}
    if(alt&&slot===1)initial.alt=alt
    initial.targets.push({area,action,shape,slot,mark})
  }
  if(scene.exit){
    const {area,action,shape}=scene.exit
    initial.targets.push({area,action,shape,exit:true})
  }
  if(available(idle,earned)){
    const {period,effectMp3,motion}=idle
    initial.idle={period,effectMp3,motion}
  }
  return initial
}

// Project only the current turn. Resolve submissions against the latest
// saved milestones, including when a second tab has moved the player ahead.
function resolve(stage,input,earned,face){
  const fill=text=>text?.replace(/\{(id|name|identity|line)\}/g,(_,key)=>
    key==='line'?input?.line.trim():key==='id'?face.id:face.profile?.[key]??'')
  const {panel,field}=stage
  if(panel){
    const {title,body,rows,link,label,stamp,note}=panel
    return {panel:{title,body:fill(body),note:fill(note),rows:rows?.map(row=>row.map(fill)),link,label,stamp},grants:stage.grants}
  }
  let result=stage,choices
  if(field){
    if(!input){
      const {title,hint,submit,wheel,erase,limit,effectMp3}=field
      return {field:{title,hint:fill(hint),submit,wheel,erase,limit,effectMp3}}
    }
    const value=input.line.trim()
    if(!value||value.length>field.limit||field.wheel&&!/^\d+$/.test(value))return
    const current=at=>stage.matches.findLast(m=>available(m,at)&&
      (m.personal?Number(value)===face.id:m.value===undefined||value===m.value))
    const match=current(earned)
    if(!match)return
    result=match
    if(input.mode){
      const answer=match.options?.find(o=>o.key===input.mode&&available(o,earned))
      if(!answer)return
      result=answer
      if(answer.grants)choices=current(new Set([...earned,...answer.grants]))?.options
    }
  }
  const lines=result.lines.map(({speaker,text,mirror,other,anonymous})=>({speaker,text:fill(text),mirror,other,anonymous}))
  const after=new Set([...earned,...result.grants??[]])
  const options=(choices??result.options)?.filter(o=>available(o,after)).map(({key,text})=>({key,text}))
  return {lines,options,grants:result.grants}
}

const serialize=value=>JSON.stringify(value).replaceAll('<','\\u003c')

// A page view never opens a play session or advances an interaction.
export function screenReader(data,artwork,assigned,progress,home){
  const pages=new Map()
  const annotations=[]
  for(const {path,title,banner,label,prompt,boot,unknown,replies,scene,program} of data.screens??[]){
    const display={banner,label,prompt,boot,unknown,replies,keys}
    if(program){
      display.mode=0
      display.prompt=program.modes[0].prompt
      if(program.annotation)annotations.push(program)
    }
    for(const view of program?.views??[]){
      pages.set(view.path,{title:escape(view.title),scene:view.scene,idle:view.idle,
        sequence:view.sequence,gate:view})
    }
    pages.set(path,{title:escape(title),display,scene,program})
  }
  return async(req,res,cookie)=>{
    const [path,query]=req.url.split('?')
    if(home&&(path==='/'||path==='/index.html')&&['GET','HEAD'].includes(req.method)){
      let html=home
      const earned=cookie&&annotations.length?await progress(cookie):new Set()
      if(cookie)for(const {annotation} of annotations){
        if(available(annotation,earned))
          html=html.replace('</head>',()=>'<!--\n'+annotation.text+'\n-->\n</head>')
      }
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store'})
      res.end(req.method==='HEAD'?undefined:html)
      return true
    }
    const page=pages.get(path.replace(/\/$/,''))
    if(!page)return false
    const {title,display,scene,program,gate,sequence,idle}=page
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
    const earned=face&&(gate||scene.stages)?await progress(cookie):new Set()
    if((requiresFace&&!face)||(gate&&!available(gate,earned))){
      if(document)res.writeHead(302,{Location:'/','Referrer-Policy':'no-referrer'})
      else res.writeHead(403)
      res.end()
      return true
    }
    if(src&&req.method==='POST'){
      function route(saved){
        const hint=variantCookie(data,saved)
        const routed=/(?:^|;\s*)__Host-variant=1(?:;|$)/.test(req.headers.cookie??'')
        if(hint&&!routed)res.setHeader('Set-Cookie',hint)
        else if(!hint&&routed)res.setHeader('Set-Cookie','__Host-variant=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax')
      }
      const id=req.headers['x-interact']
      if(program&&id==='input'){
        const input=await readInput(req)
        let output
        const saved=input&&await progress(cookie,current=>{
          output=run(program,display,input,current)
          return output?.grants
        })
        if(!output){
          res.writeHead(400)
          res.end()
          return true
        }
        route(saved)
        res.writeHead(200,{'Content-Type':'application/json'})
        res.end(JSON.stringify(output.result))
        return true
      }
      if(!/^[1-9]\d*$/.test(id))return false
      const slot=Number(id)
      const stage=stageFor(scene,slot,earned)
      if(!stage&&slot>dialogues.length+1)return false
      const dialogue=dialogues[slot-2]
      const encode=async key=>(await artwork(key)).toString('base64')
      let payload
      if(stage||sequence){
        const submitted=Number(req.headers['content-length']??0)>0||req.headers['transfer-encoding']
        const input=submitted&&stage?.field?await readInput(req):undefined
        let turn
        const saved=await progress(cookie,current=>{
          if(gate&&!available(gate,current)||stageFor(scene,slot,current)!==stage)return
          if(!stage&&!available(sequence,current))return
          turn=(!submitted||input)&&resolve(stage??sequence,input,current,face)
          return turn?.grants
        })
        if(!turn){
          res.writeHead(400)
          res.end()
          return true
        }
        const {lines,options,field,panel}=turn
        payload={lines,options,field,panel}
        if(lines)Object.assign(payload,{portrait:await encode(face.src),flip:!!face.flip})
        if(stage?.actor&&lines){
          const {speaker,outline,motion,effectMp3}=dialogues[stage.actor-1].conversation
          payload.actor={speaker,outline,motion,effectMp3}
        }
        if(sequence&&slot===1){
          const {image,motion,effectMp3,closeMp3,close}=sequence
          payload.close=close
          if(!input)Object.assign(payload,{art:await encode(image),motion,effectMp3,closeMp3})
        }
        if(turn.grants?.length)payload.update=sceneConfig(scene,idle,saved)
        route(saved)
      }else if(dialogue?.effectMp3){
        payload={effectMp3:dialogue.effectMp3,motion:dialogue.motion}
      }else if(dialogue){
        const c=dialogue.conversation
        const portrait=!c||c.exchanges.some(e=>e.question)?await encode(face.src):undefined
        if(c){
          let exchange
          const saved=await progress(cookie,current=>{
            const last=c.exchanges.findLastIndex(e=>e.grants?.every(id=>current.has(id)))
            exchange=c.exchanges.find((e,i)=>i>last&&available(e,current))??
              c.exchanges.findLast((e,i)=>i<=last&&available(e,current))
            return exchange?.grants
          })
          if(!exchange)return false
          route(saved)
          const {question,reply}=exchange
          const {speaker,outline,motion,effectMp3}=c
          payload={lines:question?[question]:[],response:{speaker,outline,reply,motion,effectMp3}}
        }else payload={lines:dialogue.lines}
        if(payload.lines.length)Object.assign(payload,{portrait,flip:!!face.flip})
        if(dialogue.motion)payload.motion=dialogue.motion
      }else{
        payload={...display,frame:frame?await encode(frame):undefined}
        if(program){
          payload.commands=Object.keys(display.replies)
          if(program.rules.some(r=>r.complete)){
            const current=scene.stages?earned:await progress(cookie)
            payload.suggestions=suggestions(program,0,current)
          }
          delete payload.replies
          delete payload.unknown
        }
      }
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
    const config=serialize(scene?sceneConfig(scene,idle,earned):{display})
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
