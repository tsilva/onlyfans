import {defaultUsername,letterParagraphs} from './speech.mjs'

const $=selector=>document.querySelector(selector)
const register=$('#roster'),sheets=$('.sheets'),notice=$('#assignment')
const file=$('#profile'),back=$('#profile .back'),find=$('#profile .dismiss')
const mug=$('#profile img'),fileName=$('#file-name'),identity=$('#file-identity'),bio=$('#file-bio')
const application=$('#application'),meter=$('.ticket progress'),retry=$('.ticket button')
const status=$('.ticket span'),verify=$('#verify')

let reading
function fillFile(profile){
  fileName.textContent=profile.name
  identity.textContent=profile.identity
  bio.textContent=profile.bio
}
function openFile(src,label,mine=false){
  mug.hidden=typeof src!=='string'
  if(mug.hidden)mug.after(src)
  else mug.src=src
  $('#profile .mug').classList.toggle('mine',mine)
  $('#profile figcaption').textContent=label+(mine?' (you)':'')
  file.showModal()
  file.scrollTop=0
  $('.file-copy').scrollTop=0
}
back.onclick=$('#profile .close').onclick=()=>file.close()
file.onclose=()=>{
  if(file.open)return
  reading?.abort()
  find.onclick=null
  file.querySelector('.model-art')?.remove()
  mug.hidden=false
  mug.removeAttribute('src')
  fileName.textContent=identity.textContent=bio.textContent=''
}
export function presenterFile(profile,src){
  find.hidden=true
  fillFile(profile)
  openFile(src,profile.label??'')
}
async function fanFile(src,id,label,mine,go){
  reading?.abort()
  find.hidden=false
  find.textContent=mine?'Edit name & message':'Find in crowd'
  find.onclick=()=>{
    file.close()
    register.close()
    go(id)
  }
  fillFile({name:label,identity:'Retrieving file…',bio:''})
  openFile(src,label,mine)
  reading=new AbortController()
  const {signal}=reading
  try{
    const response=await fetch(src+'/profile',{signal})
    if(!response.ok)throw Error()
    const profile=await response.json()
    if(!signal.aborted)fillFile(profile)
  }catch{
    if(!signal.aborted)identity.textContent='File mislaid. Reopen the profile to try again.'
  }
}

export function modelSpecs(model){
  return model.rpm+' RPM · '+model.blades+(model.blades===1?' blade':' blades')+' · '+model.finish+' finish'
}
export function styleModel(prop,model){
  prop.classList.toggle('tall',Boolean(model.tall))
  prop.dataset.finish=model.finish
  prop.style.setProperty('--motor-top',model.top)
  prop.style.setProperty('--grille-width',model.grille)
  prop.style.setProperty('--rotor-width',model.span*100+'%')
  prop.querySelector('radialGradient').querySelectorAll('stop').forEach((stop,i)=>{
    stop.setAttribute('stop-color',model.hub[i])
  })
}
function modelArt(base,model,large=false){
  const frame=document.createElement('span'),prop=document.createElement('span')
  frame.className='model-art'
  prop.className='prop'
  const body=new Image(),rotor=document.createElement('span'),blades=new Image()
  rotor.className='rotor'
  rotor.append(blades)
  // Reuse the full-size grille's spokes and metal paint across the grid.
  const grille=$('.machine .grille').cloneNode(false)
  for(const part of $('.machine .grille').children){
    if(part.id==='spokes'){
      const spokes=document.createElementNS(grille.namespaceURI,'use')
      spokes.setAttribute('href','#spokes')
      grille.append(spokes)
    }else if(part.tagName==='defs')grille.append($('#hub').cloneNode(true))
    else grille.append(part.cloneNode(true))
  }
  const paint='paint-'+(large?'file':model.number)
  grille.querySelector('radialGradient').id=paint
  grille.querySelector('[fill="url(#hub)"]').setAttribute('fill','url(#'+paint+')')
  prop.append(body,rotor,grille)
  styleModel(prop,model)
  frame.append(prop)
  for(const img of [body,blades]){
    img.alt=''
    const src=base+'collection/'+model.number+(img===body?'':'/rotor')
    if(large)img.src=src
    else observeArt(img,src)
  }
  return frame
}
function modelCard(base,model){
  const button=document.createElement('button'),label=document.createElement('small')
  button.dataset.model=model.number
  button.setAttribute('aria-haspopup','dialog')
  label.textContent=button.title=model.displayName
  button.append(modelArt(base,model),label)
  button.onclick=()=>{
    find.hidden=true
    fillFile({name:model.displayName,identity:modelSpecs(model),bio:''})
    openFile(modelArt(base,model,true),'#'+model.number)
  }
  return button
}

