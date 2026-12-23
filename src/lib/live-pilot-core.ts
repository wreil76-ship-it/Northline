// Pure DB/control types imported by both the Next API and standalone watchdog.
export type Query=<T=Record<string,unknown>>(sql:string,args?:unknown[])=>Promise<T[]>;
export type Transaction=<T>(fn:(query:Query)=>Promise<T>)=>Promise<T>;
export type Peer={userId:string;sessionId:string;staff:boolean;owner:boolean};
export type Room={id:string;provider_room:string;broadcaster:string|null;broadcaster_session:string|null;created_at:Date|string;expires_at:Date|string;
 state:"queued"|"creating"|"open"|"stopping"|"quarantined"|"closed";claim_id:string|null;claimed_at:Date|string|null;viewer_limit:number;reason:string|null};
export type Seat={id:string;room_id:string;user_id:string|null;session_id:string|null;role:"host"|"viewer";expires_at:Date|string;state:"active"|"leaving"|"removed"};
type Door={room:string;deadlineMs:number;watchdogConfirmedAtMs:number;viewerLimit:number};
export type Provider={
 openRoom(door:Door):Promise<{room:string;maxParticipants:number}>;
 closeRoom(room:string):Promise<{closed:true}>;
 opaqueIdentity(room:string,role:"broadcaster"|"viewer",internalSeat:string):string;
 removeSeat(room:string,identity:string):Promise<{removed:true}>;
 issueJoin(door:Door,role:"broadcaster"|"viewer",seatId:string,leaseExpiry:number):{token:string;url:string};
};
const iso=(d:Date|string)=>new Date(d).toISOString();
const ms=(d:Date|string)=>new Date(d).getTime();
const LEASE=30_000, FRESH=9_000, CLAIM=15_000, LIMIT=5;
const DAILY=100, MONTHLY=1000;
const CATEGORIES=["doxxing","harassment","threats","impersonation","spam","other"];
const validId=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
export class PilotError extends Error{readonly status:number;constructor(status:number,message:string){super(message);this.status=status;}}
const need=(v:unknown,status:number,msg:string)=>{if(!v)throw new PilotError(status,msg);};
const eligibleSession=(alias:string,user:string)=>`exists(select 1 from sessions sx join users ux on ux.id=sx.user_id
 join live_pilot_members ax on ax.user_id=ux.id where sx.id=${alias} and sx.user_id=${user}
 and sx.revoked_at is null and sx.created_at > clock_timestamp()-interval '14 days'
 and sx.last_seen_at > clock_timestamp()-interval '7 days' and not ux.suspended and ux.visibility='public' and ax.accepted_at is not null)`;
