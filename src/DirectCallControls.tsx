import { useEffect, useRef, useState } from 'react'
import type { Socket } from 'socket.io-client'
import { Phone, PhoneOff, Video, Mic, MicOff, Camera, CameraOff } from 'lucide-react'

type CallPerson = { id:string; displayName:string|null; username:string }
type CallConversation = { id:string; members:{user:CallPerson}[] }
type Signal = { type:'invite'|'accept'|'reject'|'hangup'|'offer'|'answer'|'ice'; mode?:'voice'|'video'; description?:RTCSessionDescriptionInit; candidate?:RTCIceCandidateInit }
type Props = { socket:Socket|null; conversation:CallConversation; userId:string; onNotice:(message:string)=>void }

export default function DirectCallControls({socket,conversation,userId,onNotice}:Props){
 const [incoming,setIncoming]=useState<{fromUserId:string;mode:'voice'|'video'}|null>(null)
 const [active,setActive]=useState(false)
 const [calling,setCalling]=useState(false)
 const [mode,setMode]=useState<'voice'|'video'|null>(null)
 const [muted,setMuted]=useState(false)
 const [cameraOff,setCameraOff]=useState(false)
 const localVideo=useRef<HTMLVideoElement|null>(null)
 const remoteVideo=useRef<HTMLVideoElement|null>(null)
 const streamRef=useRef<MediaStream|null>(null)
 const peerRef=useRef<RTCPeerConnection|null>(null)
 const conversationId=conversation.id
 const remoteUser=conversation.members.find(m=>m.user.id!==userId)?.user
 const stopCall=()=>{setCalling(false);peerRef.current?.close();peerRef.current=null;streamRef.current?.getTracks().forEach(track=>track.stop());streamRef.current=null;setActive(false);setMode(null);setMuted(false);setCameraOff(false);if(localVideo.current)localVideo.current.srcObject=null;if(remoteVideo.current)remoteVideo.current.srcObject=null}
 useEffect(()=>{
  if(!socket)return
  const signalHandler=async(payload:{conversationId:string;fromUserId:string;signal:Signal})=>{
   if(payload.conversationId!==conversationId||payload.fromUserId===userId)return
   const signal=payload.signal
   if(signal.type==='invite'){setIncoming({fromUserId:payload.fromUserId,mode:signal.mode||'voice'});return}
   if(signal.type==='reject'||signal.type==='hangup'){setCalling(false);setIncoming(null);stopCall();if(signal.type==='reject')onNotice('The call was declined.');return}
   if(signal.type==='accept'){setCalling(false);setActive(true);setMode(signal.mode||mode||'voice');void prepareCall(signal.mode||mode||'voice',true);return}
   const peer=peerRef.current
   if(!peer)return
   try{
    if(signal.type==='offer'&&signal.description){await peer.setRemoteDescription(signal.description);const answer=await peer.createAnswer();await peer.setLocalDescription(answer);socket.emit('call:signal',{conversationId,signal:{type:'answer',description:peer.localDescription}})}
    else if(signal.type==='answer'&&signal.description)await peer.setRemoteDescription(signal.description)
    else if(signal.type==='ice'&&signal.candidate)await peer.addIceCandidate(signal.candidate)
   }catch{onNotice('Call connection failed. Please try again.');stopCall()}
  }
  socket.on('call:signal',signalHandler)
  return()=>{socket.off('call:signal',signalHandler)}
 },[socket,conversationId,userId,mode])
 useEffect(()=>()=>stopCall(),[])
 useEffect(()=>{
  if(!calling)return
  let context:AudioContext|null=null
  let loop:number|undefined
  let stopped=false
  // Original Guilded ringback signature: a bright, rising six-note chime.
  const playGuildedChime=()=>{
   if(stopped)return
   try{
    if(!context)context=new AudioContext()
    if(context.state==='suspended')void context.resume()
    const base=context.currentTime+0.06
    const notes=[659.25,783.99,987.77,1318.51,987.77,1174.66]
    const offsets=[0,0.19,0.38,0.64,0.91,1.12]
    notes.forEach((frequency,index)=>{
     const at=base+offsets[index]
     const length=index===3?0.72:0.46
     const voice=context!.createOscillator()
     const shimmer=context!.createOscillator()
     const envelope=context!.createGain()
     const shimmerGain=context!.createGain()
     voice.type='sine'
     voice.frequency.setValueAtTime(frequency,at)
     shimmer.type='triangle'
     shimmer.frequency.setValueAtTime(frequency*2.005,at)
     shimmer.detune.setValueAtTime(index%2===0?3:-3,at)
     envelope.gain.setValueAtTime(0.0001,at)
     envelope.gain.exponentialRampToValueAtTime(index===3?0.075:0.052,at+0.025)
     envelope.gain.exponentialRampToValueAtTime(0.0001,at+length)
     shimmerGain.gain.setValueAtTime(0.0001,at)
     shimmerGain.gain.exponentialRampToValueAtTime(0.012,at+0.035)
     shimmerGain.gain.exponentialRampToValueAtTime(0.0001,at+length*0.82)
     voice.connect(envelope);envelope.connect(context!.destination)
     shimmer.connect(shimmerGain);shimmerGain.connect(context!.destination)
     voice.start(at);voice.stop(at+length)
     shimmer.start(at);shimmer.stop(at+length)
    })
   }catch{/* Calling remains available if browser audio is blocked. */}
  }
  playGuildedChime()
  loop=window.setInterval(playGuildedChime,3400)
  return()=>{stopped=true;if(loop!==undefined)window.clearInterval(loop);if(context){void context.close().catch(()=>{})}}
 },[calling])
 async function prepareCall(callMode:'voice'|'video',makeOffer:boolean){
  if(!socket||!remoteUser)return
  try{
   const stream=await navigator.mediaDevices.getUserMedia({audio:true,video:callMode==='video'})
   streamRef.current=stream
   if(localVideo.current)localVideo.current.srcObject=stream
   const peer=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'}]})
   peerRef.current=peer
   stream.getTracks().forEach(track=>peer.addTrack(track,stream))
   peer.ontrack=event=>{if(remoteVideo.current)remoteVideo.current.srcObject=event.streams[0]}
   peer.onicecandidate=event=>{if(event.candidate)socket.emit('call:signal',{conversationId,signal:{type:'ice',candidate:event.candidate.toJSON()}})}
   setMode(callMode);setActive(true)
   if(makeOffer){const offer=await peer.createOffer();await peer.setLocalDescription(offer);socket.emit('call:signal',{conversationId,signal:{type:'offer',description:peer.localDescription}})}
  }catch{stopCall();onNotice('Allow microphone'+(callMode==='video'?' and camera':'')+' access to start a call.')}
 }
 function start(mode:'voice'|'video'){if(!socket||!remoteUser)return;setMode(mode);setActive(true);setCalling(true);setIncoming(null);socket.emit('call:signal',{conversationId,signal:{type:'invite',mode}});onNotice('Calling '+(remoteUser.displayName||remoteUser.username)+'…')}
 async function accept(){const call=incoming;if(!call||!socket)return;setCalling(false);setIncoming(null);socket.emit('call:signal',{conversationId,signal:{type:'accept',mode:call.mode}});await prepareCall(call.mode,false)}
 function hangup(){if(socket)socket.emit('call:signal',{conversationId,signal:{type:'hangup'}});stopCall()}
 function toggleMute(){const next=!muted;streamRef.current?.getAudioTracks().forEach(track=>track.enabled=!next);setMuted(next)}
 function toggleCamera(){const next=!cameraOff;streamRef.current?.getVideoTracks().forEach(track=>track.enabled=!next);setCameraOff(next)}
 if(conversation.members.length!==2)return <span className="dm-call-unavailable" title="Group calls are not available yet">1:1 calls</span>
 return <>
  <div className="dm-call-buttons"><button type="button" title="Voice call" aria-label="Start voice call" onClick={()=>start('voice')} disabled={active||!socket}><Phone size={16}/></button><button type="button" title="Video call" aria-label="Start video call" onClick={()=>start('video')} disabled={active||!socket}><Video size={16}/></button></div>
  {incoming&&<div className="dm-call-incoming" role="dialog" aria-label="Incoming call" style={{position:"fixed",right:24,top:24,zIndex:10000,background:"#202329",border:"1px solid #555",borderRadius:14,padding:18,display:"flex",gap:12,alignItems:"center",boxShadow:"0 12px 40px #0008"}}><strong>Incoming {incoming.mode} call</strong><span>{remoteUser?.displayName||remoteUser?.username||'Contact'} is calling</span><button type="button" onClick={()=>void accept()}><Phone size={15}/> Accept</button><button type="button" onClick={()=>{socket?.emit('call:signal',{conversationId,signal:{type:'reject'}});setIncoming(null)}}><PhoneOff size={15}/> Decline</button></div>}
  {active&&<div className="dm-call-overlay" role="dialog" aria-label="Call controls" style={{position:"fixed",inset:0,zIndex:9999,background:"#111820f2",display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",gap:18,padding:20}}><div className="dm-call-video" style={{position:"relative",width:"min(900px,95vw)",height:"min(600px,70vh)",background:"#080a0e",borderRadius:18,overflow:"hidden"}}><video ref={remoteVideo} autoPlay playsInline style={{width:"100%",height:"100%",objectFit:"contain"}}/><video ref={localVideo} autoPlay muted playsInline className="dm-call-local-video" style={{position:"absolute",right:16,bottom:16,width:180,maxWidth:"30%",borderRadius:12,border:"1px solid #ffffff55"}}/>{mode==='voice'&&<div className="dm-call-voice-avatar" style={{position:"absolute",inset:0,display:"flex",flexDirection:"column",gap:12,alignItems:"center",justifyContent:"center",color:"#fff"}}><Phone size={32}/><strong>{remoteUser?.displayName||remoteUser?.username}</strong><span>Voice call</span></div>}</div><div className="dm-call-toolbar" style={{display:"flex",gap:12,alignItems:"center"}}><button type="button" onClick={toggleMute} title={muted?'Unmute':'Mute'}>{muted?<MicOff size={18}/>:<Mic size={18}/>}</button>{mode==='video'&&<button type="button" onClick={toggleCamera} title={cameraOff?'Turn camera on':'Turn camera off'}>{cameraOff?<CameraOff size={18}/>:<Camera size={18}/>}</button>}<button type="button" className="dm-call-hangup" onClick={hangup} title="End call"><PhoneOff size={18}/></button></div></div>}
 </>
}