// Only fetch artwork as unlocked slots scroll into view.
const lazy=new IntersectionObserver(entries=>{
  for(const entry of entries){
    if(!entry.isIntersecting)continue
    const img=entry.target
    lazy.unobserve(img)
    img.src=img.dataset.src
  }
},{root:sheets})
function observeArt(img,src){
  img.onerror=()=>setTimeout(()=>{
    if(img.isConnected)lazy.observe(img)
  },3000)
  img.dataset.src=src
  lazy.observe(img)
}
// The stream supplies the slot order before the count becomes clickable.
export function roster(base,mine,{size,ids},handle,go,collection=[]){
  const message=$('.recruit>span')
  message.hidden=!message.textContent||ids.length===size
  if(sheets.dataset.base!==base){
    sheets.dataset.base=base
    lazy.disconnect()
    sheets.replaceChildren()
  }
  while(sheets.childElementCount>size+collection.length)sheets.lastElementChild.remove()
  const slots=Array.from({length:size},(_,i)=>{
    const id=ids[i]
    const existing=sheets.children[i]
    if(!id&&existing?.disabled)return existing
    const name=id&&handle(id)
    const caption=name+(mine===id?' · You':'')
    const description='View profile of '+name+(mine===id?', you':'')
    if(id&&existing?.dataset.fan===String(id)&&existing.classList.contains('mine')===(mine===id)){
      existing.lastElementChild.textContent=caption
      existing.setAttribute('aria-label',description)
      return existing
    }
    const button=document.createElement('button'),label=document.createElement('small')
    if(id){
      button.dataset.fan=id
      const img=new Image()
      img.alt=''
      button.append(img)
      observeArt(img,base+'portrait/'+id)
      button.classList.toggle('mine',mine===id)
      button.onclick=()=>fanFile(img.dataset.src,id,handle(id),button.classList.contains('mine'),go)
      button.setAttribute('aria-haspopup','dialog')
      button.setAttribute('aria-label',description)
      label.textContent=caption
    }else{
      button.disabled=true
      button.append($('#silhouette').content.cloneNode(true))
      label.textContent='#'+(i+1)
      button.setAttribute('aria-label','Undiscovered face '+(i+1))
    }
    button.append(label)
    return button
  })
  for(const model of collection){
    const existing=sheets.children[slots.length]
    slots.push(existing?.dataset.model===String(model.number)?existing:modelCard(base,model))
  }
  for(const [i,slot] of slots.entries()){
    const old=sheets.children[i]
    if(!old)sheets.append(slot)
    else if(old!==slot)old.replaceWith(slot)
  }
}
register.onclose=()=>{
  if(register.open)return
  lazy.disconnect()
  sheets.replaceChildren()
}
$('#roster .dismiss').onclick=$('#roster .close').onclick=()=>register.close()
$('#assignment .dismiss').onclick=()=>notice.close()

