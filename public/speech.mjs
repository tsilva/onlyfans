import {clamp} from './layout.mjs'

export const messageLimit=40
export const usernameLimit=16
export const defaultUsername=id=>'fan'+String(id).padStart(3,'0')
export const displayHandle=(id,name)=>'@'+(name||defaultUsername(id))

// Keep letter text selectable and literal, including any angle brackets.
export function letterParagraphs({lines=[],emphasis={}},id,username){
  const fill=text=>text.replace(/\{id\}|\{username(?:\|([^{}]+))?\}/g,(token,fallback)=>{
    if(token==='{id}')return id??token
    return id?displayHandle(id,username):fallback??''
  })
  return lines.map(line=>{
    const p=document.createElement('p'),marks=[]
    for(const [style,tag] of [['bold','strong'],['italic','em'],['underline','u']]){
      for(const phrase of emphasis[style]??[]){
        const start=line.indexOf(phrase)
        if(start>=0)marks.push({start,phrase,tag})
      }
    }
    let cursor=0
    for(const {start,phrase,tag} of marks.sort((a,b)=>a.start-b.start)){
      if(start<cursor)continue
      const mark=document.createElement(tag)
      mark.textContent=fill(phrase)
      p.append(fill(line.slice(cursor,start)),mark)
      cursor=start+phrase.length
    }
    p.append(fill(line.slice(cursor)))
    return p
  })
}

// Only reserve spellings the generator can actually issue.
export function numberedUsername(name){
  const number=Number(name.slice(3))
  return Number.isSafeInteger(number)&&number>0&&name.toLowerCase()===defaultUsername(number)
}

// Empty restores the generated handle.
export function usernameText(raw,id){
  const trimmed=raw.trim(),name=trimmed.replace(/^@/,'')
  if(!trimmed||name.toLowerCase()===defaultUsername(id))return ''
  if(!name||name.length>usernameLimit||/[^a-zA-Z0-9_]/.test(name)||numberedUsername(name))return null
  return name
}

// Count Unicode code points so a supplementary character uses one slot.
export function messageText(raw){
  const text=raw.normalize('NFC').trim()
  if([...text].length>messageLimit||/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(raw))return null
  if(text&&!/[^\s\p{Default_Ignorable_Code_Point}]/u.test(text))return null
  return text.replace(/\s+/gu,' ')
}

// Keep one in-flight write and one replaceable draft. An empty string is
// a deletion, while null cancels an invalid or still-composing draft.
export function autosave(write,report){
  let draft=null,timer,sending=false,disposed=false,retries=0
  function schedule(delay){
    clearTimeout(timer)
    timer=setTimeout(flush,delay)
  }
  async function flush(){
    clearTimeout(timer)
    timer=undefined
    if(sending||disposed||draft===null)return
    const text=draft
    sending=true
    report('Saving…')
    let status
    try{status=await write(text)}catch{status=0}
    sending=false
    if(disposed)return
    if(status===204)report(text?'Saved':'Removed',text)
    if(draft!==text){
      // Typing continued, or the field lost focus during the request.
      if(draft!==null&&!timer)schedule(status===204?1000:0)
      return
    }
    if(status===204){
      draft=null
      clearTimeout(timer)
    }else if((status===429||status===0||status>=500)&&retries++<3){
      schedule(1100*retries)
    }else report(status===409?'Name taken':'Not saved')
  }
  return {
    get draft(){return draft},
    // Keep a failed draft for editing, but only preview it while a save is pending.
    get pendingText(){return !disposed&&(sending||timer!==undefined)?draft:null},
    edit(text){
      draft=text
      retries=0
      clearTimeout(timer)
      if(text!==null)schedule(850)
    },
    flush,
    dispose(){disposed=true;clearTimeout(timer)}
  }
}

// Leave room for the number beneath the chin when the bubble has to flip.
export function bubblePosition({x,y,d},w,h,width,height,toolbar){
  const left=clamp(x-width/2,8,w-width-8)
  const above=y-d*.43-height-14
  const below=above<toolbar+8&&y<h/2
  const top=clamp(below?y+d*.46+34:above,8,h-height-8)
  return {left,top,below,tail:clamp(x-left,20,width-20)}
}

export function chatter(){
  let next=0,until=0,speaker=0
  return function(now,heads,messages,w,h,busy){
    if(busy){
      next=until=0
      return 0
    }
    if(!next){
      next=now+6000+Math.random()*6000
    }else if(now>=next){
      const candidates=heads.filter(a=>messages.get(a.id)&&a.room>=.8&&
        a.x>0&&a.x<w&&a.y>0&&a.y<h)
      speaker=candidates[Math.floor(Math.random()*candidates.length)]?.id??0
      until=now+3400
      next=until+6000+Math.random()*6000
    }
    return now<until?speaker:0
  }
}
