import {randomBytes} from 'node:crypto'
import {readFileSync} from 'node:fs'

const template=readFileSync(new URL('./screen.html',import.meta.url),'utf8')
const keys=readFileSync(new URL('./keys.wav',import.meta.url),'base64')
const escape=value=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')

const normalize=line=>line.trim().replace(/\s+/g,' ').toLowerCase()
const visible=(note,step)=>note&&step>=note.from&&step<note.until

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

async function run(program,display,input,progress){
  let step=await progress(program.id)
  const {modes,rules}=program
  const {mode}=input
  if(!modes[mode]||modes[mode].from>step)return
  const line=normalize(input.line)
  const rule=rules.find(r=>(r.mode===mode||r.mode===undefined&&!modes[mode].masked)&&
    (r.from??0)<=step&&r.on.some(value=>normalize(value)===line))
  const next=rule?.next??(modes[mode].masked?0:mode)
  if(modes[next].from>Math.max(step,rule?.step??0))return
  if(rule?.step>step)step=await progress(program.id,rule.step)
  const name=line.split(' ',1)[0]
  const fallback=Object.hasOwn(display.replies,name)?display.replies[name]:name+': '+display.unknown
  const text=rule?.text??(modes[mode].masked?modes[mode].failure:fallback)
  const link=program.views?.find(v=>v.step<=step&&rule?.text.includes(v.path))?.path
  return {step,result:{text,link,mode:next,prompt:modes[next].prompt,masked:!!modes[next].masked,pace:rule?.pace}}
}

function sceneConfig(scene,idle){
  const targets=[scene,...scene.dialogues??[]].map(({area,action})=>({area,action}))
  if(scene.exit){
    const {area,action,shape}=scene.exit
    targets.push({area,action,shape,exit:true})
  }
  const initial={targets,alt:scene.alt}
  if(idle){
    const {period,effectMp3,motion}=idle
    initial.idle={period,effectMp3,motion}
  }
  return initial
}

const serialize=value=>JSON.stringify(value).replaceAll('<','\\u003c')

// A page view never opens a play session or advances an interaction.
export function screenReader(data,artwork,assigned,advance,progress,home){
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
      pages.set(view.path,{title:escape(view.title),config:serialize(sceneConfig(view.scene,view.idle)),
        scene:view.scene,sequence:view.sequence,gate:{item:program.id,step:view.step}})
    }
    const config=serialize(scene?sceneConfig(scene):{display})
    pages.set(path,{title:escape(title),config,display,scene,program})
  }
  return async(req,res,cookie)=>{
    const [path,query]=req.url.split('?')
    if(home&&(path==='/'||path==='/index.html')&&['GET','HEAD'].includes(req.method)){
      let html=home
      if(cookie)for(const {id,annotation} of annotations){
        if(visible(annotation,await progress(cookie,id)))
          html=html.replace('</head>',()=>'<!--\n'+annotation.text+'\n-->\n</head>')
      }
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store'})
      res.end(req.method==='HEAD'?undefined:html)
      return true
    }
    const page=pages.get(path.replace(/\/$/,''))
    if(!page)return false
    const {title,config,display,scene,program,gate,sequence}=page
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
    if((requiresFace&&!face)||(gate&&!(await progress(cookie,gate.item)>=gate.step))){
      if(document)res.writeHead(302,{Location:'/','Referrer-Policy':'no-referrer'})
      else res.writeHead(403)
      res.end()
      return true
    }
    if(src&&req.method==='POST'){
      const id=req.headers['x-interact']
      if(program&&id==='input'){
        const input=await readInput(req)
        const output=input&&await run(program,display,input,(item,step)=>progress(cookie,item,step))
        if(!output){
          res.writeHead(400)
          res.end()
          return true
        }
        const active=visible(program.annotation,output.step)
        const routed=/(?:^|;\s*)__Host-variant=1(?:;|$)/.test(req.headers.cookie??'')
        if(active&&!routed){
          // Routing hint only. The document always checks the owner's saved progress.
          res.setHeader('Set-Cookie','__Host-variant=1; Path=/; Max-Age=34560000; HttpOnly; Secure; SameSite=Lax')
        }else if(!active&&routed&&annotations.length===1&&program.annotation){
          res.setHeader('Set-Cookie','__Host-variant=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax')
        }
        res.writeHead(200,{'Content-Type':'application/json'})
        res.end(JSON.stringify(output.result))
        return true
      }
      if(!/^[1-9]\d*$/.test(id)||Number(id)>dialogues.length+1)return false
      const dialogue=dialogues[Number(id)-2]
      const encode=async key=>(await artwork(key)).toString('base64')
      let payload
      if(sequence){
        const {image,motion,effectMp3,closeMp3,close,lines}=sequence
        payload={portrait:await encode(face.src),flip:!!face.flip,art:await encode(image),
          motion,effectMp3,closeMp3,close,lines:lines.map(({speaker,text,mirror})=>({speaker,text,mirror}))}
      }else if(dialogue?.effectMp3){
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
      }else{
        payload={...display,frame:frame?await encode(frame):undefined}
        if(program){
          payload.commands=Object.keys(display.replies)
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
