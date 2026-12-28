import {randomUUID} from 'node:crypto';
import type {SqlQuery} from './db';
import {approvedPodcastCreatorGeneration,type PodcastUploadIdentity} from './podcast-creators';
import {sessionExpired} from './limits';
import {isLiveId,LIVE_PILOT,type LiveRole} from './go-live-policy';
import {retireClosedLiveDiscussionLocked} from './go-live-discussion-cleanup';
import {LIVE_WORKER_HEALTH_MS,LIVE_WORKER_LEASE_MS,LIVE_WORKER_RETRY_MS} from './go-live-worker-health';

export type LiveTransaction=<T>(fn:(query:SqlQuery)=>Promise<T>)=>Promise<T>;
export type ProviderRoom={maxParticipants:number;recording:boolean;participants:ReadonlyArray<{identity:string|null;publishing:boolean;scopeSafe:boolean;hasMedia?:boolean}>};
export type LiveWatchdogProvider={
 /** Verified test/deployment policy comes from outside RoomService APIs. Never infer from a token or room absence. */
 readonly isolation:'verified-fixture'|'unverified';
 probe():Promise<void>;
 /** Acknowledges only the exact immutable room's successful creation; uncertain RPC means throw. */
 createRoom(roomId:string):Promise<void>;
 inspectRoom(roomId:string):Promise<ProviderRoom|null>;
 revokeParticipant(roomId:string,participantId:string,cutoff:Date):Promise<void>;
 deleteRoom(roomId:string):Promise<void>;
};
type Reason='requested'|'deadline'|'worker_stale'|'authorization'|'provider_unknown'|'provider_policy'|'host_absent';
type Room={id:string;host_id:string|null;host_session_id:string|null;creator_generation:string|null;status:'reserved'|'running'|'stopping';deadline_at:string};
type Control={phase:'new'|'creating'|'open'|'closed';create_attempt_id:string|null;created_at:string|null;retry_after:string|null;stop_reason:Reason|null};
type Admission={id:string;user_id:string|null;session_id:string|null;role:LiveRole;leave_requested_at:string|null;leave_confirmed_at:string|null};
type Lease={lease_id:string|null;lease_until:string|null;healthy_until:string|null;verified_policy:boolean};
type Job={leaseId:string;room:Room|null;control:Control|null;admissions:Admission[];action:'probe'|'create'|'inspect'|'stop'|'wait'|'paused';reason?:Reason};
const dateMs=(v:string|null)=>v===null?NaN:new Date(v).getTime();
const iso=(n:number)=>new Date(n).toISOString();
const clockMs=(clock:()=>Date)=>{const n=clock().getTime();if(!Number.isFinite(n))throw Error('Invalid Go Live worker time');return n;};
const MAX_RPC_MS=2_500;
const HOST_JOIN_GRACE_MS=45_000;

async function gate(q:SqlQuery){
 await q('select id from child_safety_hold_gate where id=1 for update');
 const [guard]=await q<{paused:boolean}>('select paused from go_live_pilot_guard where singleton=true for update');
 const [lease]=await q<Lease>('select lease_id,lease_until,healthy_until,verified_policy from go_live_worker_lease where singleton=true for update');
 if(!guard||!lease)throw Error('Go Live worker gate missing');
 return {guard,lease};
}
async function getRoom(q:SqlQuery){return (await q<Room>("select id,host_id,host_session_id,creator_generation,status,deadline_at from go_live_rooms where status<>'closed' limit 1 for update"))[0]??null;}
async function getControl(q:SqlQuery,id:string){
 await q('insert into go_live_room_control(room_id) values($1) on conflict do nothing',[id]);
 const [c]=await q<Control>('select phase,create_attempt_id,created_at,retry_after,stop_reason from go_live_room_control where room_id=$1 for update',[id]);
 if(!c)throw Error('Go Live control missing');return c;
}
const admissions=(q:SqlQuery,id:string)=>q<Admission>(`select a.id,a.user_id,a.session_id,a.role,l.requested_at as leave_requested_at,l.confirmed_at as leave_confirmed_at from go_live_admissions a left join go_live_participant_leave_intents l on l.room_id=a.room_id and l.participant_id=a.id where a.room_id=$1 order by a.id`,[id]);

