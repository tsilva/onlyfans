import {createHmac,timingSafeEqual} from 'node:crypto'

// Original cookies are random secrets. Only their digests survive on the
// server, so give a returning browser a signed reference to the same save.
export function ownerCookies(salt,original){
  const sign=key=>createHmac('sha256',salt).update('resume|'+key).digest('hex')
  return {
    issue:key=>key+'.'+sign(key),
    resolve(value){
      if(!value)return
      if(/^[a-f0-9]{64}$/.test(value))return original(value)
      const match=/^([a-f0-9]{64})\.([a-f0-9]{64})$/.exec(value)
      if(match&&timingSafeEqual(Buffer.from(match[2]),Buffer.from(sign(match[1]))))return match[1]
    }
  }
}
