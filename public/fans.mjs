const clamp=x=>Math.min(1,Math.max(0,x))
// Shape the tips and radiused edges independently of the metal reflections.
export function section(profile,r){
  const {min,max}=Math
  const [,widths,sweep,bow,cap,round]=profile
  const t=clamp((r-.17)/.81),s=t*5,i=min(4,Math.floor(s)),u=s-i
  // Catmull-Rom interpolation keeps continuous tangents between stations.
  const a=widths[max(0,i-1)],b=widths[i],c=widths[i+1],d=widths[min(5,i+2)]
  const w=b+.5*u*(c-a+u*(2*a-5*b+4*c-d+u*(3*(b-c)+d-a)))
  const width=w*(1-clamp((t-cap)/(1-cap))**2)**round
  return {centre:t*sweep+4*t*(1-t)*bow,width}
}

// Synthesize a seamless, mono fan loop on demand. A whole number of samples
// per revolution keeps the pressure pulses at the blade-pass frequency.
export const runningDegreesPerSecond=({rpm})=>rpm*6
const loopDegreesPerSecond=1460
const turn=5760,turns=16,tau=2*Math.PI
export const fanSampleRate=turn*loopDegreesPerSecond/360
export const motorRate=model=>runningDegreesPerSecond(model)/loopDegreesPerSecond

// Sample the same outline used by the rotor renderer. Outer sections displace
// more air and arrive at different times on a swept or bowed blade.
const wakes=new WeakMap()
function bladeWake(profile){
  if(wakes.has(profile))return wakes.get(profile)
  const pulse=new Float32Array(turn)
  let weight=0,area=0
  for(let i=0;i<24;i++){
    const r=.2+(i+.5)*.78/24
    const {centre,width}=section(profile,r)
    weight+=r*r
    area+=r*r*width
    for(let j=0;j<turn;j++){
      const phase=j/turn-centre/2
      const distance=Math.abs(phase-Math.round(phase))
      pulse[j]+=r*r*clamp(.5+(width/2-distance)*9)
    }
  }
  for(let j=0;j<turn;j++)pulse[j]/=weight
  const wake={pulse,coverage:area/weight}
  wakes.set(profile,wake)
  return wake
}

// Game tuning, in fractions of the fan diameter and distance downwind.
export function airflowFor({profile,blades}){
  const [,,sweep,bow]=profile
  const {pulse,coverage}=bladeWake(profile)
  const tip=section(profile,.89).width
  const bend=.16*sweep-.18*bow
  return {
    // Broad paddles move a wide column. Thin tips concentrate it near the axis.
    core:.10+.16*coverage,
    spread:.05+.38*coverage+.18*tip+.014*(blades-2),
    bend:Math.max(-.2,Math.min(.2,bend)),
    thrust:.81+.055*(blades-2)+.55*(.70-tip)+.23*(coverage-.4),
    travel:.72+.85*(.70-tip)+.035*(blades-2),
    attack:6+28*(.78-coverage),
    release:5+16*(.78-coverage),
    // Integrate over the blade travel since the last frame. Sampling just
    // the end angle can make a fast nine-blade rotor appear to beat slowly.
    pressure(angle,swept){
      const cycles=swept*blades/360
      const samples=Math.max(1,Math.ceil(cycles*12))
      let total=0
      for(let i=0;i<samples;i++){
        const phase=angle*blades/360-cycles*(i+.5)/samples
        // Wrap the integer index, including negative phases just before zero.
        const index=Math.floor(phase*turn)%turn
        total+=pulse[index<0?index+turn:index]
      }
      return 1+(total/samples-coverage)*1.6/blades
    }
  }
}

// Constant-peak band-pass filter. Warm it with the tail before writing the
// first sample, so the air noise continues smoothly across the loop boundary.
function airBand(noise,hz,q){
  const omega=tau*hz/fanSampleRate,alpha=Math.sin(omega)/(2*q)
  const b=alpha/(1+alpha),a1=2*Math.cos(omega)/(1+alpha),a2=(1-alpha)/(1+alpha)
  const n=noise.length,out=new Float32Array(n)
  let y1=0,y2=0
  for(let i=-turn;i<n;i++){
    const y=b*(noise[(i+n)%n]-noise[(i+n-2)%n])+a1*y1-a2*y2
    if(i>=0)out[i]=y/Math.sqrt(b)
    y2=y1;y1=y
  }
  return out
}

