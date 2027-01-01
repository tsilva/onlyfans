import {createHash} from 'node:crypto'

// Conditions never imply an ordering between IDs. A checkpoint stays earned
// if its author later adds requirements to the interactions leading to it.
export function meets(condition,earned){
  if(condition===undefined)return true
  if(typeof condition==='string')return earned.has(condition)
  if(Array.isArray(condition))return condition.every(c=>meets(c,earned))
  if(condition.any)return condition.any.some(c=>meets(c,earned))
  return meets(condition.all,earned)
}
export function available(node,earned){
  return !!node&&meets(node.requires,earned)&&(node.until===undefined||!meets(node.until,earned))
}

function visitProgram(screen,visit){
  const p=screen.program
  if(!p)return
  function stages(scene,parents){
    for(const stage of scene.stages??[]){
      visit(stage,parents,stage.field?'field':undefined)
      for(const match of stage.matches??[]){
        visit(match,[...parents,stage])
        for(const option of match.options??[])visit(option,[...parents,stage,match])
      }
    }
  }
  for(const mode of p.modes)visit(mode,[],'mode')
  for(const rule of p.rules)visit(rule,rule.mode===undefined?[]:[p.modes[rule.mode]])
  if(p.annotation)visit(p.annotation,[],'annotation')
  for(const mail of p.mail??[])visit(mail,[],'mail')
  stages(screen.scene,[])
  for(const view of p.views??[]){
    visit(view,[],'view')
    visit(view.idle,[view],'idle')
    visit(view.sequence,[view])
    stages(view.scene,[view])
  }
}

// Convert each original threshold once. Keep the numeric fields readable
// by older workers during promotion. They never define a new flag's position.
export function migrateStory(data,allocate=(item,step)=>createHash('sha256')
  .update(JSON.stringify([item,step])).digest('hex').slice(0,32)){
  if(data.milestones)return data
  const screens=structuredClone(data.screens??[]),milestones=[]
  function add(item,step){
    const id=allocate(item,step)
    milestones.push({id,legacy:{item,step}})
    return id
  }
  for(const screen of screens){
    const p=screen.program
    if(p){
      const ranks=new Set()
      visitProgram(screen,node=>{
        if(node.requires!==undefined||node.grants!==undefined||node.until!==undefined&&typeof node.until!=='number')
          throw Error('Missing milestone definitions')
        for(const n of [node.from,node.until,node.step])if(n)ranks.add(n)
      })
      const ids=new Map([...ranks].sort((a,b)=>a-b).map(n=>[n,add(p.id,n)]))
      visitProgram(screen,(node,parents,kind)=>{
        const gate=kind==='view'?node.step:node.from
        if(gate)node.requires=[ids.get(gate)]
        if(kind!=='view'&&node.step)
          node.grants=[...ids].filter(([n])=>n<=node.step).map(([,id])=>id)
      })
      for(const m of p.mail??[])m.id=allocate(p.id,'mail-'+m.from)
    }
    for(const {conversation:c} of screen.scene?.dialogues??[]){
      if(c&&c.exchanges.length>1)c.exchanges.forEach((e,i)=>{e.grants=[add(c.id,i)]})
    }
  }
  return {...data,screens,milestones}
}

const validId=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,96}$/.test(id)
function check(ok){
  if(!ok)throw Error('Invalid milestone definition or reference')
}
export function prepareStory(source){
  const data=source.milestones?{...source,screens:structuredClone(source.screens??[])}:migrateStory(source)
  const ids=new Set(),shared=new Set(),legacy=[],mailIds=new Set()
  check(Array.isArray(data.milestones))
  for(const flag of data.milestones){
    check(validId(flag?.id)&&!ids.has(flag.id)&&[undefined,'personal','global'].includes(flag.scope))
    ids.add(flag.id)
    if(flag.scope==='global')shared.add(flag.id)
    if(flag.legacy){
      const {item,step}=flag.legacy
      check(typeof item==='string'&&item.length&&Number.isSafeInteger(step)&&step>=0&&step<=2147483647&&
        !shared.has(flag.id)&&!legacy.some(l=>l.item===item&&l.step===step))
      legacy.push({item,step,flag:flag.id})
    }
  }
  function condition(c){
    if(typeof c==='string')return check(ids.has(c))
    if(Array.isArray(c)){
      check(c.length)
      return c.forEach(condition)
    }
    check(c&&typeof c==='object'&&Object.keys(c).length===1&&Array.isArray(c.any??c.all))
    condition(c.any??c.all)
  }
  const sources=[]
  function inspect(node,parents=[]){
    if(node.requires!==undefined)condition(node.requires)
    if(node.until!==undefined)condition(node.until)
    if(node.grants!==undefined){
      check(Array.isArray(node.grants)&&node.grants.length&&node.grants.every(id=>ids.has(id)))
      sources.push({node,parents})
    }
  }
  for(const screen of data.screens){
    const p=screen.program
    visitProgram(screen,(node,parents,kind)=>{
      if(typeof node.until==='number'){
        const end=legacy.find(l=>l.item===p.id&&l.step===node.until)
        check(end)
        node.until=[end.flag]
      }
      if(kind)check(node.grants===undefined)
      if(kind==='view'||node.from)check(node.requires!==undefined)
      if(kind!=='view'&&node.step)check(node.grants!==undefined)
      inspect(node,parents)
    })
    for(const m of p?.mail??[]){
      check(validId(m.id)&&!mailIds.has(m.id)&&m.requires&&m.until===undefined)
      mailIds.add(m.id)
    }
    for(const {conversation:c} of screen.scene?.dialogues??[]){
      for(const e of c?.exchanges??[]){
        inspect(e)
        if(c.exchanges.length>1)check(e.grants?.length)
      }
    }
  }
  // Compute positive reachability to catch dead prerequisites, allowing
  // alternative routes. A closing condition need not be true on every route.
  const possible=new Set()
  let size
  do{
    size=possible.size
    for(const {node,parents} of sources)
      if([node,...parents].every(n=>meets(n.requires,possible)))
        for(const id of node.grants)possible.add(id)
  }while(size!==possible.size)
  if(possible.size!==ids.size)throw Error('Unreachable milestone or circular prerequisite')
  return {...data,shared,legacyFlags:legacy}
}
