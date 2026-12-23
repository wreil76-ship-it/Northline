/**
 * Unwired server-only control adapter for an approved, dedicated LiveKit Cloud
 * Build (free) project. No route imports it; no environment variable alone can
 * turn on WebRTC. Callers must implement and verify the persistent admission,
 * watchdog, and reconciliation contract before exposing media.
 */
import { createHmac, randomBytes } from "node:crypto";

type Transport = (url:string, init:RequestInit)=>Promise<Response>;
type Role = "broadcaster"|"viewer";
type BuildPolicy = {
  plan: "Build"; // operator verifies actual project plan/dashboard separately
  hardCapVerified: true;
  autoCreateDisabled: true;
  dedicatedMediaProject: true;
  noRecordingOrAgents: true;
};
type Credentials = {url:string;key:string;secret:string;identityKey:string};
type Grant = Record<string,boolean|string|string[]>;
type Door = {
  // Opaque room ID generated before any external call and persisted in durable
  // reservation/outbox. No room name supplied by a client.
  room:string;
  deadlineMs:number;
  // A separate reliable watchdog must already be scheduled and healthy, with a
  // durable deadline. A fresh timestamp alone is not proof by itself: the
  // caller must derive it from the watchdog, never user input.
  watchdogConfirmedAtMs:number;
  viewerLimit:number;
};

const ROOM=/^giver-live-[a-f0-9]{32}$/;
const IDENTITY=/^seat-[a-f0-9]{64}$/;
const MAX_DURATION=10*60_000, WATCHDOG_FRESH=20_000;
const TOKEN_TTL=20;
const b64=(value:unknown)=>Buffer.from(JSON.stringify(value)).toString("base64url");

export function newLiveKitRoomName() { return "giver-live-"+randomBytes(16).toString("hex"); }