async function active(q:SqlQuery,userId:string|null,sessionId:string|null,now:number){
 if(!isLiveId(userId)||!isLiveId(sessionId))return null;
 const [u]=await q<PodcastUploadIdentity&{created_at:string;last_seen_at:string}>(`select u.id,u.handle,u.role,u.age_band,u.visibility,u.suspended,s.created_at,s.last_seen_at
  from users u join sessions s on s.user_id=u.id where u.id=$1 and s.id=$2 and s.revoked_at is null for share of u,s`,[userId,sessionId]);
 return u?.age_band==='adult'&&u.visibility==='public'&&!u.suspended&&!sessionExpired(u.created_at,u.last_seen_at,now)?u:null;
}
async function roomAuthorized(q:SqlQuery,r:Room,rows:Admission[],now:number){
 const host=await active(q,r.host_id,r.host_session_id,now);
 if(!host||!isLiveId(r.creator_generation)||await approvedPodcastCreatorGeneration(q,host)!==r.creator_generation)return false;
 if(rows.length>LIVE_PILOT.maxParticipants||rows.filter(x=>x.role==='audience').length>LIVE_PILOT.listeners)return false;
 const [guest]=await q<{guest_id:string|null}>('select guest_id from go_live_guest_grant where room_id=$1',[r.id]);
 const identities=new Set([host.id]);
 if(guest&&!rows.some(a=>a.role==='guest'&&a.leave_confirmed_at)){
  if(!isLiveId(guest.guest_id)||guest.guest_id===host.id)return false;
  const [member]=await q<{id:string}>(`select id from users where id=$1 and age_band='adult' and visibility='public' and not suspended for share`,[guest.guest_id]);
  if(!member)return false;identities.add(member.id);
 }
 for(const a of rows){
  if(a.leave_confirmed_at&&a.role!=='host')continue;
  if(!isLiveId(a.id)||!await active(q,a.user_id,a.session_id,now)||!a.user_id)return false;
  if(a.role==='host'&&(a.user_id!==r.host_id||a.session_id!==r.host_session_id))return false;
  if(a.role==='guest'&&a.user_id!==guest?.guest_id)return false;
  if(a.role==='audience'&&(a.user_id===r.host_id||a.user_id===guest?.guest_id))return false;
  identities.add(a.user_id);
 }
 const ids=[...identities];
 const conflict=await q(`select 1 from blocks where blocker_id=any($1::uuid[]) and blocked_id=any($1::uuid[])
 union all select 1 from mutes where muter_id=any($1::uuid[]) and muted_id=any($1::uuid[]) limit 1`,[ids]);
 return conflict.length===0;
}

async function stopLocked(q:SqlQuery,id:string,now:number,reason:Reason){
 await q("update go_live_rooms set status='stopping' where id=$1 and status<>'closed'",[id]);
 await q('delete from go_live_connected_presence where room_id=$1',[id]);
 await q(`insert into go_live_room_control(room_id,stopping_at,stop_reason) values($1,$2,$3)
 on conflict(room_id) do update set stopping_at=coalesce(go_live_room_control.stopping_at,excluded.stopping_at),
 stop_reason=coalesce(go_live_room_control.stop_reason,excluded.stop_reason)`,[id,iso(now),reason]);
 await q('update go_live_worker_lease set healthy_until=null,verified_policy=false where singleton=true');
}
/** Only call after the route's own host/moderator authorization. No provider calls or 'closed' acknowledgement. */
export async function requestLiveRoomStopInTransaction(q:SqlQuery,roomId:string,now:Date):Promise<boolean>{
 if(!isLiveId(roomId)||!Number.isFinite(now.getTime()))return false;
 await gate(q);
 const r=await getRoom(q);
 if(!r||r.id!==roomId)return false;
 await stopLocked(q,r.id,now.getTime(),'requested');return true;
}

/** Only call after exact admission/session or moderator authorization. Host
 * Leave must request room stop instead. A deliberate leave is never recycled;
 * provider revocation is asynchronous and confirmed only by the worker.
 */
