import {RoomServiceClient,TrackSource} from 'livekit-server-sdk';
import type {LiveWatchdogProvider,ProviderRoom} from './go-live-watchdog';
import {isLiveId,LIVE_PILOT} from './go-live-policy';

type RoomControlClient=Pick<RoomServiceClient,'createRoom'|'listRooms'|'listParticipants'|'removeParticipant'|'deleteRoom'>;
const nameOf=(id:string)=>{if(!isLiveId(id))throw Error('Invalid live room');return 'giver-live-'+id;};
const sourceSafe=(source:TrackSource)=>source===TrackSource.CAMERA||source===TrackSource.MICROPHONE;

/** Narrow official RoomService adapter. Even valid credentials and a successful
 * list do NOT attest project auto-create, refreshed token replay, egress,
 * quota or bitrate policy. No environment fallback or activation switch.
 */
export function liveKitRoomControlAdapter(client:RoomControlClient):LiveWatchdogProvider{
 return {
  isolation:'unverified',
  dedicatedProject:'unverified',
  async inspectProjectEmpty(){
   // Do not expose names/participants beyond the dedicated project's empty
   // boolean. This adapter cannot independently attest dedicated scope.
   const rooms=await client.listRooms();
   if(!Array.isArray(rooms))throw Error('Go Live project result uncertain');
   return rooms.length===0;
  },
  async probe(){
   // Exact impossible-to-reuse reserved name, never enumerate other rooms.
   const rooms=await client.listRooms(['giver-live-probe-never-created']);
   if(!Array.isArray(rooms)||rooms.length!==0)throw Error('Go Live probe uncertain');
  },
  async createRoom(id){
   const name=nameOf(id),r=await client.createRoom({name,emptyTimeout:60,departureTimeout:5,maxParticipants:LIVE_PILOT.maxParticipants});
   if(!r||r.name!==name||!r.sid)throw Error('Go Live create not acknowledged');
  },
  async inspectRoom(id):Promise<ProviderRoom|null>{
   const name=nameOf(id),rooms=await client.listRooms([name]);
   if(!Array.isArray(rooms))throw Error('Go Live room result uncertain');
   if(rooms.length===0)return null;
   if(rooms.length!==1||rooms[0].name!==name||!rooms[0].sid)throw Error('Go Live room result uncertain');
   const room=rooms[0],people=await client.listParticipants(name);
   if(!Array.isArray(people)||room.numParticipants!==people.length||room.metadata)throw Error('Go Live participant result partial');
   return {maxParticipants:room.maxParticipants,recording:room.activeRecording,participants:people.map(p=>{
    const perms=p.permission,tracks=p.tracks;
    const scopes=!!perms&&perms.canSubscribe&&!perms.canPublishData&&!perms.canUpdateMetadata&&!perms.canSubscribeMetrics&&!perms.canManageAgentSession&&!perms.agent&&!perms.recorder&&!perms.hidden
      &&(!perms.canPublish||(perms.canPublishSources.length>0&&perms.canPublishSources.every(sourceSafe)))
      &&tracks.length<=2&&new Set(tracks.map(t=>t.source)).size===tracks.length
      &&tracks.every(t=>sourceSafe(t.source)&&(t.source!==TrackSource.CAMERA||(!t.width||!t.height||(Math.max(t.width,t.height)<=640&&Math.min(t.width,t.height)<=360))))&&(perms.canPublish||tracks.length===0)
      &&p.kind===0&&p.dataTracks.length===0&&!p.name&&!p.metadata&&Object.keys(p.attributes).length===0;
    return {identity:isLiveId(p.identity)?p.identity:null,publishing:!!perms?.canPublish||tracks.length>0,scopeSafe:scopes,hasMedia:tracks.length>0};
   })};
  },
  async revokeParticipant(id,participantId,cutoff){
   if(!isLiveId(participantId)||!Number.isFinite(cutoff.getTime()))throw Error('Invalid exact participant revocation');
   await client.removeParticipant(nameOf(id),participantId,{revokeTokenTs:BigInt(Math.floor(cutoff.getTime()/1000))});
  },
  async deleteRoom(id){await client.deleteRoom(nameOf(id));}
 };
}
/** Server-only construction. Never call with user-provided host/keys. No actual
 * cloud connection was made; adapter remains hard-unverified after construction.
 */
export function createLiveKitWatchdogProvider(config:{host:string;apiKey:string;apiSecret:string}):LiveWatchdogProvider{
 const u=new URL(config.host);
 if(u.protocol!=='https:'||!/^[-a-z0-9]+\.livekit\.cloud$/i.test(u.hostname)||u.username||u.password||u.port||u.pathname!=='/'||u.search||u.hash||!config.apiKey||!config.apiSecret)throw Error('Invalid Go Live provider configuration');
 const client=new RoomServiceClient(u.origin,config.apiKey,config.apiSecret,{requestTimeout:2,failover:false});
 return liveKitRoomControlAdapter(client);
}
