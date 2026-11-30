import { useEffect, useRef, useState } from 'react'
import type { Socket } from 'socket.io-client'
import { Phone, PhoneOff, Video, Mic, MicOff, Camera, CameraOff, Users, MonitorUp, Music2 } from 'lucide-react'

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
 const [cameraOff,setCameraOff]=useState(true)
 const [screenSharing,setScreenSharing]=useState(false)
 const [soundboardOpen,setSoundboardOpen]=useState(false)
 const [remoteTiles,setRemoteTiles]=useState<RemoteTile[]>([])
 const localVideo=useRef<HTMLVideoElement|null>(null)
 const streamRef=useRef<MediaStream|null>(null)
 const cameraTrackRef=useRef<MediaStreamTrack|null>(null)
 const screenTrackRef=useRef<MediaStreamTrack|null>(null)
 const soundContextRef=useRef<AudioContext|null>(null)
 const soundDestinationRef=useRef<MediaStreamAudioDestinationNode|null>(null)
 const peersRef=useRef<Map<string,RTCPeerConnection>>(new Map())
 const streamsRef=useRef<Map<string,MediaStream>>(new Map())
 const iceQueueRef=useRef<Map<string,RTCIceCandidateInit[]>>(new Map())
 const conversationId=conversation.id
 const people=new Map(conversation.members.map(member=>[member.user.id,member.user]))
 const remoteUser=conversation.members.find(m=>m.user.id!==userId)?.user
 const displayName=(id:string)=>{const person=people.get(id);return person?.displayName||person?.username||'Guilded member'}
 const publishStream=(userId:string,stream:MediaStream)=>{streamsRef.current.set(userId,stream);setRemoteTiles(Array.from(streamsRef.current.entries()).map(([id,value])=>({userId:id,stream:value})))}
 const removePeer=(remoteId:string)=>{peersRef.current.get(remoteId)?.close();peersRef.current.delete(remoteId);streamsRef.current.delete(remoteId);iceQueueRef.current.delete(remoteId);setRemoteTiles(Array.from(streamsRef.current.entries()).map(([id,stream])=>({userId:id,stream})))}
 const stopCall=()=>{setCalling(false);screenTrackRef.current?.stop();screenTrackRef.current=null;cameraTrackRef.current?.stop();cameraTrackRef.current=null;soundContextRef.current?.close().catch(()=>{});soundContextRef.current=null;soundDestinationRef.current=null;setScreenSharing(false);setSoundboardOpen(false);peersRef.current.forEach(peer=>peer.close());peersRef.current.clear();streamsRef.current.clear();iceQueueRef.current.clear();streamRef.current?.getTracks().forEach(track=>track.stop());streamRef.current=null;setRemoteTiles([]);setActive(false);setMode(null);setMuted(false);setCameraOff(true);if(localVideo.current)localVideo.current.srcObject=null}
 const emitSignal=(signal:Signal,toUserId?:string)=>{if(socket)socket.emit('call:signal',{conversationId,signal,...(toUserId?{toUserId}:{})})}
 async function ensurePeer(remoteId:string,makeOffer:boolean){
  if(!socket||!streamRef.current||remoteId===userId)return
  const existing=peersRef.current.get(remoteId)
  if(existing){if(makeOffer&&existing.signalingState==='stable'&&!existing.localDescription){const offer=await existing.createOffer();await existing.setLocalDescription(offer);emitSignal({type:'offer',description:existing.localDescription!},remoteId)}return}
  const peer=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'}]})
  peersRef.current.set(remoteId,peer)
  streamRef.current.getTracks().forEach(track=>peer.addTrack(track,streamRef.current!))
  peer.ontrack=event=>{let stream=streamsRef.current.get(remoteId);if(!stream){stream=new MediaStream();streamsRef.current.set(remoteId,stream)}if(!stream.getTracks().some(track=>track.id===event.track.id))stream.addTrack(event.track);publishStream(remoteId,stream)}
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
 async function renegotiate(peer:RTCPeerConnection,remoteId:string){
  try{if(peer.signalingState!=='stable')return;const offer=await peer.createOffer();await peer.setLocalDescription(offer);emitSignal({type:'offer',description:peer.localDescription!},remoteId)}catch{onNotice('Could not update the call media.')}
 }
 async function toggleCamera(){
  if(cameraTrackRef.current){const old=cameraTrackRef.current;cameraTrackRef.current=null;streamRef.current?.removeTrack(old);old.stop();for(const [id,peer] of peersRef.current){const sender=peer.getSenders().find(item=>item.track?.kind==='video');if(sender)await sender.replaceTrack(null)}setCameraOff(true);return}
  try{
   const camera=await navigator.mediaDevices.getUserMedia({video:{width:{ideal:1280},height:{ideal:720},facingMode:'user'}})
   const track=camera.getVideoTracks()[0];if(!track)return
   cameraTrackRef.current=track;streamRef.current?.addTrack(track)
   if(localVideo.current)localVideo.current.srcObject=streamRef.current
   for(const [id,peer] of peersRef.current){const sender=peer.getSenders().find(item=>item.track?.kind==='video');if(sender)await sender.replaceTrack(track);else{peer.addTrack(track,streamRef.current!);void renegotiate(peer,id)}}
   track.onended=()=>{cameraTrackRef.current=null;setCameraOff(true)}
   setCameraOff(false)
  }catch{onNotice('Allow camera access in your browser to turn your camera on.')}
 }
 async function toggleScreenShare(){
  if(screenTrackRef.current){screenTrackRef.current.stop();return}
  try{
   const display=await navigator.mediaDevices.getDisplayMedia({video:{frameRate:30},audio:false})
   const track=display.getVideoTracks()[0];if(!track)return
   screenTrackRef.current=track;setScreenSharing(true)
   for(const [id,peer] of peersRef.current){const sender=peer.getSenders().find(item=>item.track?.kind==='video');if(sender)await sender.replaceTrack(track);else{peer.addTrack(track,display);void renegotiate(peer,id)}}
   if(localVideo.current)localVideo.current.srcObject=display
   track.onended=async()=>{screenTrackRef.current=null;setScreenSharing(false);const camera=cameraTrackRef.current;for(const [id,peer] of peersRef.current){const sender=peer.getSenders().find(item=>item.track?.kind==='video');if(sender)await sender.replaceTrack(camera)}if(localVideo.current)localVideo.current.srcObject=streamRef.current}
  }catch{onNotice('Screen sharing was cancelled or is not available in this browser.')}
 }
 function playSoundboard(preset:'ping'|'boop'|'victory'){
  try{
   const context=soundContextRef.current||new AudioContext();soundContextRef.current=context
   if(!soundDestinationRef.current)soundDestinationRef.current=context.createMediaStreamDestination()
   const destination=soundDestinationRef.current
   const soundTrack=destination.stream.getAudioTracks()[0]
   if(!soundTrack)return
   for(const [id,peer] of peersRef.current){if(!peer.getSenders().some(sender=>sender.track?.id===soundTrack.id)){peer.addTrack(soundTrack,destination.stream);void renegotiate(peer,id)}}
   const notes=preset==='ping'?[880,1174.66]:preset==='boop'?[440,330]:[523.25,659.25,783.99,1046.5]
   notes.forEach((frequency,index)=>{const at=context.currentTime+index*(preset==='victory'?.16:.12),osc=context.createOscillator(),gain=context.createGain();osc.type=preset==='boop'?'sine':'triangle';osc.frequency.setValueAtTime(frequency,at);gain.gain.setValueAtTime(.0001,at);gain.gain.exponentialRampToValueAtTime(.18,at+.015);gain.gain.exponentialRampToValueAtTime(.0001,at+(preset==='victory'?.22:.16));osc.connect(gain);gain.connect(context.destination);gain.connect(destination);osc.start(at);osc.stop(at+(preset==='victory'?.23:.17))})
  }catch{onNotice('Soundboard audio is unavailable in this browser.')}
 }
 async function prepareLocal(callMode:'voice'|'video'){
  try{const stream=await navigator.mediaDevices.getUserMedia({audio:true,video:false});streamRef.current=stream;if(localVideo.current)localVideo.current.srcObject=stream;setMode('voice');setCameraOff(true);setActive(true);return true}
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

 const callerName=incoming?displayName(incoming.fromUserId):'A group member'
 if(conversation.members.length<2)return <span className="dm-call-unavailable">Calls unavailable</span>
 return <>
  <div className="dm-call-buttons"><button type="button" title="Start voice call" aria-label="Start voice call" onClick={()=>void start('voice')} disabled={active||!socket}><Phone size={17}/></button></div>
  {incoming&&<div className="dm-call-incoming" role="dialog" aria-label="Incoming group call" style={{position:'fixed',right:24,top:24,zIndex:10000,background:'#202329',border:'1px solid #555',borderRadius:14,padding:18,display:'flex',gap:12,alignItems:'center',boxShadow:'0 12px 40px #0008'}}><strong>{conversation.members.length>2?'Group ':''}incoming {incoming.mode} call</strong><span>{callerName} is calling</span><button type="button" onClick={()=>void accept()}><Phone size={15}/> Join</button><button type="button" onClick={decline}><PhoneOff size={15}/> Decline</button></div>}
  {active&&<div className="dm-call-overlay" role="dialog" aria-label="Guilded voice call" style={{position:'fixed',top:'50%',left:'50%',transform:'translate(-50%,-50%)',width:'min(520px,calc(100vw - 28px))',maxHeight:'min(620px,calc(100vh - 28px))',overflow:'auto',zIndex:9999,background:'#1c1e23',border:'1px solid #343840',borderRadius:18,boxShadow:'0 24px 90px #000a',display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',gap:22,padding:22}}>
   <header style={{display:'flex',alignItems:'center',gap:10,color:'#fff'}}><Users size={19}/><strong>{conversation.members.length>2?'Group voice call':'Voice call'}</strong><span style={{opacity:.65,fontSize:12}}>· {remoteTiles.length+1} here</span></header>
   <div className="guilded-call-participants">
    <div className="guilded-call-person">
     <div className="guilded-call-avatar">{people.get(userId)?.avatarUrl?<img src={people.get(userId)?.avatarUrl||''} alt="" />:(people.get(userId)?.displayName||people.get(userId)?.username||'Y').charAt(0).toUpperCase()}</div>
     <video ref={localVideo} autoPlay muted playsInline className="guilded-call-video-preview" style={{display:cameraOff&&!screenSharing?'none':'block'}}/>
     <span>You {muted?'· Muted':''} {screenSharing?'· Sharing screen':''}</span>
    </div>
    {remoteTiles.map(tile=><div key={tile.userId} className="guilded-call-person">
     <div className="guilded-call-avatar">{people.get(tile.userId)?.avatarUrl?<img src={people.get(tile.userId)?.avatarUrl||''} alt="" />:displayName(tile.userId).charAt(0).toUpperCase()}</div>
     <audio autoPlay ref={element=>{if(element&&element.srcObject!==tile.stream){element.srcObject=tile.stream;void element.play().catch(()=>{})}}} style={{display:'none'}}/><video autoPlay playsInline muted className="guilded-call-video-preview" ref={element=>{if(element&&element.srcObject!==tile.stream){element.srcObject=tile.stream;void element.play().catch(()=>{})}}} style={{display:tile.stream.getVideoTracks().some(track=>track.readyState==='live'&&track.enabled)?'block':'none'}}/>
     <span>{displayName(tile.userId)}</span>
    </div>)}
   </div>
   <div className="dm-call-toolbar guilded-call-toolbar">
    <button type="button" onClick={toggleMute} title={muted?'Unmute microphone':'Mute microphone'}>{muted?<MicOff size={18}/>:<Mic size={18}/>}</button>
    <button type="button" onClick={()=>void toggleCamera()} title={cameraOff?'Turn camera on':'Turn camera off'}>{cameraOff?<Camera size={18}/>:<CameraOff size={18}/>}</button>
    <button type="button" className={screenSharing?'guilded-call-active':''} onClick={()=>void toggleScreenShare()} title={screenSharing?'Stop sharing screen':'Share screen'}><MonitorUp size={18}/></button>
    <button type="button" className={soundboardOpen?'guilded-call-active':''} onClick={()=>setSoundboardOpen(value=>!value)} title="Open soundboard"><Music2 size={18}/></button>
    <button type="button" className="dm-call-hangup" onClick={hangup} title="Leave call"><PhoneOff size={18}/></button>
   </div>
   {soundboardOpen&&<div className="guilded-call-soundboard"><strong>Guilded Soundboard</strong><button type="button" onClick={()=>playSoundboard('ping')}>Guilded Ping</button><button type="button" onClick={()=>playSoundboard('boop')}>Boop</button><button type="button" onClick={()=>playSoundboard('victory')}>Victory</button></div>}
  </div>}
 </>
}