export function fanLoop({profile,blades}){
  const [,,sweep,bow,cap,round]=profile
  const {pulse,coverage}=bladeWake(profile)
  const curvature=Math.abs(sweep)+Math.abs(bow)*2
  const edge=clamp((cap-.5)*1.6+.5-round)
  const narrow=clamp(1.15-coverage*1.55)
  const length=turn*turns
  // The random source is identical for every model. Only the geometry changes.
  const noise=new Float32Array(length)
  let seed=501
  for(let i=0;i<length;i++){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0
    noise[i]=seed/2147483648-1
  }
  const rush=airBand(noise,170+450*narrow+34*blades+160*curvature,.7+edge)
  const hiss=airBand(noise,820+1450*edge+570*curvature+60*blades,1.1+2*edge)
  // A narrow resonance makes sharp tips and swept paddles distinguishable
  // on small speakers, where the motor fundamental is hard to hear.
  const tip=section(profile,.89).width
  const whir=airBand(noise,200+350*edge+150*sweep+200*(.76-tip),6+4*edge)
  const motorCycles=Math.round(turns*(12+blades*.52+5*narrow-2*curvature))
  const out=new Float32Array(length)
  let power=0
  for(let i=0;i<length;i++){
    const phase=tau*i/turn,pass=phase*blades
    const wake=pulse[(i*blades)%turn]
    const motor=tau*motorCycles*i/length+.13*Math.sin(phase)
    const hum=Math.sin(motor)+.35*Math.sin(2*motor)+(.08+.17*edge)*Math.sin(3*motor)
    const flutter=.94+.06*Math.sin(phase)+.04*Math.sin(phase*3/turns)
    const wind=rush[i]*(.50+.78*wake)+whir[i]*(.24+.48*wake)
      +hiss[i]*(.035+.34*edge+.24*curvature)*(.5+wake)
    const thrum=Math.sin(pass*3)+.45*Math.sin(pass*6+2*bow)
    out[i]=flutter*(wind+.35*hum+(.1+.25*coverage)*thrum)
    power+=out[i]*out[i]
  }
  const gain=.04/Math.sqrt(power/length)
  for(let i=0;i<length;i++)out[i]*=gain
  return out
}

// Prepare the next playable rotor before a gesture unlocks the audio context.
// The repair and ready events carry separate copies of the same model.
export function fanPlayer(BufferType=globalThis.AudioBuffer){
  let current,buffer,voice,rate
  function prepare(model){
    if(!BufferType||current===model.src&&rate===motorRate(model))return
    stop()
    rate=motorRate(model)
    const samples=fanLoop(model)
    buffer=new BufferType({numberOfChannels:1,length:samples.length,sampleRate:fanSampleRate})
    buffer.copyToChannel(samples,0)
    current=model.src
  }
  function stop(){
    if(!voice)return
    const t=voice.ctx.currentTime
    voice.gain.gain.setTargetAtTime(0,t,.035)
    voice.source.playbackRate.setTargetAtTime(.57*rate,t,.11)
    voice.source.stop(t+.24)
    voice=null
  }
  function play(ctx){
    if(!buffer||voice)return
    const source=ctx.createBufferSource(),gain=ctx.createGain()
    source.buffer=buffer
    source.loop=true
    source.connect(gain).connect(ctx.destination)
    const t=ctx.currentTime
    source.playbackRate.setValueAtTime(.63*rate,t)
    source.playbackRate.setTargetAtTime(rate,t,.08)
    gain.gain.setValueAtTime(0,t)
    gain.gain.setTargetAtTime(1,t,.004)
    source.onended=()=>{source.disconnect();gain.disconnect()}
    source.start(t)
    voice={ctx,source,gain}
  }
  return {prepare,play,stop}
}

// A piston knock under a short burst of steam. Keep the exhaust below the fan motor.
function steamChug(ctx){
  const buffer=ctx.createBuffer(1,Math.round(.27*fanSampleRate),fanSampleRate)
  const samples=buffer.getChannelData(0)
  for(let i=0;i<samples.length;i++)samples[i]=Math.random()*2-1
  const exhaust=airBand(samples,235,1.2),hiss=airBand(samples,850,.9)
  for(let i=0;i<samples.length;i++){
    const t=i/fanSampleRate
    const knock=Math.sin(tau*(85*t+1.6*(1-Math.exp(-45*t))))
    const attack=1-Math.exp(-t*50)
    samples[i]=attack*clamp((.27-t)*50)*(
      .017*knock*Math.exp(-32*t)+.023*exhaust[i]*Math.exp(-14*t)+.009*hiss[i]*Math.exp(-10*t))
  }
  return buffer
}

