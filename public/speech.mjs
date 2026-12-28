import {clamp} from './layout.mjs'

export const messageLimit=40

// Count Unicode code points so a supplementary character uses one slot.
export function messageText(raw){
  const text=raw.normalize('NFC').trim()
  if([...text].length>messageLimit||/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(raw))return null
  if(text&&!/[^\s\p{Default_Ignorable_Code_Point}]/u.test(text))return null
  return text.replace(/\s+/gu,' ')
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
