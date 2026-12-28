const $=selector=>document.querySelector(selector)
const register=$('#roster'),sheets=$('.sheets'),notice=$('#assignment')
const application=$('#application'),meter=$('.ticket progress'),retry=$('.ticket button')
const status=$('.ticket span'),verify=$('#verify')

// Only fetch portraits as their unlocked slots scroll into view.
const lazy=new IntersectionObserver(entries=>{
  for(const entry of entries){
    if(!entry.isIntersecting)continue
    const img=entry.target
    lazy.unobserve(img)
    img.src=img.dataset.src
  }
},{root:sheets})
let revision=0
export async function roster(base,mine,go){
  if(!register.open)return
  const current=++revision
  try{
    const response=await fetch(base+'roster')
    if(!response.ok)throw Error()
    const {size,ids}=await response.json()
    if(!register.open||revision!==current)return
    $('.ledger span').textContent=!ids.length?'Blow for 10 seconds to join':ids.length===size?'Collection complete':'Select a face to find it'
    $('.ledger strong').textContent=ids.length+' / '+size
    if(sheets.dataset.base!==base){
      sheets.dataset.base=base
      lazy.disconnect()
      sheets.replaceChildren()
    }
    const slots=Array.from({length:size},(_,i)=>{
      const id=ids[i]
      const existing=sheets.children[i]
      if(existing?.dataset.fan===String(id)&&id){
        existing.classList.toggle('mine',mine===id)
        return existing
      }
      const button=document.createElement('button'),label=document.createElement('small')
      if(id){
        button.dataset.fan=id
        const img=new Image()
        img.onerror=()=>setTimeout(()=>{
          if(img.isConnected)lazy.observe(img)
        },3000)
        img.alt=''
        img.dataset.src=base+'portrait/'+id
        button.append(img)
        lazy.observe(img)
        button.classList.toggle('mine',mine===id)
        button.onclick=()=>{register.close();go(id)}
        button.setAttribute('aria-label','Find fan '+id+(mine===id?', you':''))
        label.textContent='#'+id+(mine===id?' · You':'')
      }else{
        button.disabled=true
        button.append($('#silhouette').content.cloneNode(true))
        button.classList.toggle('next',i===ids.length)
        label.textContent=i===ids.length?'Next':'#'+(i+1)
        button.setAttribute('aria-label','Undiscovered face '+(i+1))
      }
      button.append(label)
      return button
    })
    for(const [i,slot] of slots.entries()){
      const old=sheets.children[i]
      if(!old)sheets.append(slot)
      else if(old!==slot)old.replaceWith(slot)
    }
  }catch{
    if(current===revision)$('.ledger span').textContent='Could not load the register. Reopen to retry.'
  }
}
register.onclose=()=>{
  revision++
  lazy.disconnect()
  sheets.replaceChildren()
  $('.ledger strong').textContent=''
}
for(const button of register.querySelectorAll('button'))button.onclick=()=>register.close()
$('#assignment .dismiss').onclick=()=>notice.close()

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
    status.textContent='This device matches a previous claim. You can still play.'
  }else if(!meter.hidden){
    const seconds=Math.ceil((meter.max-blown)/1000)
    status.textContent=blown?seconds+'s left to earn your face':'Blow for 10s to earn your face'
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
  const img=$('.mug img')
  img.src=base+'portrait/'+id
  img.alt='Fan #'+id
  try{await img.decode()}catch{/* The number still identifies this assignment. */}
  presenting=false
  if(channel!==session.channel||!visible())return
  $('.mug strong').textContent='FAN #'+id
  const lines=letter.lines??[]
  $('#assignment .body').replaceChildren(...lines.map(text=>{
    const p=document.createElement('p')
    p.textContent=text.replaceAll('{id}',id)
    return p
  }))
  notice.style.setProperty('--pop-x',(Math.random()-.5)*24+'vw')
  notice.style.setProperty('--pop-y',(Math.random()-.5)*12+'dvh')
  notice.showModal()
  onShow()
}
