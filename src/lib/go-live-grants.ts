import {AccessToken,TrackSource,type VideoGrant} from 'livekit-server-sdk';
import {LIVE_PILOT,isLiveId,type LiveRole} from './go-live-policy';

/** Constructs minimal provider claims for an already admitted participant.
 * No network, provider keys from environment, room creation or app auth logic.
 * Only synthetic signing tests currently call this function. Production
 * issuance requires a durable admission, revocation and quota verifier.
 */
export function liveJoinGrant(roomId:string, role:LiveRole):VideoGrant {
 if(!isLiveId(roomId)||!['host','guest','audience'].includes(role))throw Error('Invalid live admission');
 const publish=role==='host'||role==='guest';
 return {room:`giver-live-${roomId}`,roomJoin:true,roomCreate:false,roomList:false,roomAdmin:false,roomRecord:false,ingressAdmin:false,canPublish:publish,canSubscribe:true,canPublishData:false,canUpdateOwnMetadata:false,canSubscribeMetrics:false,...(publish?{canPublishSources:[TrackSource.CAMERA,TrackSource.MICROPHONE]}:{})};
}
export async function signAdmittedLiveJoin(input:{roomId:string;participantId:string;role:LiveRole;remainingSeconds:number}, key:string, secret:string){
 // Only opaque, generated per-room identifiers. Never expose member/session IDs,
 // handles, display names, IP address, profile or cookie to the provider token.
 const {roomId,participantId,role,remainingSeconds}=input;
 if(!isLiveId(participantId)||participantId===roomId||!Number.isSafeInteger(remainingSeconds)||remainingSeconds<1||!key||!secret)throw Error('Invalid live admission');
 const token=new AccessToken(key,secret,{identity:participantId,ttl:Math.min(remainingSeconds,LIVE_PILOT.joinTokenSeconds)});
 token.addGrant(liveJoinGrant(roomId,role));
 return token.toJwt();
}
