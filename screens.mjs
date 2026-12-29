import {randomBytes} from 'node:crypto'
import {readFileSync} from 'node:fs'

const template=readFileSync(new URL('./screen.html',import.meta.url),'utf8')
const escape=value=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')

// Serve only the requested presentation. No player session or file lookup by URL.
export function screenReader(data,artwork){
  const pages=new Map()
  for(const {path,title,banner,label,prompt,boot,unknown,replies,scene} of data.screens??[]){
    const display={banner,label,prompt,boot,unknown,replies}
    const initial=scene?{area:scene.area,alt:scene.alt,action:scene.action}:{display}
    const config=JSON.stringify(initial).replaceAll('<','\\u003c')
    pages.set(path,{title:escape(title),config,display,src:scene?.src,frame:scene?.frame})
  }
  return async(req,res)=>{
    const [path,query]=req.url.split('?')
    const page=pages.get(path.replace(/\/$/,''))
    if(!page)return false
    const {title,config,display,src,frame}=page
    res.setHeader('X-Robots-Tag','noindex, nofollow')
    if(src&&req.method==='POST'&&req.headers['x-interact']==='1'){
      const image=frame?(await artwork(frame)).toString('base64'):undefined
      res.writeHead(200,{'Content-Type':'application/json'})
      res.end(JSON.stringify({...display,frame:image}))
      return true
    }
    if(!['GET','HEAD'].includes(req.method))return false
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