export function createLiveKitBuildControl(credentials:Credentials, policy:BuildPolicy, transport:Transport, clock=Date.now) {
  if (policy.plan!=="Build" || policy.hardCapVerified!==true || policy.autoCreateDisabled!==true ||
      policy.dedicatedMediaProject!==true || policy.noRecordingOrAgents!==true)
    throw new Error("Free Build pilot prerequisites are not verified.");
  // Only a dedicated LiveKit Cloud project URI. No arbitrary provider endpoints,
  // embedded secrets, redirects, or user-supplied destinations.
  let endpoint:URL;
  try { endpoint=new URL(credentials.url); } catch { throw new Error("Invalid LiveKit Cloud project URL."); }
  if(endpoint.protocol!=="wss:" || !/^[a-z0-9-]+\.livekit\.cloud$/.test(endpoint.hostname) ||
     endpoint.username || endpoint.password || endpoint.port || endpoint.pathname!=="/" || endpoint.search || endpoint.hash)
    throw new Error("Invalid LiveKit Cloud project URL.");
  if(!/^[a-zA-Z0-9_-]{8,128}$/.test(credentials.key) || credentials.secret.length<32 ||
    credentials.identityKey.length<32 || credentials.secret===credentials.identityKey || typeof transport!=="function")
    throw new Error("Invalid server credential configuration.");
  const origin="https://"+endpoint.host;
  const projectUrl="wss://"+endpoint.host;
  // Copy values only; don't return configuration/credentials to clients.
  const apiKey=credentials.key, apiSecret=credentials.secret, identityKey=credentials.identityKey;
  const nowSeconds=()=>Math.floor(clock()/1000);
  function jwt(grant:Grant,ttl:number,subject?:string) {
    const now=nowSeconds();
    if(!Number.isSafeInteger(now)||ttl<1||ttl>TOKEN_TTL) throw new Error("Invalid token lifetime.");
    const payload={iss:apiKey, ...(subject ? {sub:subject}:{}), nbf:now, exp:now+ttl,video:grant};
    const unsigned=b64({alg:"HS256",typ:"JWT"})+"."+b64(payload);
    const signature=createHmac("sha256",apiSecret).update(unsigned).digest("base64url");
    return unsigned+"."+signature;
  }
  function roomCheck(room:string) {
    if(!ROOM.test(room)) throw new Error("Invalid pilot room.");
  }
  function deadlineCheck(door:Door) {
    roomCheck(door.room);
    const now=clock();
    if(!Number.isSafeInteger(door.deadlineMs) || !Number.isSafeInteger(door.watchdogConfirmedAtMs) ||
       door.deadlineMs<=now+1000 || door.deadlineMs-now>MAX_DURATION ||
       door.watchdogConfirmedAtMs>now || now-door.watchdogConfirmedAtMs>WATCHDOG_FRESH ||
       !Number.isInteger(door.viewerLimit) || door.viewerLimit<1 || door.viewerLimit>5)
      throw new Error("Pilot admission or watchdog is unavailable.");
  }
  async function rpc(method:"CreateRoom"|"ListRooms"|"DeleteRoom"|"RemoveParticipant"|"ListParticipants", grant:Grant, body:unknown) {
    let response:Response;
    try {
      response=await transport(origin+"/twirp/livekit.RoomService/"+method,{
        method:"POST",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(5000),
        headers:{"Content-Type":"application/json","Authorization":"Bearer "+jwt(grant,20)},
        body:JSON.stringify(body),
      });
    }catch{throw new Error("LiveKit request could not be verified.");}
    if(!response.ok) throw new Error("LiveKit operation unsuccessful.");
    let result:unknown;
    try{result=await response.json();}catch{throw new Error("LiveKit response could not be verified.");}
    if(!result||typeof result!=="object"||Array.isArray(result)) throw new Error("Invalid LiveKit response.");
    return result as Record<string,unknown>;
  }
  async function exists(room:string){
    roomCheck(room);
    const result=await rpc("ListRooms",{roomList:true},{names:[room]});
    // Protobuf JSON may omit default-empty repeated fields.
    const rooms=result.rooms??[];
    if(!Array.isArray(rooms)||rooms.some(x=>!x||typeof x!=="object"||x.name!==room)) throw new Error("Unexpected rooms response.");
    return rooms.length!==0;
  }
  async function closeRoom(room:string){
    roomCheck(room);
    // Deletion is idempotent from our perspective: an already absent room can
    // yield an error. It is only considered closed after a separate ListRooms
    // response confirms absence. Never reuse an old room name.
    try{await rpc("DeleteRoom",{roomCreate:true},{room});}catch{/* verify absence below */}
    if(await exists(room)) throw new Error("Pilot room closure not confirmed.");
    return {closed:true as const};
  }
  async function openRoom(door:Door){
    deadlineCheck(door);
    // No agent, recording, metadata, ingress, egress, title, or client IDs.
    // max_participants includes broadcaster.
    const res=await rpc("CreateRoom",{roomCreate:true},{
      name:door.room,empty_timeout:30,departure_timeout:10,max_participants:door.viewerLimit+1,
    });
    if(res.name!==door.room || Number(res.maxParticipants??res.max_participants)!==door.viewerLimit+1){
      // Never admit participants to a room whose capacity cannot be verified.
      await closeRoom(door.room);
      throw new Error("Pilot room capacity not confirmed.");
    }
    return {room:door.room,maxParticipants:door.viewerLimit+1};
  }
  function opaqueIdentity(room:string,role:Role,internalSeat:string) {
    roomCheck(room);
    if(role!=="viewer"&&role!=="broadcaster") throw new Error("Invalid pilot role.");
    if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(internalSeat)) throw new Error("Invalid server seat.");
    // The DB seat represents a user/session, but the provider gets only a
    // per-room HMAC not reversible to or reusable as a Giv'er account identity.
    return "seat-"+createHmac("sha256",identityKey).update(room+"\0"+role+"\0"+internalSeat).digest("hex");
  }
  function issueJoin(door:Door,role:Role,internalSeat:string,leaseDeadlineMs:number) {
    deadlineCheck(door);
    // Caller must already have checked approval, one broadcaster, privacy,
    // session, block/mute, capacity, reserve, room open, global kill switch.
    if(!Number.isSafeInteger(leaseDeadlineMs)||leaseDeadlineMs<=clock()+1000||leaseDeadlineMs>door.deadlineMs)
      throw new Error("Seat unavailable.");
    const ttl=Math.min(TOKEN_TTL,Math.floor((Math.min(door.deadlineMs,leaseDeadlineMs)-clock())/1000));
    const identity=opaqueIdentity(door.room,role,internalSeat);
    const viewer=role==="viewer";
    const video:Grant={room:door.room,roomJoin:true,roomCreate:false,roomList:false,roomAdmin:false,roomRecord:false,ingressAdmin:false,
      canPublish:!viewer,canSubscribe:viewer,canPublishData:false,canUpdateOwnMetadata:false};
    if(!viewer)video.canPublishSources=["camera","microphone"];
    // TTL protects initial connection only; connected participants can get
    // refresh tokens. Watchdog/room deletion, not this token, enforces duration.
    return {url:projectUrl,token:jwt(video,ttl,identity)};
  }
  async function removeSeat(room:string,identity:string) {
    roomCheck(room);
    if(!IDENTITY.test(identity))throw new Error("Invalid pilot identity.");
    // Explicit cutoff within LiveKit's documented 60-second window reduces
    // defaults' one-minute grace period. Verify disconnect; if not verified
    // the caller must fail closed and delete the entire room.
    await rpc("RemoveParticipant",{roomAdmin:true,room},{room,identity,revoke_token_ts:nowSeconds()+5});
    const res=await rpc("ListParticipants",{roomAdmin:true,room},{room});
    const participants=res.participants??[];
    if(!Array.isArray(participants)||participants.some(x=>!x||typeof x!=="object"||typeof x.identity!=="string")||
       participants.some(x=>x.identity===identity)) throw new Error("Pilot seat removal not confirmed.");
    return {removed:true as const};
  }
  return {openRoom,closeRoom,issueJoin,opaqueIdentity,removeSeat};
}
