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
 const [mode,setMode]=useState<'voice'|'video'|null>(null)
 const [muted,setMuted]=useState(false)
 const [cameraOff,setCameraOff]=useState(false)
 const localVideo=useRef<HTMLVideoElement|null>(null)
 const remoteVideo=useRef<HTMLVideoElement|null>(null)
 const streamRef=useRef<MediaStream|null>(null)
 const peerRef=useRef<RTCPeerConnection|null>(null)
 const remoteUserRef=useRef<string|null>(null)
 const conversationId=conversation.id
 const remoteUser=conversation.members.find(m=>m.user.id!==userId)?.user
 const stopCall=()=>{peerRef.current?.close();peerRef.current=null;streamRef.current?.getTracks().forEach(track=>track.stop());streamRef.current=null;remoteUserRef.current=null;setActive(false);setMode(null);setMuted(false);setCameraOff(false);if(localVideo.current)localVideo.current.srcObject=null;if(remoteVideo.current)remoteVideo.current.srcObject=null}
 useEffect(()=>{
  if(!socket)return
  const signalHandler=async(payload:{conversationId:string;fromUserId:string;signal:Signal})=>{
   if(payload.conversationId!==conversationId||payload.fromUserId===userId)return
   const signal=payload.signal
   if(signal.type==='invite'){remoteUserRef.current=payload.fromUserId;setIncoming({fromUserId:payload.fromUserId,mode:signal.mode||'voice'});return}
   if(signal.type==='reject'||signal.type==='hangup'){setIncoming(null);stopCall();if(signal.type==='reject')onNotice('The call was declined.');return}
   if(signal.type==='accept'){remoteUserRef.current=payload.fromUserId;setActive(true);setMode(signal.mode||mode||'voice');return}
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
   setMode(callMode);setActive(true);remoteUserRef.current=remoteUser.id
   if(makeOffer){const offer=await peer.createOffer();await peer.setLocalDescription(offer);socket.emit('call:signal',{conversationId,signal:{type:'offer',description:peer.localDescription}})}
  }catch{stopCall();onNotice('Allow microphone'+(callMode==='video'?' and camera':'')+' access to start a call.')}
 }
 function start(mode:'voice'|'video'){if(!socket||!remoteUser)return;remoteUserRef.current=remoteUser.id;setMode(mode);setIncoming(null);socket.emit('call:signal',{conversationId,signal:{type:'invite',mode}});onNotice('Calling '+(remoteUser.displayName||remoteUser.username)+'…')}
 async function accept(){const call=incoming;if(!call||!socket)return;setIncoming(null);socket.emit('call:signal',{conversationId,signal:{type:'accept',mode:call.mode}});await prepareCall(call.mode,true)}
 function hangup(){if(socket)socket.emit('call:signal',{conversationId,signal:{type:'hangup'}});stopCall()}
 function toggleMute(){const next=!muted;streamRef.current?.getAudioTracks().forEach(track=>track.enabled=!next);setMuted(next)}
 function toggleCamera(){const next=!cameraOff;streamRef.current?.getVideoTracks().forEach(track=>track.enabled=!next);setCameraOff(next)}
 if(conversation.members.length!==2)return <span className="dm-call-unavailable" title="Group calls are not available yet">1:1 calls</span>
 return <>
  <div className="dm-call-buttons"><button type="button" title="Voice call" aria-label="Start voice call" onClick={()=>start('voice')} disabled={active||!socket}><Phone size={16}/></button><button type="button" title="Video call" aria-label="Start video call" onClick={()=>start('video')} disabled={active||!socket}><Video size={16}/></button></div>
  {incoming&&<div className="dm-call-incoming" role="dialog" aria-label="Incoming call"><strong>Incoming {incoming.mode} call</strong><span>{remoteUser?.displayName||remoteUser?.username||'Contact'} is calling</span><button type="button" onClick={()=>void accept()}><Phone size={15}/> Accept</button><button type="button" onClick={()=>{socket?.emit('call:signal',{conversationId,signal:{type:'reject'}});setIncoming(null)}}><PhoneOff size={15}/> Decline</button></div>}
  {active&&<div className="dm-call-overlay" role="dialog" aria-label="Call controls"><div className="dm-call-video"><video ref={remoteVideo} autoPlay playsInline/><video ref={localVideo} autoPlay muted playsInline className="dm-call-local-video"/>{mode==='voice'&&<div className="dm-call-voice-avatar"><Phone size={32}/><strong>{remoteUser?.displayName||remoteUser?.username}</strong><span>Voice call</span></div>}</div><div className="dm-call-toolbar"><button type="button" onClick={toggleMute} title={muted?'Unmute':'Mute'}>{muted?<MicOff size={18}/>:<Mic size={18}/>}</button>{mode==='video'&&<button type="button" onClick={toggleCamera} title={cameraOff?'Turn camera on':'Turn camera off'}>{cameraOff?<CameraOff size={18}/>:<Camera size={18}/>}</button>}<button type="button" className="dm-call-hangup" onClick={hangup} title="End call"><PhoneOff size={18}/></button></div></div>}
 </>
}