const blocked=(a:string,b:string)=>`exists(select 1 from blocks where (blocker_id=${a} and blocked_id=${b}) or (blocker_id=${b} and blocked_id=${a}))`;
async function gate(q:Query){
 const [g]=await q<{heartbeat:Date|string|null;emergency:boolean;now:Date|string}>("select heartbeat,emergency,clock_timestamp() as now from live_pilot_gate where id=1 for update");
 need(g,503,"Pilot admission unavailable.");
 return {now:new Date(g.now),heartbeat:g.heartbeat?ms(g.heartbeat):0,emergency:g.emergency};
}
async function current(q:Query){return (await q<Room>("select * from live_pilot_rooms where state<>'closed' limit 1"))[0]??null;}
async function stop(q:Query,r:Room,reason:string){if(r.state!=="closed")await q("update live_pilot_rooms set state='stopping',reason=$2 where id=$1 and state in('queued','creating','open')",[r.id,reason]);}
async function session(q:Query,peer:Peer) {
 const [s]=await q("select s.id from sessions s join users u on u.id=s.user_id where s.id=$1 and s.user_id=$2 and s.revoked_at is null and not u.suspended and s.created_at > clock_timestamp()-interval '14 days' and s.last_seen_at > clock_timestamp()-interval '7 days'",[peer.sessionId,peer.userId]);
 need(s,401,"Session unavailable.");
}
async function member(q:Query,peer:Peer){
 const [m]=await q<{host_allowed:boolean;accepted_at:Date|null}>(`select p.host_allowed,p.accepted_at from live_pilot_members p join users u on u.id=p.user_id where p.user_id=$1 and not u.suspended and u.visibility='public'`,[peer.userId]);
 return m??null;
}
function fresh(g:{heartbeat:number;now:Date;emergency:boolean}) {
 return !g.emergency && g.heartbeat>0 && g.now.getTime()-g.heartbeat<=FRESH && g.now.getTime()>=g.heartbeat;
}
function door(r:Room,heartbeat:number):Door{return {room:r.provider_room,deadlineMs:ms(r.expires_at),watchdogConfirmedAtMs:heartbeat,viewerLimit:r.viewer_limit};}
async function hostValid(q:Query,r:Room) {
 const [ok]=await q(`select 1 where ${eligibleSession("$1::uuid","$2::uuid")} and exists(select 1 from live_pilot_members where user_id=$2 and host_allowed)`,[r.broadcaster_session,r.broadcaster]);
 return Boolean(ok);
}
async function visible(q:Query,r:Room,peer:Peer) {
 if(!r.broadcaster)return false;
 const [ok]=await q("select 1 where not "+blocked("$1::uuid","$2::uuid")+" and not exists(select 1 from mutes where muter_id=$2 and muted_id=$1)",[r.broadcaster,peer.userId]);
 return Boolean(ok);
}
export async function pilotStatus(tx:Transaction,peer:Peer){
 return tx(async q=>{
 const g=await gate(q); await session(q,peer);
 const m=await member(q,peer),r=await current(q);
 let show=null;
 const healthy=fresh(g);
 if(r&&m?.accepted_at&&healthy&&r.state==="open"&&ms(r.expires_at)>g.now.getTime()&&await hostValid(q,r)&&await visible(q,r,peer)){
   const [s]=await q<Seat>("select * from live_pilot_seats where room_id=$1 and user_id=$2 and session_id=$3 and state='active'",[r.id,peer.userId,peer.sessionId]);
   const [host]=await q<{handle:string}>("select handle from users where id=$1",[r.broadcaster]);
   show={id:r.id,handle:host?.handle??null,expiresAt:iso(r.expires_at),isHost:r.broadcaster===peer.userId,hasSeat:Boolean(s&&ms(s.expires_at)>g.now.getTime())};
 }
 const reports=r&&peer.staff?await q<{category:string;n:number}>("select category,count(*)::integer as n from live_pilot_reports where room_id=$1 group by category order by category",[r.id]):[];
 const [host]=r&&peer.staff?await q<{handle:string}>("select handle from users where id=$1",[r.broadcaster]):[];
 return {available:true,healthy,emergency:peer.staff?g.emergency:undefined,eligible:Boolean(m),accepted:Boolean(m?.accepted_at),
   hostAllowed:Boolean(m?.host_allowed),owner:peer.owner,staff:peer.staff,room:show,staffRoom:r&&peer.staff?{id:r.id,state:r.state,handle:host?.handle??null,reports:reports.reduce((n,x)=>n+Number(x.n),0),categories:reports}:null};
 });
}
export async function pilotAction(tx:Transaction,peer:Peer,b:Record<string,unknown>,provider:Provider,roomName:()=>string){
 return tx(async q=>{
 const g=await gate(q);await session(q,peer); const r=await current(q),action=b.action;
 if(action==="grant"||action==="revoke"){
   need(peer.owner,403,"Owner access required.");
   need(typeof b.handle==="string"&&/^[a-z0-9_.]{3,20}$/.test(b.handle),400,"Enter an exact handle.");
   const [target]=await q<{id:string;suspended:boolean;visibility:string}>("select id,suspended,visibility from users where handle=$1",[b.handle]);
   need(target,404,"Member unavailable.");
   if(action==="grant"){
    need(b.adultVerified===true && typeof b.hostAllowed==="boolean" && !target.suspended&&target.visibility==="public",400,"Verify this invited member is an adult and eligible.");
    await q("insert into live_pilot_members(user_id,approved_by,host_allowed) values($1,$2,$3) on conflict(user_id) do update set host_allowed=excluded.host_allowed",[target.id,peer.userId,b.hostAllowed]);
   }else{
    await q("delete from live_pilot_members where user_id=$1",[target.id]);
    if(r&&r.broadcaster===target.id)await stop(q,r,"host-revoked");
    await q("update live_pilot_seats set state='leaving' where user_id=$1 and state='active'",[target.id]);
   }
   return {ok:true};
 }
 if(action==="emergency"){
   need(peer.staff,403,"Moderator access required.");
   await q("update live_pilot_gate set emergency=true,heartbeat=null where id=1");
   if(r)await stop(q,r,"emergency");
   return {ok:true};
 }
 if(action==="clearEmergency"){
   need(peer.owner&&!r,409,"Owner can reopen only when no room remains.");
   await q("update live_pilot_gate set emergency=false,heartbeat=null where id=1");return{ok:true};
 }
 const m=await member(q,peer);
 if(action==="withdraw"){
   await q("delete from live_pilot_members where user_id=$1",[peer.userId]);
   if(r&&r.broadcaster===peer.userId)await stop(q,r,"consent-withdrawn");
   await q("update live_pilot_seats set state='leaving' where user_id=$1 and state='active'",[peer.userId]);
   return{ok:true};
 }
 if(action==="accept"){
   need(m&&b.adult===true&&b.consent===true,403,"Adult and disclosure confirmation required.");
   await q("update live_pilot_members set accepted_at=clock_timestamp() where user_id=$1",[peer.userId]);return {ok:true};
 }
 if(action==="stop"){
   need(r&&(peer.staff||r.broadcaster===peer.userId)&&b.roomId===r.id,404,"Room unavailable.");
   await stop(q,r!,"requested");return {ok:true};
 }
 if(action==="leave"){
   need(r&&b.roomId===r.id,404,"Room unavailable.");
   if(r!.broadcaster===peer.userId&&r!.broadcaster_session===peer.sessionId)await stop(q,r!,"host-left");
   else await q("update live_pilot_seats set state='leaving' where room_id=$1 and user_id=$2 and session_id=$3 and state='active'",[r!.id,peer.userId,peer.sessionId]);
   return{ok:true};
 }
 need(m?.accepted_at,403,"Only owner-approved adults who accepted the pilot disclosure may join.");
 need(fresh(g),503,"Live pilot unavailable while safety watchdog is offline.");
 if(action==="start"){
  need(m!.host_allowed,403,"Broadcaster approval required.");need(!r,409,"A room is active or awaiting verified closure.");
  const minutes=b.minutes;need(typeof minutes==="number"&&Number.isInteger(minutes)&&minutes>=1&&minutes<=10,400,"Choose one to ten minutes.");
  const n=minutes as number,expiry=new Date(g.now.getTime()+n*60_000),day=g.now.toISOString().slice(0,10),month=day.slice(0,7);
  need(expiry.toISOString().slice(0,10)===day,409,"Retry after the UTC day boundary.");
  const [used]=await q<{day:number;month:number}>(`select coalesce(sum(case when day=$1 then participant_minutes else 0 end),0)::integer as day,
    coalesce(sum(participant_minutes),0)::integer as month from live_pilot_reservations where month=$2`,[day,month]);
  const reserve=n*(LIMIT+1);need(Number(used.day)+reserve<=DAILY&&Number(used.month)+reserve<=MONTHLY,429,"Pilot minute allowance exhausted.");
  const [newRoom]=await q<{id:string}>("insert into live_pilot_rooms(provider_room,broadcaster,broadcaster_session,created_at,expires_at,state,viewer_limit) values($1,$2,$3,$4,$5,'queued',$6) returning id",[roomName(),peer.userId,peer.sessionId,g.now,expiry,LIMIT]);
  await q("insert into live_pilot_reservations(room_id,day,month,participant_minutes) values($1,$2,$3,$4)",[newRoom.id,day,month,reserve]);
  await q("insert into live_pilot_seats(room_id,user_id,session_id,role,state,expires_at) values($1,$2,$3,'host','active',$4)",[newRoom.id,peer.userId,peer.sessionId,new Date(Math.min(expiry.getTime(),g.now.getTime()+LEASE))]);
  return {ok:true,roomId:newRoom.id};
 }
 need(r&&validId(b.roomId)&&r.id===b.roomId&&r.state==="open"&&ms(r.expires_at)>g.now.getTime()&&await hostValid(q,r)&&await visible(q,r,peer),404,"Room unavailable.");
 if(action==="report"){
  need(r!.broadcaster!==peer.userId&&typeof b.category==="string"&&CATEGORIES.includes(b.category),400,"Choose a report category.");
  await q("insert into live_pilot_reports(room_id,reporter_id,category) values($1,$2,$3) on conflict do nothing",[r!.id,peer.userId,b.category]);return {ok:true};
 }
 need(action==="join"||action==="heartbeat",400,"Invalid pilot action.");
 const [old]=await q<Seat>("select * from live_pilot_seats where room_id=$1 and user_id=$2",[r!.id,peer.userId]);
 const host=r!.broadcaster===peer.userId;
 const end=new Date(Math.min(ms(r!.expires_at),g.now.getTime()+LEASE));
 if(old){
   need(old.session_id===peer.sessionId && old.state==="active" && ms(old.expires_at)>g.now.getTime(),409,"Seat no longer available.");
   await q("update live_pilot_seats set expires_at=$1 where id=$2",[end,old.id]);
   return action==="join"?{ok:true,media:provider.issueJoin(door(r!,g.heartbeat),host?"broadcaster":"viewer",old.id,end.getTime()),expiresAt:iso(end)}:{ok:true,expiresAt:iso(end)};
 }
 need(action==="join"&&!host,409,"Seat unavailable.");
 const [seats]=await q<{n:number}>("select count(*)::integer as n from live_pilot_seats where room_id=$1 and role='viewer' and state<>'removed'",[r!.id]);
 need(Number(seats.n)<r!.viewer_limit,409,"Pilot room full.");
 const [seat]=await q<{id:string}>("insert into live_pilot_seats(room_id,user_id,session_id,role,state,expires_at) values($1,$2,$3,'viewer','active',$4) returning id",[r!.id,peer.userId,peer.sessionId,end]);
 return {ok:true,media:provider.issueJoin(door(r!,g.heartbeat),"viewer",seat.id,end.getTime()),expiresAt:iso(end)};
 });
}