export const whistleMs=420
// Steam pressure builds quickly, then the pipes dip in pitch as the valve closes.
function steamWhistle(ctx){
  const duration=whistleMs/1000
  const buffer=ctx.createBuffer(1,Math.round(duration*fanSampleRate),fanSampleRate)
  const samples=buffer.getChannelData(0)
  for(let i=0;i<samples.length;i++)samples[i]=Math.random()*2-1
  const breath=airBand(samples,1150,1)
  let phase=0
  for(let i=0;i<samples.length;i++){
    const t=i/fanSampleRate
    const pressure=clamp(t/.065)*clamp((.36-t)/.14)
    phase+=tau*(450+48*pressure+2*Math.sin(tau*6*t))/fanSampleRate
    const pipes=Math.sin(phase)+.28*Math.sin(1.256*phase)+.1*Math.sin(2.01*phase)
    samples[i]=.011*pressure**2*pipes+.004*breath[i]*clamp(t/.024)*clamp((duration-t)/.19)
  }
  return buffer
}

export function wagonPlayer(){
  let chug,whistle,voice,lastTicket,lastPuff,delivered
  function stop(){
    if(!voice)return
    const {ctx,gain,source}=voice
    gain.gain.setTargetAtTime(0,ctx.currentTime,.005)
    source.stop(ctx.currentTime+.025)
    voice=null
  }
  function start(ctx,clip,rate=1,level=1){
    const source=ctx.createBufferSource(),gain=ctx.createGain()
    source.buffer=clip
    source.playbackRate.value=rate
    gain.gain.value=level
    source.connect(gain).connect(ctx.destination)
    source.onended=()=>{
      if(voice?.source===source)voice=null
      source.disconnect()
      gain.disconnect()
    }
    source.start()
    voice={ctx,source,gain}
  }
  function play(ctx,ticket,puff){
    if(ticket===delivered||ticket===lastTicket&&puff<=lastPuff)return
    lastTicket=ticket
    lastPuff=puff
    if(ctx?.state!=='running')return
    stop()
    chug??=steamChug(ctx)
    start(ctx,chug,puff%2?.94:1.04,puff%2?.8:1)
  }
  function arrive(ctx,ticket){
    if(ticket===delivered)return false
    delivered=ticket
    stop()
    if(ctx?.state==='running'){
      whistle??=steamWhistle(ctx)
      start(ctx,whistle)
    }
    // Signal the visual cue once per delivery, even with sound off.
    return true
  }
  function stopChug(){
    if(voice&&voice.source.buffer===chug)stop()
  }
  return {play,arrive,stopChug,stop}
}

// The same visit can be delivered again when a tab resumes mid-dialogue.
export function guestPlayer(){
  let last,pending,source
  function stop(){
    pending=undefined
    source?.stop()
    source=undefined
  }
  async function play(ctx,{ticket,arrivalMp3}){
    if(!arrivalMp3||ticket===last)return
    stop()
    last=ticket
    if(ctx?.state!=='running')return
    pending=ticket
    let buffer
    try{
      const bytes=Uint8Array.from(atob(arrivalMp3),c=>c.charCodeAt(0))
      buffer=await ctx.decodeAudioData(bytes.buffer)
    }catch{return} // A missing codec must not interrupt the visit.
    if(pending!==ticket||ctx.state!=='running')return
    source=ctx.createBufferSource()
    source.buffer=buffer
    source.connect(ctx.destination)
    source.onended=()=>{
      if(pending===ticket)source=undefined
    }
    source.start()
  }
  return {play,stop}
}

// A short rising bubble with a soft tail, sharing the motor's mute control.
export function facePop(ctx){
  const tone=ctx.createOscillator(),gain=ctx.createGain(),t=ctx.currentTime
  tone.frequency.setValueAtTime(190,t)
  tone.frequency.exponentialRampToValueAtTime(820,t+.063)
  gain.gain.setValueAtTime(0,t)
  gain.gain.linearRampToValueAtTime(.17,t+.008)
  gain.gain.exponentialRampToValueAtTime(.0001,t+.14)
  tone.connect(gain).connect(ctx.destination)
  tone.onended=()=>{tone.disconnect();gain.disconnect()}
  tone.start(t)
  tone.stop(t+.15)
}