export async function requestLiveParticipantRevocationInTransaction(q:SqlQuery,input:{roomId:string;participantId:string},now:Date):Promise<boolean>{
 if(!isLiveId(input.roomId)||!isLiveId(input.participantId)||!Number.isFinite(now.getTime()))return false;
 await gate(q);const r=await getRoom(q);
 if(!r||r.id!==input.roomId||!['running','stopping'].includes(r.status))return false;
 const [a]=await q<Admission>('select id,role from go_live_admissions where room_id=$1 and id=$2 for update',[r.id,input.participantId]);
 if(!a||a.role==='host')return false;
 await q('insert into go_live_participant_leave_intents(room_id,participant_id,requested_at) values($1,$2,$3) on conflict do nothing',[r.id,a.id,now.toISOString()]);
 return true;
}

async function begin(tx:LiveTransaction,workerId:string,clock:()=>Date,policy:boolean):Promise<Job|null>{
 return tx(async q=>{
  const {guard,lease}=await gate(q),now=clockMs(clock);
  if(lease.lease_id&&dateMs(lease.lease_until)>now)return null;
  const priorHealthy=lease.verified_policy&&dateMs(lease.healthy_until)>now&&dateMs(lease.healthy_until)<=now+LIVE_WORKER_HEALTH_MS;
  const leaseId=randomUUID();
  // Clear healthy while a worker is in flight. A process crash immediately
  // blocks all new joins, even before the old lease expires.
  await q(`update go_live_worker_lease set lease_id=$1,worker_id=$2,lease_until=$3,healthy_until=null,verified_policy=false where singleton=true`,[leaseId,workerId,iso(now+LIVE_WORKER_LEASE_MS)]);
  const r=await getRoom(q);
  if(!r){await retireClosedLiveDiscussionLocked(q);return {leaseId,room:null,control:null,admissions:[],action:guard.paused?'paused':'probe'};}
  const c=await getControl(q,r.id),rows=await admissions(q,r.id);
  let reason:Reason|undefined;
  if(r.status==='stopping'||guard.paused)reason=c.stop_reason??'requested';
  else if(dateMs(r.deadline_at)<=now)reason='deadline';
  else if(!policy)reason='provider_policy';
  else if(!priorHealthy)reason='worker_stale';
  else if(!await roomAuthorized(q,r,rows,now))reason='authorization';
  else if(c.phase==='creating'||c.phase==='closed'||(r.status==='running'&&c.phase!=='open'))reason='provider_unknown';
  if(reason){
   await stopLocked(q,r.id,now,reason);
   return {leaseId,room:r,control:c,admissions:rows,action:dateMs(c.retry_after)>now?'wait':'stop',reason};
  }
  if(c.phase==='new'){
   const attempt=randomUUID();
   await q("update go_live_room_control set phase='creating',create_attempt_id=$2 where room_id=$1 and phase='new'",[r.id,attempt]);
   return {leaseId,room:r,control:{...c,phase:'creating',create_attempt_id:attempt},admissions:rows,action:'create'};
  }
  return {leaseId,room:r,control:c,admissions:rows,action:'inspect'};
 });
}

async function fenced<T>(tx:LiveTransaction,job:Job,clock:()=>Date,fn:(q:SqlQuery,now:number,paused:boolean)=>Promise<T>):Promise<T|null>{
 return tx(async q=>{
  const {guard,lease}=await gate(q),now=clockMs(clock);
  if(lease.lease_id!==job.leaseId||dateMs(lease.lease_until)<=now)return null;
  return fn(q,now,guard.paused);
 });
}
async function release(q:SqlQuery,now:number,healthy:boolean,deadline=Infinity){
 await q(`update go_live_worker_lease set lease_id=null,worker_id=null,lease_until=null,healthy_until=$1,verified_policy=$2 where singleton=true`,
  [healthy?iso(Math.min(now+LIVE_WORKER_HEALTH_MS,deadline)):null,healthy]);
}
function bounded<T>(fn:()=>Promise<T>):Promise<T>{
 let timer:ReturnType<typeof setTimeout>;
 return Promise.race([Promise.resolve().then(fn),new Promise<T>((_,reject)=>{timer=setTimeout(()=>reject(Error('Go Live provider timeout')),MAX_RPC_MS);})]).finally(()=>clearTimeout(timer));
}
function verifiedRoom(value:ProviderRoom|null,rows:Admission[],leaveAttempts:Set<string>):boolean{
 if(!value||value.maxParticipants!==LIVE_PILOT.maxParticipants||value.recording!==false||!Array.isArray(value.participants)||value.participants.length>LIVE_PILOT.maxParticipants)return false;
 const known=new Map(rows.filter(a=>!a.leave_confirmed_at&&!leaveAttempts.has(a.id)).map(a=>[a.id,a.role])),seen=new Set<string>();
 for(const p of value.participants){
  if(!isLiveId(p.identity)||seen.has(p.identity)||!known.has(p.identity)||p.scopeSafe!==true||typeof p.publishing!=='boolean'||(p.hasMedia!==undefined&&typeof p.hasMedia!=='boolean')||(known.get(p.identity)==='audience'&&(p.publishing||p.hasMedia===true)))return false;
  seen.add(p.identity);
 }
 return true;
}