// Standalone worker. DB lock serializes operations across redundant instances.
// A claim is persisted before any external create. If worker dies, a different
// worker never recreates the uncertain room: it quarantines and removes it.
export async function watchdogTick(tx:Transaction,provider:Provider,claimId:string){
 const claimed=await tx(async q=>{
  const g=await gate(q);const r=await current(q);
  if(!r){await q("delete from live_pilot_rooms where state='closed' and closed_at<clock_timestamp()-interval '30 days'");await q("delete from live_pilot_reservations where day<to_char((clock_timestamp() at time zone 'UTC')-interval '90 days','YYYY-MM-DD')");await q("update live_pilot_gate set heartbeat=clock_timestamp() where id=1");return null;}
  const [ok]=await q(`select 1 where ${eligibleSession("$1::uuid","$2::uuid")}
    and exists(select 1 from live_pilot_members where user_id=$2 and host_allowed)`,[r.broadcaster_session,r.broadcaster]);
  const [host]=await q<Seat>("select * from live_pilot_seats where room_id=$1 and role='host' and state='active'",[r.id]);
  if(g.emergency||!ok||!host||ms(host.expires_at)<=g.now.getTime()||ms(r.expires_at)<=g.now.getTime())await stop(q,r,"safety-or-expiry");
  if((await current(q))?.state==="stopping"||r.state==="quarantined"){
   try{
    await provider.closeRoom(r.provider_room);
    await q("update live_pilot_rooms set state='closed',closed_at=clock_timestamp() where id=$1",[r.id]);
    await q("update live_pilot_seats set state='removed' where room_id=$1",[r.id]);
    await q("update live_pilot_gate set heartbeat=clock_timestamp() where id=1");
   }catch{
    await q("update live_pilot_rooms set state='quarantined',reason='closure-unconfirmed' where id=$1",[r.id]);
    await q("update live_pilot_gate set heartbeat=null where id=1");
   }
   return null;
  }
  if(r.state==="queued"){
   await q("update live_pilot_rooms set state='creating',claim_id=$2,claimed_at=clock_timestamp() where id=$1",[r.id,claimId]);return r.id;
  }
  if(r.state==="creating"){
   if(!r.claimed_at||g.now.getTime()-ms(r.claimed_at)>CLAIM){
    await q("update live_pilot_rooms set state='quarantined',reason='create-interrupted' where id=$1",[r.id]);
    await q("update live_pilot_gate set heartbeat=null where id=1");
   }
   return null;
  }
  // Reconcile all viewer leases, deletion, block/mute, private/suspended profile,
  // explicit leave and revoked grant. On uncertain removal, close whole room.
  const revoke=await q<Seat>(`select s.* from live_pilot_seats s where s.room_id=$1 and s.role='viewer' and s.state<>'removed'
    and (s.state='leaving' or s.expires_at<=clock_timestamp() or not ${eligibleSession("s.session_id","s.user_id")}
      or ${blocked("$2::uuid","s.user_id")} or exists(select 1 from mutes where muter_id=s.user_id and muted_id=$2))`,[r.id,r.broadcaster]);
  for(const v of revoke){
   try{
    await provider.removeSeat(r.provider_room,provider.opaqueIdentity(r.provider_room,"viewer",v.id));
    await q("update live_pilot_seats set state='removed' where id=$1",[v.id]);
   }catch{
    await stop(q,r,"viewer-removal-unconfirmed");
    await q("update live_pilot_gate set heartbeat=null where id=1");
    return null;
   }
  }
  await q("update live_pilot_gate set heartbeat=clock_timestamp() where id=1");return null;
 });
 if(!claimed)return;
 await tx(async q=>{
  const g=await gate(q),r=await current(q);
  // Only creating claimant, fresh claim and no emergency can execute.
  if(!r||r.id!==claimed||r.state!=="creating"||r.claim_id!==claimId)return;
  if(g.emergency || !r.claimed_at || g.now.getTime()-ms(r.claimed_at)>CLAIM || ms(r.expires_at)<=g.now.getTime() || !await hostValid(q,r)){
   await stop(q,r,"create-expired");return;
  }
  try{
   await provider.openRoom(door(r,g.now.getTime()));
   await q("update live_pilot_rooms set state='open' where id=$1",[r.id]);
   await q("update live_pilot_gate set heartbeat=clock_timestamp() where id=1");
  }catch{
   await q("update live_pilot_rooms set state='quarantined',reason='create-unconfirmed' where id=$1",[r.id]);
   await q("update live_pilot_gate set heartbeat=null where id=1");
  }
 });
}
