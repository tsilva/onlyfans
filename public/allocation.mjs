import {styleModel} from './world.mjs'
import {defaultUsername,displayHandle,letterParagraphs} from './speech.mjs'

const $=selector=>document.querySelector(selector)
const register=$('#roster'),sheets=$('.sheets'),notice=$('#assignment')
const file=$('#profile'),back=$('#profile .back'),find=$('#profile .dismiss')
const mug=$('#profile img'),fileName=$('#file-name'),identity=$('#file-identity'),bio=$('#file-bio')
const application=$('#application'),meter=$('.ticket progress'),retry=$('.ticket button')
const status=$('.ticket span'),fileStamp=$('.ticket .stamp'),verify=$('#verify')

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
  file.querySelector('canvas')?.remove()
  mug.hidden=false
  mug.removeAttribute('src')
  fileName.textContent=identity.textContent=bio.textContent=''
}
export function presenterFile(profile,src){
  find.hidden=true
  fillFile(profile)
  openFile(src,profile.label??'')
}
async function fanFile(src,id,label,mine,go,canvas){
  reading?.abort()
  find.hidden=false
  find.textContent=mine?'Edit name & message':'Find in crowd'
  find.onclick=()=>{
    file.close()
    register.close()
    go(id)
  }
  fillFile({name:label,identity:'Retrieving file…',bio:''})
  const picture=document.createElement('canvas')
  picture.dataset.fan=id
  picture.width=picture.height=1
  if(canvas.width>1)copyFace(picture,canvas)
  openFile(picture,label,mine)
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
let cardDate,fileDate
function discoveryCredit({discovery}){
  if(discovery===undefined)return
  if(discovery===null)return {label:'Standard issue',detail:'Standard issue. Every player starts with this fan.'}
  const {id,username,at}=discovery
  const label=id?displayHandle(id,username):'Visitor'
  cardDate??=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric'})
  fileDate??=new Intl.DateTimeFormat('en-GB',{dateStyle:'long',timeStyle:'long'})
  return {label,date:cardDate.format(at),detail:'Discovered by '+label+'\n'+fileDate.format(at)}
}
function modelCard(base,model){
  const button=document.createElement('button'),label=document.createElement('small')
  button.dataset.model=model.number
  button.setAttribute('aria-haspopup','dialog')
  label.textContent=button.title=model.displayName
  button.append(modelArt(base,model),label)
  const credit=discoveryCredit(model)
  if(credit){
    const number=document.createElement('b'),by=document.createElement('small')
    number.textContent='#'+model.number
    by.className='finder'
    by.textContent=credit.label
    button.append(number,by)
    if(credit.date){
      const date=document.createElement('time')
      date.dateTime=new Date(model.discovery.at).toISOString()
      date.textContent=credit.date
      button.append(date)
    }
    button.title=button.ariaLabel='#'+model.number+' '+model.displayName+'. '+credit.detail
  }
  button.onclick=()=>{
    find.hidden=true
    fillFile({name:model.displayName,identity:modelSpecs(model),bio:credit?.detail??''})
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

// The crowd already owns decoded portraits and in-flight requests. Keep
// canvas backing stores only for the rows in and just outside the viewport.
const cards=new Map()
let visibleCards
function copyFace(canvas,image){
  canvas.width=image.width
  canvas.height=image.height
  canvas.getContext('2d').drawImage(image,0,0)
}
const cardObserver=new IntersectionObserver(entries=>{
  for(const {target,isIntersecting} of entries){
    if(!target.isConnected)continue
    const id=Number(target.dataset.fan)
    if(isIntersecting)cards.set(id,target)
    else if(cards.get(id)===target){
      cards.delete(id)
      target.width=target.height=1
    }
  }
  visibleCards=undefined
},{root:sheets,rootMargin:globalThis.navigator?.connection?.saveData?'0px':'140px 0px'})
function clearSheets(){
  lazy.disconnect()
  cardObserver.disconnect()
  cards.clear()
  visibleCards=undefined
  sheets.replaceChildren()
}
export function registryPortraits(portraits){
  if(!visibleCards)visibleCards=new Set(cards.keys())
  for(const [id,canvas] of cards){
    if(canvas.width>1)continue
    const image=portraits.get(id)?.image
    if(!image)continue
    copyFace(canvas,image)
    if(file.open){
      const picture=file.querySelector('canvas')
      if(picture?.dataset.fan===String(id))copyFace(picture,image)
    }
  }
  return visibleCards
}
// The opening snapshot supplies the slot order before the count becomes clickable.
export function roster(base,mine,{size,ids},handle,go,collection=[]){
  const message=$('.recruit>span')
  message.hidden=!message.textContent||ids.length===size
  if(sheets.dataset.base!==base){
    sheets.dataset.base=base
    clearSheets()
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
      const canvas=document.createElement('canvas')
      canvas.dataset.fan=id
      canvas.width=canvas.height=1
      canvas.setAttribute('aria-hidden','true')
      button.append(canvas)
      // Start the first two rows without waiting for layout and intersection.
      if(i<8){
        cards.set(id,canvas)
        visibleCards=undefined
      }
      cardObserver.observe(canvas)
      button.classList.toggle('mine',mine===id)
      button.onclick=()=>fanFile(base+'portrait/'+id,id,handle(id),button.classList.contains('mine'),go,canvas)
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
    const current=existing?.dataset.model===String(model.number)&&
      existing.querySelector('.finder')?.textContent===discoveryCredit(model)?.label
    slots.push(current?existing:modelCard(base,model))
  }
  for(const [i,slot] of slots.entries()){
    const old=sheets.children[i]
    if(!old)sheets.append(slot)
    else if(old!==slot){
      if(old.dataset.fan){
        cardObserver.unobserve(old.firstElementChild)
        const id=Number(old.dataset.fan)
        if(cards.get(id)===old.firstElementChild)cards.delete(id)
        visibleCards=undefined
      }
      old.replaceWith(slot)
    }
  }
}
register.onclose=()=>{
  if(register.open)return
  clearSheets()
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
async function checkDevice(view,identify){
  const check=view.check=new AbortController()
  const {signal}=check
  // Keep the game playable even when the browser stalls collecting a fingerprint.
  const timeout=setTimeout(()=>{
    check.abort()
    finish()
  },5000)
  function finish(){
    clearTimeout(timeout)
    if(session!==view||!view.check)return
    view.check=null
    progress(view.blown)
  }
  try{
    const device=await identify()
    if(signal.aborted)return
    view.device=device
    const response=await fetch(view.base+'device',{
      method:'POST',headers:{'X-Play':view.channel},body:device,signal
    })
    if(response.ok){
      const {duplicate,restored}=await response.json()
      if(signal.aborted||view!==session)return
      if(restored){
        view.check=null
        view.refresh(true)
      }else view.duplicate=duplicate===true
    }
  }catch{
    // The verified claim still enforces uniqueness if the early lookup fails.
  }finally{finish()}
}
async function claim(){
  cancel()
  const current=attempt=new AbortController()
  const {signal}=current
  status.textContent='Checking your application…'
  const timeout=setTimeout(()=>current.abort(),120000)
  try{
    const [device,token]=await Promise.all([session.device??deviceId(),tokenFor(session.info,signal)])
    const response=await fetch(session.base+'claim',{
      method:'POST',headers:{'X-Play':session.channel},body:JSON.stringify({device,token}),signal
    })
    if(!response.ok)throw Error()
    const result=await response.json()
    if(attempt===current)session.refresh(result.restored===true)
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
  session.blown=blown
  if(session.check)return
  application.hidden=false
  meter.value=blown
  meter.hidden=session.duplicate||blown>=meter.max
  fileStamp.hidden=!session.duplicate
  if(session.duplicate){
    status.textContent='Blow here. Edit in your original browser.'
  }else if(!meter.hidden){
    const seconds=Math.ceil((meter.max-blown)/1000)
    status.textContent=blown?seconds+'s until we check your application':'One face per device. Blow for '+seconds+'s to apply.'
  }else if(!attempt&&!document.hidden)claim()
}
export function applicationState(base,channel,info,refresh,identify=deviceId){
  if(!session||session.channel!==channel||!info?.goal||info.duplicate){
    session?.check?.abort()
    cancel()
    session={base,channel,info,refresh,duplicate:info?.duplicate,blown:info?.blown}
    application.hidden=true
    if(info?.goal&&!info.duplicate)checkDevice(session,identify)
  }else session.info=info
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