/** One short durable control-plane cycle. Caller must schedule an independent
 * supervised worker, never a request timer or browser; no provider calls under
 * DB transactions. The production provider adapter is deliberately unverified.
 */
export async function runLiveWatchdogCycle(input:{transaction:LiveTransaction;provider:LiveWatchdogProvider;workerId:string;clock?:()=>Date}){
 if(!isLiveId(input.workerId))throw Error('Invalid worker identity');
 const {transaction:tx,provider}=input,clock=input.clock??(()=>new Date()),policy=provider.isolation==='verified-fixture';
 const job=await begin(tx,input.workerId,clock,policy);
 if(!job)return 'busy' as const;
 if(job.action==='paused'||job.action==='wait'){
  return (await fenced(tx,job,clock,async(q,n)=>{await release(q,n,false);return job.action==='paused'?'paused':'stopping';}))??'lease_lost';
 }
 if(job.action==='probe'){
  let good=false;
  if(policy)try{await bounded(()=>provider.probe());good=true;}catch{}
  return (await fenced(tx,job,clock,async(q,n,paused)=>{
   const health=good&&provider.isolation==='verified-fixture'&&!paused&&!await getRoom(q);await release(q,n,health);return health?'healthy':'unavailable';
  }))??'lease_lost';
 }
 const id=job.room!.id;
 if(job.action==='create'){
  // Last fenced canonical check before any network. If stop was committed
  // since reservation/attempt preparation, don't send the create RPC at all.
  const preflight=await fenced(tx,job,clock,async(q,n,paused)=>{
   const r=await getRoom(q),c=await getControl(q,id);
   if(r?.id===id&&r.status==='reserved'&&!paused&&policy&&provider.isolation==='verified-fixture'&&dateMs(r.deadline_at)>n&&c.phase==='creating'&&c.create_attempt_id===job.control!.create_attempt_id&&await roomAuthorized(q,r,await admissions(q,id),n))return 'create' as const;
   if(!r||r.id!==id){await release(q,n,false);return 'unavailable' as const;}
   // Exact fenced attempt has not sent anything yet, so safe to reset the
   // creating marker. A stale worker may not reset or send this attempt.
   if(c.phase==='creating'&&c.create_attempt_id===job.control!.create_attempt_id)await q("update go_live_room_control set phase='new',create_attempt_id=null where room_id=$1",[id]);
   await stopLocked(q,id,n,'authorization');return 'stop' as const;
  });
  if(!preflight)return 'lease_lost';
  if(preflight==='unavailable')return 'unavailable';
  if(preflight==='stop')return stopCycle(tx,job,provider,clock,policy);
  // A stop arriving after this preflight is reconciled after the RPC.
  // Only a successful exact create acknowledgement resolves 'creating'.
  try{await bounded(()=>provider.createRoom(id));}
  catch{
   const hit=await fenced(tx,job,clock,async(q,n)=>{await stopLocked(q,id,n,'provider_unknown');return true;});
   if(!hit)return 'lease_lost';
   return stopCycle(tx,job,provider,clock,policy);
  }
  const ack=await fenced(tx,job,clock,async(q,n)=>{
   const [row]=await q("update go_live_room_control set phase='open',created_at=$3 where room_id=$1 and phase='creating' and create_attempt_id=$2 returning room_id",[id,job.control!.create_attempt_id,iso(n)]);
   return !!row;
  });
  if(!ack)return 'lease_lost';
 }
 if(job.action==='create'||job.action==='inspect'){
  // A deliberate Leave is durable before any RPC. Keep the lifetime seat
  // and deny token retries immediately. If the exact revocation cannot be
  // confirmed, stop the entire room rather than continue with an unsafe guest.
  const pending=job.admissions.filter(a=>a.leave_requested_at&&!a.leave_confirmed_at&&a.role!=='host');
  const cutoff=new Date(clockMs(clock)+1000);
  const left=await Promise.all(pending.map(async a=>{
   try{await bounded(()=>provider.revokeParticipant(id,a.id,cutoff));return a.id;}catch{return null;}
  }));
  if(left.some(a=>a===null)){
   const hit=await fenced(tx,job,clock,async(q,n)=>{await stopLocked(q,id,n,'provider_unknown');return true;});
   if(!hit)return 'lease_lost';
   return stopCycle(tx,job,provider,clock,policy);
  }
  const leaveAttempts=new Set(left.filter((a):a is string=>a!==null));
  let observation:ProviderRoom|null=null;try{observation=await bounded(()=>provider.inspectRoom(id));}catch{}
  const decision=await fenced(tx,job,clock,async(q,n,paused)=>{
   const r=await getRoom(q);
   if(!r||r.id!==id){await release(q,n,false);return 'unavailable' as const;}
   const c=await getControl(q,id),rows=await admissions(q,id);
   let reason:Reason|undefined;
   if(r.status==='stopping'||paused)reason=c.stop_reason??'requested';
   else if(dateMs(r.deadline_at)<=n)reason='deadline';
   else if(!policy||provider.isolation!=='verified-fixture'||c.phase!=='open'||!verifiedRoom(observation,rows,leaveAttempts))reason='provider_unknown';
   else{
    for(const participantId of leaveAttempts){
     await q('update go_live_participant_leave_intents set confirmed_at=$3 where room_id=$1 and participant_id=$2 and confirmed_at is null',[id,participantId,iso(n)]);
    }
    const fresh=await admissions(q,id);
    if(!await roomAuthorized(q,r,fresh,n))reason='authorization';
   }
   if(!reason&&n-dateMs(c.created_at)>=HOST_JOIN_GRACE_MS&&!observation!.participants.some(p=>rows.some(a=>a.role==='host'&&a.id===p.identity)))reason='host_absent';
   if(reason){await stopLocked(q,id,n,reason);return 'stop' as const;}
   await q("update go_live_rooms set status='running' where id=$1 and status='reserved'",[id]);
   await q('delete from go_live_connected_presence where room_id=$1',[id]);
   for(const p of observation!.participants)await q('insert into go_live_connected_presence(room_id,participant_id,confirmed_at,has_media) values($1,$2,$3,$4)',[id,p.identity,iso(n),p.hasMedia===true]);
   await release(q,n,true,dateMs(r.deadline_at));return 'healthy' as const;
  });
  if(!decision)return 'lease_lost';
  if(decision!=='stop')return decision;
 }
 return stopCycle(tx,job,provider,clock,policy);
}