// Deliver in order so a single saved offset also describes the entire archive.
export function mailbox(visibility,command){
  const icon=$('#mail'),badge=$('#mail small'),box=$('#inbox'),title=$('#mail-title')
  const body=$('.mail-body'),back=$('#inbox .back'),stamp=$('#inbox .stamp')
  const action=$('#inbox .dismiss'),error=$('.mail-error')
  const sender=$('#inbox .mail-sender')
  let base,count=0,offset=0,selected=0,request
  function badgeCount(){
    const unread=Math.max(0,count-offset)
    badge.hidden=!unread
    badge.textContent=unread?String(unread):''
    icon.title=unread?'Messages · '+unread+' unread':'Messages'
    icon.setAttribute('aria-label',icon.title)
  }
  function advance({messageCount,messageOffset:number}){
    if(number<offset||number===offset&&count===messageCount)return
    count=messageCount
    offset=number
    badgeCount()
    if(!box.open)return
    if(!selected)load(0)
    else if(selected<=offset){
      error.textContent=''
      nextAction(selected)
    }
  }
  function nextAction(number){
    const more=number<count
    action.textContent=more?'Next message':'Close'
    action.onclick=more?()=>load(number+1):()=>box.close()
    action.disabled=number>offset
  }
  function receipt(number,current){
    // As with transition notices, wait for a visible frame before saving the receipt.
    requestAnimationFrame(()=>requestAnimationFrame(async()=>{
      if(current.signal.aborted||!box.open||number<=offset)return
      if(document.hidden){
        document.addEventListener('visibilitychange',()=>receipt(number,current),{once:true,signal:current.signal})
        return
      }
      const path=base
      if(await command('read/'+number)){
        if(path===base&&number>offset)advance({messageCount:count,messageOffset:number})
      }else if(!current.signal.aborted&&number>offset){
        error.textContent='Could not save your place. Reopen this message to try again.'
      }
    }))
  }
  function list(subjects){
    stamp.hidden=false
    stamp.textContent=count>offset?(count-offset)+' unread':'Up to date'
    if(!subjects.length)body.textContent='No messages yet.'
    for(let i=subjects.length-1;i>=0;i--){
      const row=$('#mail-row').content.firstElementChild.cloneNode(true),unread=i===offset
      if(unread)row.className='unread'
      row.querySelector('svg').setAttribute('aria-label',unread?'Unread':'Read')
      row.append(subjects[i])
      row.onclick=()=>load(i+1)
      body.append(row)
    }
  }
  async function load(number){
    request?.abort()
    const current=request=new AbortController()
    selected=number
    error.textContent=''
    title.textContent='Inbox'
    sender.hidden=true
    body.textContent='Collecting mail…'
    stamp.hidden=true
    back.hidden=!number
    action.textContent='Close'
    action.onclick=()=>box.close()
    action.disabled=false
    try{
      const response=await fetch(base+(number?'inbox/'+number:'inbox'),{signal:current.signal})
      if(!response.ok)throw Error()
      const content=await response.json()
      if(current.signal.aborted)return
      body.replaceChildren()
      if(!number)list(content)
      else{
        title.textContent=content.subject
        sender.textContent=content.sender??''
        sender.hidden=!content.sender
        body.append(...letterParagraphs(content))
        nextAction(number)
        if(number>offset)receipt(number,current)
      }
      title.focus()
      box.scrollTop=0
    }catch{
      if(!current.signal.aborted)body.textContent='Could not collect mail. Reopen Messages to try again.'
    }
  }
  icon.onclick=()=>{
    box.showModal()
    load(0)
    visibility()
  }
  back.onclick=()=>load(0)
  $('#inbox .close').onclick=()=>box.close()
  box.onclose=()=>{
    if(box.open)return
    request?.abort()
    visibility()
  }
  return {
    advance,
    sync(path,state){
      if(path!==base){
        if(box.open)box.close()
        base=path
        count=-1
        offset=0
      }
      advance(state)
      icon.disabled=false
    }
  }
}

