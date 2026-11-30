import { useEffect, useRef, useState } from 'react'
import type { Socket } from 'socket.io-client'
import { Phone, PhoneOff, Video, Mic, MicOff, Camera, CameraOff, Users } from 'lucide-react'

type CallPerson = { id:string; displayName:string|null; username:string; avatarUrl?:string|null }
type CallConversation = { id:string; members:{user:CallPerson}[] }
type Signal = { type:'invite'|'accept'|'reject'|'hangup'|'leave'|'offer'|'answer'|'ice'; mode?:'voice'|'video'; description?:RTCSessionDescriptionInit; candidate?:RTCIceCandidateInit }
type Props = { socket:Socket|null; conversation:CallConversation; userId:string; onNotice:(message:string)=>void }
type RemoteTile = { userId:string; stream:MediaStream }

export default function DirectCallControls({socket,conversation,userId,onNotice}:Props){
 const [incoming,setIncoming]=useState<{fromUserId:string;mode:'voice'|'video'}|null>(null)
 const [active,setActive]=useState(false)
 const [calling,setCalling]=useState(false)
 const [mode,setMode]=useState<'voice'|'video'|null>(null)
 const [muted,setMuted]=useState(false)
 const [cameraOff,setCameraOff]=useState(false)
 const [remoteTiles,setRemoteTiles]=useState<RemoteTile[]>([])
 const localVideo=useRef<HTMLVideoElement|null>(null)
 const streamRef=useRef<MediaStream|null>(null)
 const peersRef=useRef<Map<string,RTCPeerConnection>>(new Map())
 const streamsRef=useRef<Map<string,MediaStream>>(new Map())
 const iceQueueRef=useRef<Map<string,RTCIceCandidateInit[]>>(new Map())
 const conversationId=conversation.id
 const people=new Map(conversation.members.map(member=>[member.user.id,member.user]))
 const remoteUser=conversation.members.find(m=>m.user.id!==userId)?.user
 const displayName=(id:string)=>{const person=people.get(id);return person?.displayName||person?.username||'Guilded member'}
 const publishStream=(userId:string,stream:MediaStream)=>{streamsRef.current.set(userId,stream);setRemoteTiles(Array.from(streamsRef.current.entries()).map(([id,value])=>({userId:id,stream:value})))}
 const removePeer=(remoteId:string)=>{peersRef.current.get(remoteId)?.close();peersRef.current.delete(remoteId);streamsRef.current.delete(remoteId);iceQueueRef.current.delete(remoteId);setRemoteTiles(Array.from(streamsRef.current.entries()).map(([id,stream])=>({userId:id,stream})))}
 const stopCall=()=>{setCalling(false);peersRef.current.forEach(peer=>peer.close());peersRef.current.clear();streamsRef.current.clear();iceQueueRef.current.clear();streamRef.current?.getTracks().forEach(track=>track.stop());streamRef.current=null;setRemoteTiles([]);setActive(false);setMode(null);setMuted(false);setCameraOff(false);if(localVideo.current)localVideo.current.srcObject=null}
 const emitSignal=(signal:Signal,toUserId?:string)=>{if(socket)socket.emit('call:signal',{conversationId,signal,...(toUserId?{toUserId}:{})})}
 async function ensurePeer(remoteId:string,makeOffer:boolean){
  if(!socket||!streamRef.current||remoteId===userId)return
  const existing=peersRef.current.get(remoteId)
  if(existing){if(makeOffer&&existing.signalingState==='stable'&&!existing.localDescription){const offer=await existing.createOffer();await existing.setLocalDescription(offer);emitSignal({type:'offer',description:existing.localDescription!},remoteId)}return}
  const peer=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'}]})
  peersRef.current.set(remoteId,peer)
  streamRef.current.getTracks().forEach(track=>peer.addTrack(track,streamRef.current!))
  peer.ontrack=event=>{const stream=event.streams[0];if(stream)publishStream(remoteId,stream)}
  peer.onicecandidate=event=>{if(event.candidate)emitSignal({type:'ice',candidate:event.candidate.toJSON()},remoteId)}
  peer.onconnectionstatechange=()=>{if(peer.connectionState==='failed'||peer.connectionState==='closed')removePeer(remoteId)}
  const queued=iceQueueRef.current.get(remoteId)||[]
  if(peer.remoteDescription){for(const candidate of queued){try{await peer.addIceCandidate(candidate)}catch{}}iceQueueRef.current.delete(remoteId)}
  if(makeOffer){const offer=await peer.createOffer();await peer.setLocalDescription(offer);emitSignal({type:'offer',description:peer.localDescription!},remoteId)}
 }
 useEffect(()=>{
  if(!socket)return
  const signalHandler=async(payload:{conversationId:string;fromUserId:string;toUserId?:string|null;signal:Signal})=>{
   if(payload.conversationId!==conversationId||payload.fromUserId===userId||(payload.toUserId&&payload.toUserId!==userId))return
   const signal=payload.signal
   if(signal.type==='invite'){if(!active)setIncoming({fromUserId:payload.fromUserId,mode:signal.mode||'voice'});return}
   if(signal.type==='reject'){if(incoming?.fromUserId===payload.fromUserId)setIncoming(null);return}
   if(signal.type==='accept'||signal.type==='hangup'||signal.type==='leave')return
   try{
    if(signal.type==='offer'&&signal.description){
     await ensurePeer(payload.fromUserId,false)
     const peer=peersRef.current.get(payload.fromUserId);if(!peer)return
     await peer.setRemoteDescription(signal.description)
     const queued=iceQueueRef.current.get(payload.fromUserId)||[]
     for(const candidate of queued){try{await peer.addIceCandidate(candidate)}catch{}}
     iceQueueRef.current.delete(payload.fromUserId)
     const answer=await peer.createAnswer();await peer.setLocalDescription(answer)
     emitSignal({type:'answer',description:peer.localDescription!},payload.fromUserId)
    }else if(signal.type==='answer'&&signal.description){
     const peer=peersRef.current.get(payload.fromUserId);if(peer)await peer.setRemoteDescription(signal.description)
     const queued=iceQueueRef.current.get(payload.fromUserId)||[]
     if(peer)for(const candidate of queued){try{await peer.addIceCandidate(candidate)}catch{}}
     iceQueueRef.current.delete(payload.fromUserId)
    }else if(signal.type==='ice'&&signal.candidate){
     const peer=peersRef.current.get(payload.fromUserId)
     if(peer?.remoteDescription)await peer.addIceCandidate(signal.candidate)
     else{const queue=iceQueueRef.current.get(payload.fromUserId)||[];queue.push(signal.candidate);iceQueueRef.current.set(payload.fromUserId,queue)}
    }
   }catch{onNotice('A group call connection failed. Please try again.');removePeer(payload.fromUserId)}
  }
  const participantsHandler=(payload:{conversationId:string;userIds:string[]})=>{
   if(payload.conversationId!==conversationId)return
   payload.userIds.filter(id=>id!==userId).forEach(id=>{if(userId.localeCompare(id)<0)void ensurePeer(id,true);else void ensurePeer(id,false)})
  }
  const joinedHandler=(payload:{conversationId:string;userId:string})=>{
   if(payload.conversationId!==conversationId||payload.userId===userId||!active||!streamRef.current)return
   if(userId.localeCompare(payload.userId)<0)void ensurePeer(payload.userId,true)
   else void ensurePeer(payload.userId,false)
   setCalling(false)
  }
  const leftHandler=(payload:{conversationId:string;userId:string})=>{
   if(payload.conversationId!==conversationId||payload.userId===userId)return
   removePeer(payload.userId)
  }
  const endedHandler=(payload:{conversationId:string})=>{if(payload.conversationId===conversationId){setIncoming(null);if(active&&!peersRef.current.size)stopCall()}}
  socket.on('call:signal',signalHandler)
  socket.on('call:ended',endedHandler)
  socket.on('call:participants',participantsHandler)
  socket.on('call:participant-joined',joinedHandler)
  socket.on('call:participant-left',leftHandler)
  return()=>{socket.off('call:signal',signalHandler);socket.off('call:ended',endedHandler);socket.off('call:participants',participantsHandler);socket.off('call:participant-joined',joinedHandler);socket.off('call:participant-left',leftHandler)}
 },[socket,conversationId,userId,active,incoming,mode])
 useEffect(()=>()=>stopCall(),[])
 useEffect(()=>{if(active&&localVideo.current&&streamRef.current)localVideo.current.srcObject=streamRef.current},[active,mode])
 useEffect(()=>{
  if(!calling)return
  let context:AudioContext|null=null
  let loop:number|undefined
  let stopped=false
  const playGuildedChime=()=>{
   if(stopped)return
   try{
    if(!context)context=new AudioContext()
    if(context.state==='suspended')void context.resume()
    const base=context.currentTime+0.06
    const notes=[659.25,783.99,987.77,1318.51,987.77,1174.66]
    const offsets=[0,0.19,0.38,0.64,0.91,1.12]
    notes.forEach((frequency,index)=>{
     const at=base+offsets[index],length=index===3?0.72:0.46
     const voice=context!.createOscillator(),shimmer=context!.createOscillator(),envelope=context!.createGain(),shimmerGain=context!.createGain()
     voice.type='sine';voice.frequency.setValueAtTime(frequency,at)
     shimmer.type='triangle';shimmer.frequency.setValueAtTime(frequency*2.005,at);shimmer.detune.setValueAtTime(index%2===0?3:-3,at)
     envelope.gain.setValueAtTime(0.0001,at);envelope.gain.exponentialRampToValueAtTime(index===3?0.075:0.052,at+0.025);envelope.gain.exponentialRampToValueAtTime(0.0001,at+length)
     shimmerGain.gain.setValueAtTime(0.0001,at);shimmerGain.gain.exponentialRampToValueAtTime(0.012,at+0.035);shimmerGain.gain.exponentialRampToValueAtTime(0.0001,at+length*0.82)
     voice.connect(envelope);envelope.connect(context!.destination);shimmer.connect(shimmerGain);shimmerGain.connect(context!.destination)
     voice.start(at);voice.stop(at+length);shimmer.start(at);shimmer.stop(at+length)
    })
   }catch{/* Browser audio may be unavailable. */}
  }
  playGuildedChime();loop=window.setInterval(playGuildedChime,3400)
  return()=>{stopped=true;if(loop!==undefined)window.clearInterval(loop);if(context)void context.close().catch(()=>{})}
 },[calling])
 async function prepareLocal(callMode:'voice'|'video'){
  try{const stream=await navigator.mediaDevices.getUserMedia({audio:true,video:callMode==='video'});streamRef.current=stream;if(localVideo.current)localVideo.current.srcObject=stream;setMode(callMode);setActive(true);return true}
  catch{onNotice('Allow microphone'+(callMode==='video'?' and camera':'')+' access to join the call.');return false}
 }
 async function start(callMode:'voice'|'video'){
  if(!socket||active)return
  setMode(callMode);setCalling(true)
  const ok=await prepareLocal(callMode);if(!ok){stopCall();return}
  setCalling(true);emitSignal({type:'invite',mode:callMode});onNotice('Calling the group…')
 }
 async function accept(){
  const call=incoming;if(!call||!socket)return
  const ok=await prepareLocal(call.mode);if(!ok)return
  setIncoming(null);emitSignal({type:'accept',mode:call.mode});setCalling(false);onNotice('Joined the group call.')
 }
 function decline(){if(incoming)emitSignal({type:'reject'},incoming.fromUserId);setIncoming(null)}
 function hangup(){emitSignal({type:'leave'});stopCall()}
 function toggleMute(){const next=!muted;streamRef.current?.getAudioTracks().forEach(track=>track.enabled=!next);setMuted(next)}
 function toggleCamera(){const next=!cameraOff;streamRef.current?.getVideoTracks().forEach(track=>track.enabled=!next);setCameraOff(next)}
 const callerName=incoming?displayName(incoming.fromUserId):'A group member'
 if(conversation.members.length<2)return <span className="dm-call-unavailable">Calls unavailable</span>
 return <>
  <div className="dm-call-buttons"><button type="button" title="Start voice call" aria-label="Start voice call" onClick={()=>void start('voice')} disabled={active||!socket}><Phone size={16}/></button><button type="button" title="Start video call" aria-label="Start video call" onClick={()=>void start('video')} disabled={active||!socket}><Video size={16}/></button></div>
  {incoming&&<div className="dm-call-incoming" role="dialog" aria-label="Incoming group call" style={{position:'fixed',right:24,top:24,zIndex:10000,background:'#202329',border:'1px solid #555',borderRadius:14,padding:18,display:'flex',gap:12,alignItems:'center',boxShadow:'0 12px 40px #0008'}}><strong>{conversation.members.length>2?'Group ':''}incoming {incoming.mode} call</strong><span>{callerName} is calling</span><button type="button" onClick={()=>void accept()}><Phone size={15}/> Join</button><button type="button" onClick={decline}><PhoneOff size={15}/> Decline</button></div>}
  {active&&<div className="dm-call-overlay" role="dialog" aria-label="Group call controls" style={{position:'fixed',inset:0,zIndex:9999,background:'#111820f2',display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',gap:18,padding:20}}>
   <header style={{display:'flex',alignItems:'center',gap:10,color:'#fff'}}><Users size={20}/><strong>{conversation.members.length>2?'Group call':'Direct call'}</strong><span style={{opacity:.65,fontSize:13}}>· {remoteTiles.length+1} connected</span></header>
   <div style={{width:'min(1200px,96vw)',height:'min(680px,74vh)',display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(260px,100%),1fr))',gap:12,overflow:'auto'}}>
    <div style={{position:'relative',minHeight:180,background:'#202630',border:'1px solid #343b47',borderRadius:16,overflow:'hidden',display:'flex',alignItems:'center',justifyContent:'center',color:'#fff'}}><video ref={localVideo} autoPlay muted playsInline style={{width:'100%',height:'100%',objectFit:'cover'}}/>{mode==='voice'&&<div style={{position:'absolute',inset:0,display:'flex',alignItems:'center',justifyContent:'center',fontSize:36,fontWeight:700,background:'#202630'}}>{(people.get(userId)?.displayName||people.get(userId)?.username||'Y').charAt(0).toUpperCase()}</div>}<span style={{position:'absolute',left:12,bottom:10,background:'#101319cc',borderRadius:8,padding:'5px 9px',fontSize:12}}>You {muted?'· Muted':''}</span></div>
    {remoteTiles.map(tile=><div key={tile.userId} style={{position:'relative',minHeight:180,background:'#202630',border:'1px solid #343b47',borderRadius:16,overflow:'hidden',display:'flex',alignItems:'center',justifyContent:'center',color:'#fff'}}><video autoPlay playsInline ref={element=>{if(element&&element.srcObject!==tile.stream)element.srcObject=tile.stream}} style={{width:'100%',height:'100%',objectFit:'cover'}}/>{mode==='voice'&&<div style={{position:'absolute',inset:0,display:'flex',alignItems:'center',justifyContent:'center',fontSize:36,fontWeight:700,background:'#202630'}}>{displayName(tile.userId).charAt(0).toUpperCase()}</div>}<span style={{position:'absolute',left:12,bottom:10,background:'#101319cc',borderRadius:8,padding:'5px 9px',fontSize:12}}>{displayName(tile.userId)}</span></div>)}
   </div>
   <div className="dm-call-toolbar" style={{display:'flex',gap:12,alignItems:'center'}}><button type="button" onClick={toggleMute} title={muted?'Unmute':'Mute'}>{muted?<MicOff size={18}/>:<Mic size={18}/>}</button>{mode==='video'&&<button type="button" onClick={toggleCamera} title={cameraOff?'Turn camera on':'Turn camera off'}>{cameraOff?<CameraOff size={18}/>:<Camera size={18}/>}</button>}<button type="button" className="dm-call-hangup" onClick={hangup} title="Leave call"><PhoneOff size={18}/></button></div>
  </div>}
 </>
}