async function stopCycle(tx:LiveTransaction,job:Job,provider:LiveWatchdogProvider,clock:()=>Date,policy:boolean){
 const id=job.room!.id;
 const target=await fenced(tx,job,clock,async(q,n)=>{
  const r=await getRoom(q);
  if(!r||r.id!==id||r.status!=='stopping')return null;
  const rows=await admissions(q,id);
  const already=await q<{participant_id:string}>('select participant_id from go_live_provider_revocations where room_id=$1 and confirmed_at>$2',[id,iso(n-30_000)]);
  const confirmed=new Set(already.map(r=>r.participant_id));
  return {at:iso(n),ids:rows.map(a=>a.id).filter(a=>isLiveId(a)&&!confirmed.has(a)).slice(0,LIVE_PILOT.maxParticipants)};
 });
 if(!target)return 'lease_lost';
 // Remove all exact admitted identities (including disconnected participants).
 // Parallel bounded calls, then delete entire room even after partial failure.
 // A request timeout must not prevent promptly attempting room-wide deletion.
 const cutoff=new Date(new Date(target.at).getTime()+1000);
 const removed=await Promise.all(target.ids.map(async participantId=>{
  try{await bounded(()=>provider.revokeParticipant(id,participantId,cutoff));return participantId;}catch{return null;}
 }));
 const canDelete=await fenced(tx,job,clock,async(q,n)=>{
  for(const participantId of removed)if(participantId)await q(`insert into go_live_provider_revocations(room_id,participant_id,confirmed_at) values($1,$2,$3) on conflict(room_id,participant_id) do update set confirmed_at=excluded.confirmed_at`,[id,participantId,iso(n)]);
  return true;
 });
 if(!canDelete)return 'lease_lost';
 try{await bounded(()=>provider.deleteRoom(id));}catch{}
 let absent=false;try{absent=await bounded(()=>provider.inspectRoom(id))===null;}catch{}
 return (await fenced(tx,job,clock,async(q,n)=>{
  const r=await getRoom(q),c=await getControl(q,id);
  // Create timeout/crash is ambiguous: a late create might still arrive. A
  // successful list returning no room does not resolve that uncertainty.
  if(!r||r.id!==id||r.status!=='stopping'||!absent||!policy||provider.isolation!=='verified-fixture'||c.phase==='creating'){
   await q('update go_live_room_control set retry_after=$2 where room_id=$1',[id,iso(n+LIVE_WORKER_RETRY_MS)]);
   await release(q,n,false);return 'stopping';
  }
  // Verified project denies automatic room creation; tokens have no roomCreate
  // grant. A room confirmed absent cannot be re-created by old join tokens.
  // Name is immutable and the worker never creates it again. Individual
  // revocation RPCs may fail after deletion; absence+verified isolation
  // resolves all identities. Never claim individual RPC success from absence.
  await q("update go_live_rooms set status='closed',host_id=null,host_session_id=null,creator_generation=null,topic='Closed live room' where id=$1 and status='stopping'",[id]);
  await q('delete from go_live_admissions where room_id=$1',[id]);
  await q('delete from go_live_guest_grant where room_id=$1',[id]);
  await q('delete from go_live_provider_revocations where room_id=$1',[id]);
  await retireClosedLiveDiscussionLocked(q);
  await q("update go_live_room_control set phase='closed',create_attempt_id=null,created_at=null,retry_after=null,close_verified_at=$2 where room_id=$1",[id,iso(n)]);
  // No admission until a NEW independent healthy poll.
  await release(q,n,false);return 'closed';
 }))??'lease_lost';
}

