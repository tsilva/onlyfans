// The presence of the public key controls rendering only. The server always
// verifies a single-use token, including which session requested it.
export function turnstile(env,send=fetch){
  const {TURNSTILE_SITE_KEY:siteKey,TURNSTILE_SECRET_KEY:secret,TURNSTILE_HOSTNAME:hostname}=env
  if(![siteKey,secret,hostname].every(s=>typeof s==='string'&&s.trim())||
    !/^[a-z0-9.-]+$/.test(hostname)||/^[123]x000000/.test(siteKey)||/^[123]x000000/.test(secret))
    throw Error('Configure a real Turnstile site key, secret key and hostname')
  return {
    siteKey,
    async verify(token,challenge){
      const response=await send('https://challenges.cloudflare.com/turnstile/v0/siteverify',{
        method:'POST',body:new URLSearchParams({secret,response:token}),
        redirect:'error',signal:AbortSignal.timeout(8000)
      })
      if(!response.ok)throw Error('Verification unavailable')
      const result=await response.json()
      return result.success===true&&result.hostname===hostname&&
        result.action==='claim_face'&&result.cdata===challenge
    }
  }
}

export function protection(mode,env){
  if(mode==='sample'&&env.NODE_ENV!=='production'&&!env.TURNSTILE_SITE_KEY&&!env.TURNSTILE_SECRET_KEY)
    return {siteKey:null,verify:async token=>token==='offline-sample'}
  return turnstile(env)
}