let loading
function loadWidget(){
  if(window.turnstile)return Promise.resolve(window.turnstile)
  if(!loading)loading=new Promise((resolve,reject)=>{
    const script=document.createElement('script')
    script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    const timeout=setTimeout(failed,15000)
    function failed(){
      clearTimeout(timeout)
      loading=null
      script.remove()
      reject(Error())
    }
    script.onload=()=>{
      clearTimeout(timeout)
      if(window.turnstile)resolve(window.turnstile)
      else failed()
    }
    script.onerror=failed
    document.head.append(script)
  })
  return loading
}
function tokenFor({siteKey,challenge},signal){
  if(!siteKey)return 'offline-sample'
  return loadWidget().then(api=>new Promise((resolve,reject)=>{
    signal.throwIfAborted()
    const id=api.render(verify,{
      sitekey:siteKey,action:'claim_face',cData:challenge,appearance:'interaction-only',
      callback:resolve,'error-callback':()=>{reject(Error());return true},
      'expired-callback':()=>reject(Error()),'timeout-callback':()=>reject(Error())
    })
    signal.addEventListener('abort',()=>{api.remove(id);reject(Error())},{once:true})
  }))
}

async function deviceId(){
  const {get}=await import('./neoprint.js')
  const result=await get({worker:false,collectors:[
    'webgl','gpu','math','screen','timing','intl','fonts','navigator','audio'
  ]})
  if(!result.components.screen?.value||!result.components.math?.value)throw Error()
  return result.crossBrowserId
}

let attempt,session,presenting
export function applying(){
  return presenting||Boolean(attempt&&!attempt.signal.aborted)
}
function cancel(){
  attempt?.abort()
  attempt=null
  retry.hidden=true
}
async function claim(){
  cancel()
  const current=attempt=new AbortController()
  const {signal}=current
  status.textContent='Checking your application…'
  const timeout=setTimeout(()=>current.abort(),120000)
  try{
    const [device,token]=await Promise.all([deviceId(),tokenFor(session.info,signal)])
    const response=await fetch(session.base+'claim',{
      method:'POST',headers:{'X-Play':session.channel},body:JSON.stringify({device,token}),signal
    })
    if(!response.ok)throw Error()
    // The server sends the assignment to every tab on the live connection.
  }catch{
    if(attempt!==current)return
    current.abort()
    status.textContent='Verification interrupted. Your time is saved.'
    retry.hidden=false
  }finally{clearTimeout(timeout)}
}
retry.onclick=claim
export function progress(blown){
  if(!session?.info?.goal)return
  meter.value=blown
  meter.hidden=blown>=meter.max
  if(session.info.duplicate){
    status.textContent='This device already has a face. Use the original browser to manage it, or keep playing here.'
  }else if(!meter.hidden){
    const seconds=Math.ceil((meter.max-blown)/1000)
    status.textContent=blown?seconds+'s until we check your application':'One face per device. Blow for '+seconds+'s to apply.'
  }else if(!attempt&&!document.hidden)claim()
}
export function applicationState(base,channel,info){
  if(session?.channel!==channel||!info?.goal||info.duplicate)cancel()
  session={base,channel,info}
  application.hidden=!info?.goal
  if(info?.goal){
    meter.max=info.goal
    progress(info.blown)
  }
}
export async function present(id,letter,visible,onShow){
  if(!letter||!visible()||presenting||notice.open)return
  presenting=true
  const {base,channel}=session
  const img=$('#assignment .mug img')
  img.src=base+'portrait/'+id
  img.alt='@'+defaultUsername(id)
  try{await img.decode()}catch{/* The number still identifies this assignment. */}
  presenting=false
  if(channel!==session.channel||!visible())return
  $('#assignment .mug strong').textContent=img.alt
  $('#assignedTitle').textContent=letter.title??''
  $('#assignment .stamp').textContent=letter.stamp??''
  $('#assignment .dismiss').textContent=letter.dismiss??'Close'
  $('#assignment .body').replaceChildren(...letterParagraphs(letter,id))
  notice.style.setProperty('--pop-x',(Math.random()-.5)*24+'vw')
  notice.style.setProperty('--pop-y',(Math.random()-.5)*12+'dvh')
  notice.showModal()
  onShow()
}