/**
 * Supervised, separately hosted worker loop. Do not call from a route or client
 * timer. No daemon or credentials are configured by this draft. Supervisor
 * restarts on error; lease/heartbeat survives termination and blocks admission.
 * A normal shutdown durably requests stop and attempts one fenced cleanup.
 */
export async function runLiveWatchdogLoop(input:{transaction:LiveTransaction;provider:LiveWatchdogProvider;workerId:string;signal:AbortSignal;clock?:()=>Date;onResult?:(result:Awaited<ReturnType<typeof runLiveWatchdogCycle>>)=>void}){
 const clock=input.clock??(()=>new Date());
 const wait=()=>new Promise<void>(resolve=>{
  if(input.signal.aborted){resolve();return;}
  let timer:ReturnType<typeof setTimeout>;
  const done=()=>{clearTimeout(timer);input.signal.removeEventListener('abort',done);resolve();};
  input.signal.addEventListener('abort',done,{once:true});timer=setTimeout(done,1000);
 });
 try{
  while(!input.signal.aborted){
   const result=await runLiveWatchdogCycle(input);
   input.onResult?.(result);
   await wait();
  }
 }finally{
  const hadRoom=await input.transaction(async q=>{
   await gate(q);const now=clockMs(clock),r=await getRoom(q);
   if(r)await stopLocked(q,r.id,now,'worker_stale');
   else await q('update go_live_worker_lease set healthy_until=null,verified_policy=false where singleton=true');
   return !!r;
  });
  // Best effort: failures/unknown outcomes retain the stopping slot for the
  // next supervisor run. Never convert shutdown into a false closed result.
  if(hadRoom){
   try{await runLiveWatchdogCycle(input);}catch{}
   await input.transaction(async q=>{await gate(q);await q('update go_live_worker_lease set healthy_until=null,verified_policy=false where singleton=true');});
  }
 }
}
