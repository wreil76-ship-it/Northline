// Owner-only legal safeguarding registry. Metadata, never evidence bytes/body.
import { sql, sqlOne, withTransaction, type SqlQuery } from "./db";
import { deleteUploadStrict } from "./uploads";
import { attemptRemotePurge, remotePurgeVerified } from "./podcast-remote-lifecycle";

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
export const validHoldRef = (value: unknown): value is string => typeof value === "string" && UUID.test(value);
const text = (value:unknown): string | null => typeof value==="string" && value.trim().length>=3 && value.trim().length<=240 &&
  !/[\u0000-\u001f\u007f]|https?:\/\//i.test(value) ? value.trim() : null;
function date(value:unknown): string|null {
  if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
  const parsed=new Date(value+"T00:00:00Z");
  if(!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==value||value<=new Date().toISOString().slice(0,10))return null;
  return value;
}
type Case = {id:string;report_ref:string;target_type:string;report_id:string|null;post_id:string|null;message_id:string|null;live_message_id?:string|null;review_on:string;revision_id:string|null;state:string;authority:string;rationale:string;lawful_until:string;created_at:string;updated_at:string;released_at:string|null};
type Report = {id:string;target_type:string;target_post_id:string|null;message_id:string|null;category:string;status:string;reporter_id:string|null;target_user_id:string|null;community_gif_media_id?:string|null;community_gif_post_id?:string|null;podcast_media_id?:string|null};
type Outcome = {status:number;error?:string;caseId?:string;state?:string;remoteMediaPurgePending?:boolean};
const fail=(status:number,error:string):Outcome=>({status,error});
export async function lockChildSafetyHoldGate(query:SqlQuery) {
  await query("select id from child_safety_hold_gate where id=1 for update");
}
async function event(query:SqlQuery,id:string,actor:string,action:string,until:string,review:string,authority:string,rationale:string,early:string|null=null){
  await query("insert into child_safety_hold_events(hold_id,actor_ref,action,lawful_until,review_on,authority,rationale,early_release_basis) values($1,$2,$3,$4,$5,$6,$7,$8)",[id,actor,action,until,review,authority,rationale,early]);
}
const summarySql=`select id,report_ref as "reportRef",target_type as "targetType",state,evidence_version as "evidenceVersion",(select count(*)::int from child_safety_hold_media where hold_id=child_safety_holds.id) as "selectedMediaCount", review_on::text as "reviewOn",
 lawful_until::text as "lawfulUntil",authority,rationale,created_at as "createdAt",updated_at as "updatedAt",released_at as "releasedAt",
 (state='active' and review_on<=current_date) as "reviewDue"
 from child_safety_holds`;
export async function holdSummaries() {
  return sql(`${summarySql} order by (state='active' and review_on<=current_date) desc,updated_at desc limit 100`);
}
export async function holdEvents(caseId:string){
  if(!validHoldRef(caseId))return null;
  const selected=await sqlOne(`${summarySql} where id=$1`,[caseId]);if(!selected)return null;
  const events=await sql(`select action,lawful_until::text as "lawfulUntil",review_on::text as "reviewOn",early_release_basis as "earlyReleaseBasis",authority,rationale,created_at as "createdAt" from child_safety_hold_events where hold_id=$1 order by created_at asc,id limit 100`,[caseId]);
  return {selected,events};
}
export async function holdCandidate(ref:string){
  if(!validHoldRef(ref))return null;
  const existing=await sqlOne(`${summarySql} where report_ref=$1`,[ref]);
  if(existing)return {existing};
  const report=await sqlOne<Report>("select id,target_type,target_post_id,message_id,category,status,reporter_id,target_user_id,community_gif_media_id,community_gif_post_id,podcast_media_id from reports where id=$1 and category='child_safety'",[ref]);
  if(!report||!["open","reviewing"].includes(report.status))return null;
  const live=await sqlOne<{target_kind:string;message_id:string|null}>("select target_kind,message_id from go_live_report_links where report_id=$1",[ref]);
  if(live){const selected=live.message_id?await sqlOne("select id from go_live_chat_messages where id=$1 and safety_quarantined",[live.message_id]):null;return {reportRef:ref,targetType:live.target_kind==="message"?"go_live_message":"go_live_publisher",available:live.target_kind==="publisher"||Boolean(selected),attachments:[]};}
  if(report.target_type==="post"){
    if(!report.target_post_id)return {reportRef:ref,targetType:report.target_type,available:false,attachments:[]};
    const post=await sqlOne<{id:string}>("select id from posts where id=$1 and not safety_quarantined",[report.target_post_id]);
    if(!post)return {reportRef:ref,targetType:report.target_type,available:false,attachments:[]};
    // IDs, MIME and position only. No media read, thumbnail, URL, body, account or report details.
    const attachments=await sql(`select id,mime,min(position) as position from (
      select m.id,m.mime,1 as position from posts p join media m on m.id=p.media_id
        where p.id=$1 and m.owner_id=p.author_id and not m.safety_quarantined
      union all select m.id,m.mime,pp.position from post_photos pp join posts p on p.id=pp.post_id
        join media m on m.id=pp.media_id where pp.post_id=$1 and m.owner_id=p.author_id and not m.safety_quarantined
      ) choices group by id,mime order by position,id`,[report.target_post_id]);
    return {reportRef:ref,targetType:report.target_type,available:true,attachments};
  }
  if(report.target_type==="community_gif"){
    const attachments=report.community_gif_media_id?await sql("select m.id,m.mime,1 as position from media m join community_gifs g on g.media_id=m.id where m.id=$1 and m.community_gif and not m.safety_quarantined and g.safety_reported",[report.community_gif_media_id]):[];
    return {reportRef:ref,targetType:report.target_type,available:attachments.length===1,attachments};
  }
  if(report.target_type==="podcast_episode"){
    const attachments=report.podcast_media_id?await sql("select m.id,m.mime,1 as position from media m join podcast_episodes e on e.media_id=m.id where m.id=$1 and m.podcast_audio and not m.safety_quarantined and e.safety_reported",[report.podcast_media_id]):[];
    return {reportRef:ref,targetType:report.target_type,available:attachments.length===1,attachments};
  }
  if(report.target_type==="message"){
    const exists=report.message_id?await sqlOne("select id from direct_messages where id=$1 and not safety_quarantined",[report.message_id]):null;
    return {reportRef:ref,targetType:report.target_type,available:Boolean(exists),attachments:[]};
  }
  // A profile report records no historical media ID; never infer a current avatar.
  return {reportRef:ref,targetType:report.target_type,available:report.target_type==="profile",attachments:[]};
}
export async function createHold(actor:string,input:Record<string,unknown>):Promise<Outcome>{
  const authority=text(input.authority),rationale=text(input.rationale),until=date(input.lawfulUntil);
  const selected=input.mediaIds,review=date(input.reviewOn);
  if(input.confirmed!==true||!validHoldRef(input.reportId)||!authority||!rationale||!until||
     !review||review>until||!Array.isArray(selected)||selected.length>4||!selected.every(validHoldRef)||new Set(selected.map(id=>id.toLowerCase())).size!==selected.length)return fail(400,"Explicit report, selected attachments (up to four), authority, reason, and future review and lawful-until dates are required.");
  return withTransaction(async query=>{
    await lockChildSafetyHoldGate(query);
    const [prior]=await query("select id from child_safety_holds where report_ref=$1",[input.reportId]);
    if(prior)return fail(409,"A safeguarding case already exists for this report.");
    const [report]=await query<Report>("select id,target_type,target_post_id,message_id,category,status,reporter_id,target_user_id,community_gif_media_id,community_gif_post_id,podcast_media_id from reports where id=$1 for update",[input.reportId]);
    if(!report||report.category!=="child_safety"||!["open","reviewing"].includes(report.status))return fail(404,"Case unavailable.");
    const [live]=await query<{target_kind:string;message_id:string|null}>("select target_kind,message_id from go_live_report_links where report_id=$1 for update",[report.id]);
    let holdTarget=report.target_type;let liveMessageId:string|null=null,postId:string|null=null,messageId:string|null=null; const attachments:{id:string;mime:string;position:number}[]=[]; let revisionId:string|null=null,evidenceVersion='not_applicable'; const attribution:Record<string,unknown>={reporterId:report.reporter_id,targetUserId:report.target_user_id};
    if(live){
      if(selected.length!==0)return fail(400,"Live cases contain no eligible media or recording.");
      holdTarget=live.target_kind==="message"?"go_live_message":"go_live_publisher";
      if(live.target_kind==="message"){
        const [message]=live.message_id?await query<{id:string;author_id:string|null}>("select id,author_id from go_live_chat_messages where id=$1 and safety_quarantined for update",[live.message_id]):[];
        if(!message)return fail(409,"The selected live message is no longer available.");
        if((await query("select id from child_safety_holds where live_message_id=$1 and state='active'",[message.id])).length)return fail(409,"This exact message already has an active lawful hold.");
        liveMessageId=message.id;evidenceVersion="report_time_current";Object.assign(attribution,{authorId:message.author_id});
      }
    }else if(report.target_type==="post"){
      const [post]=report.target_post_id?await query<{id:string;author_id:string;media_id:string|null;reply_to_id:string|null;quote_of_id:string|null}>("select id,author_id,media_id,reply_to_id,quote_of_id from posts where id=$1 and not safety_quarantined for update",[report.target_post_id]):[];
      if(!post)return fail(409,"The selected reported post is no longer available.");
      postId=post.id;
      const [version]=await query<{current:boolean}>("select p.edited_at is null or p.edited_at<=r.created_at as current from posts p join reports r on r.id=$2 where p.id=$1",[postId,report.id]);
      evidenceVersion=version?.current?"report_time_current":"version_unavailable";
      if(!version?.current){
        const [revision]=await query<{id:string}>(`select h.id::text as id from post_edit_history h join reports r on r.id=$2
          where h.post_id=$1 and h.replaced_at>=r.created_at order by h.replaced_at,h.id limit 1 for update of h`,[postId,report.id]);
        if(revision){revisionId=revision.id;evidenceVersion="report_time_revision";}
      }
      Object.assign(attribution,{authorId:post.author_id,parentId:post.reply_to_id,quoteId:post.quote_of_id});
      for(const selectedId of [...selected].sort()){
        const [m]=await query<{id:string;mime:string;position:number}>(`select m.id,m.mime,case when m.id=$3 then 1 else (select position from post_photos where post_id=$4 and media_id=m.id) end as position from media m where m.id=$1 and m.owner_id=$2 and not m.safety_quarantined
          and ($1=$3 or exists(select 1 from post_photos pp where pp.post_id=$4 and pp.media_id=$1)) for update`,[selectedId,post.author_id,post.media_id,post.id]);
        if(!m)return fail(409,"Selected attachment is unavailable or not part of this reported post.");
        attachments.push(m);
      }
    }else if(report.target_type==="community_gif"){
      if(selected.length!==1||selected[0]!==report.community_gif_media_id)return fail(400,"Select the exact reported GIF asset.");
      const [m]=await query<{id:string;mime:string;owner_id:string}>(`select m.id,m.mime,m.owner_id from media m join community_gifs g on g.media_id=m.id where m.id=$1 and m.community_gif and not m.safety_quarantined and g.safety_reported for update of m,g`,[selected[0]]);
      if(!m)return fail(409,"The selected GIF is no longer available.");
      Object.assign(attribution,{contributorId:m.owner_id,contextPostId:report.community_gif_post_id??null});attachments.push({id:m.id,mime:m.mime,position:1});
    }else if(report.target_type==="podcast_episode"){
      if(selected.length!==1||selected[0]!==report.podcast_media_id)return fail(400,"Select the exact reported recording.");
      const [m]=await query<{id:string;mime:string;owner_id:string}>("select m.id,m.mime,m.owner_id from media m join podcast_episodes e on e.media_id=m.id where m.id=$1 and m.podcast_audio and not m.safety_quarantined and e.safety_reported for update of m,e",[selected[0]]);
      if(!m)return fail(409,"The selected recording is no longer available.");
      Object.assign(attribution,{creatorId:m.owner_id});attachments.push({id:m.id,mime:m.mime,position:1});
    }else if(report.target_type==="message"){
      if(selected.length!==0)return fail(400,"This message has no eligible attachment.");
      const [m]=report.message_id?await query<{id:string;sender_id:string;recipient_id:string}>("select id,sender_id,recipient_id from direct_messages where id=$1 and not safety_quarantined for update",[report.message_id]):[];
      if(!m)return fail(409,"Selected reported message is no longer available.");
      messageId=m.id;Object.assign(attribution,{senderId:m.sender_id,recipientId:m.recipient_id});
    }else if(report.target_type!=="profile"||selected.length!==0)return fail(400,"Profile cases retain report metadata only.");
    const [held]=await query<{id:string}>(`insert into child_safety_holds(report_ref,target_type,report_id,post_id,message_id,attribution,authority,rationale,lawful_until,review_on,revision_id,evidence_version,live_message_id)
     values($1,$2,$1,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12) returning id`,[report.id,holdTarget,postId,messageId,JSON.stringify(attribution),authority,rationale,until,review,revisionId,evidenceVersion,liveMessageId]);
    if(postId)await query("update posts set safety_quarantined=true,hidden=true,removed=true,reply_to_id=null,community_gif_id=null where id=$1",[postId]);
    if(postId)await query("update users set pinned_post_id=null where pinned_post_id=$1",[postId]);
    if(messageId)await query("update direct_messages set safety_quarantined=true,unread=false where id=$1",[messageId]);
    for(const item of attachments){
      const mediaId=item.id;
      await query("insert into child_safety_hold_media(hold_id,media_id,mime,original_position) values($1,$2,$3,$4)",[held.id,mediaId,item.mime,item.position]);
      await query("update media set safety_quarantined=true where id=$1",[mediaId]);
      await query("update users set avatar_id=null where avatar_id=$1",[mediaId]);
      // Remove non-evidentiary listing metadata and every reuse reference. The one selected media row remains held.
      if(report.target_type==="community_gif")await query("delete from community_gifs where media_id=$1",[mediaId]);
      if(report.target_type==="podcast_episode")await query("delete from podcast_episodes where media_id=$1",[mediaId]);
    }
    await query("update reports set status='reviewing' where id=$1",[report.id]);
    await event(query,held.id,actor,"create",until,review,authority,rationale);
    return {status:201,caseId:held.id,state:"active"};
  });
}
export async function extendHold(actor:string,input:Record<string,unknown>):Promise<Outcome>{
  const authority=text(input.authority),rationale=text(input.rationale),until=date(input.lawfulUntil),review=date(input.reviewOn);
  if(input.confirmed!==true||!validHoldRef(input.caseId)||!authority||!rationale||!until||!review||review>until)return fail(400,"Confirmed authority, reason and future date required.");
  return withTransaction(async query=>{
    await lockChildSafetyHoldGate(query);
    const [row]=await query<Case>("select *,lawful_until::text as lawful_until,review_on::text as review_on from child_safety_holds where id=$1 for update",[input.caseId]);
    if(!row||row.state!=="active")return fail(404,"Active case unavailable.");
    if(until<=row.lawful_until)return fail(400,"An extension must be later than the existing lawful date.");
    await query("update child_safety_holds set authority=$2,rationale=$3,lawful_until=$4,review_on=$5,updated_at=now() where id=$1",[row.id,authority,rationale,until,review]);
    await event(query,row.id,actor,"extend",until,review,authority,rationale);return {status:200,caseId:row.id,state:"active"};
  });
}
async function finishFilePurge(id:string,actor:string):Promise<Outcome>{
  const row=await sqlOne<Case>("select *,lawful_until::text as lawful_until,review_on::text as review_on from child_safety_holds where id=$1 and state='purge_pending'",[id]);
  if(!row)return fail(404,"Pending disposition unavailable.");
  const pending=await sql<{id:string;purge_ref:string;purge_kind:"local_upload"|"podcast_remote"}>("select id,purge_ref,purge_kind from child_safety_hold_media where hold_id=$1 and state='purge_pending'",[id]);
  for(const item of pending){
    if(item.purge_kind==="podcast_remote"){
      // Purge only this exact retired object; a worker outage, denial or lost
      // response is not evidence of physical removal. Retain the pending case.
      if(!await attemptRemotePurge(item.purge_ref)||!await remotePurgeVerified(item.purge_ref))continue;
    }else{try{await deleteUploadStrict(item.purge_ref);}catch{continue;}}
    await sql("update child_safety_hold_media set state='released',purge_ref=null where id=$1 and state='purge_pending'",[item.id]);
  }
  return withTransaction(async query=>{
    await lockChildSafetyHoldGate(query);
    const [current]=await query<Case>("select *,lawful_until::text as lawful_until,review_on::text as review_on from child_safety_holds where id=$1 and state='purge_pending' for update",[id]);
    if(!current)return fail(404,"Pending disposition unavailable.");
    const [remaining]=await query("select id from child_safety_hold_media where hold_id=$1 and state='purge_pending' limit 1",[id]);
    if(remaining)return {status:503,error:"Existing file removal pending. Retry the authorized disposition; no content is accessible.",caseId:id,state:"purge_pending"};
    await query("update child_safety_holds set state='released',released_at=now(),updated_at=now() where id=$1",[id]);
    await query("update reports set outcome='Safety case closed' where id=$1 and outcome='Safety disposition authorized; remote recording removal pending'",[current.report_ref]);
    await event(query,id,actor,"purge_complete",current.lawful_until,current.review_on,current.authority,current.rationale);
    return {status:200,caseId:id,state:"released"};
  });
}
export async function disposeHold(actor:string,input:Record<string,unknown>):Promise<Outcome>{
  const authority=text(input.authority),rationale=text(input.rationale);
  if(input.confirmed!==true||!validHoldRef(input.caseId)||!authority||!rationale)return fail(400,"Confirm explicit lawful disposition with authority and reason.");
  const result=await withTransaction(async query=>{
    await lockChildSafetyHoldGate(query);
    const [row]=await query<Case>("select *,lawful_until::text as lawful_until,review_on::text as review_on from child_safety_holds where id=$1 for update",[input.caseId]);
    if(!row||row.state!=="active")return fail(404,"Active case unavailable.");
    const early=text(input.earlyReleaseBasis);
    if(row.lawful_until>=new Date().toISOString().slice(0,10)&&!early)return fail(400,"Verified legal authority expressly permitting early release is required.");
    const attachments=await query<{id:string;media_id:string;mime:string;podcast_remote_object_id:string|null}>(`select h.id,h.media_id,h.mime,m.podcast_remote_object_id
      from child_safety_hold_media h join media m on m.id=h.media_id where h.hold_id=$1 and h.state='active' for update of h,m`,[row.id]);
    const dbOnly=(item:typeof attachments[number])=>!item.podcast_remote_object_id&&(item.mime==="video/mp4"||item.mime==="audio/mpeg");
    const fileRef=attachments.some(item=>!dbOnly(item)),remoteRef=attachments.some(item=>Boolean(item.podcast_remote_object_id));
    for(const item of attachments)await query("update child_safety_hold_media set media_id=null,state=$2,purge_ref=$3,purge_kind=$4 where id=$1",
      [item.id,dbOnly(item)?"released":"purge_pending",dbOnly(item)?null:item.podcast_remote_object_id??item.media_id,item.podcast_remote_object_id?"podcast_remote":"local_upload"]);
    // Drop the RESTRICT references in the same transaction as removing selected evidence.
    // A failed disposition rolls all changes back. No public content is restored.
    await query(`update child_safety_holds set state=$2,report_id=null,post_id=null,message_id=null,live_message_id=null,revision_id=null,attribution=null,
      authority=$3,rationale=$4,updated_at=now(),released_at=case when $2='released' then now() else null end where id=$1`,
      [row.id,fileRef?"purge_pending":"released",authority,rationale]);
    if(row.live_message_id){
      // No copied text. Release selected RESTRICT ref, erase exact original and
      // anonymize every linked reference to this removed message.
      await query("update reports r set target_user_id=null,details='',moderator_note=null where exists(select 1 from go_live_report_links l where l.report_id=r.id and l.message_id=$1)",[row.live_message_id]);
      await query("update go_live_report_links set message_id=null,room_id=null,target_key=gen_random_uuid() where message_id=$1",[row.live_message_id]);
      if(!(await query("delete from go_live_chat_messages where id=$1 and safety_quarantined returning id",[row.live_message_id])).length)throw Error("Held live text disposition unavailable");
    }
    if(row.target_type==="go_live_publisher")await query("update go_live_report_links set room_id=null,target_key=gen_random_uuid() where report_id=$1",[row.report_id]);
    if(row.message_id){
      // Other ordinary report records might contain this same selected DM from earlier.
      await query("update reports set message_evidence=null,details='',moderator_note=null where message_id=$1",[row.message_id]);
      await query("delete from direct_messages where id=$1 and safety_quarantined",[row.message_id]);
    }
    if(row.post_id){
      // The removed tombstone keeps ordinary peer replies in place if the author still exists.
      // The selected raw body and related edit versions are no longer retained after disposition.
      await query("update reports set details='',moderator_note=null where target_post_id=$1",[row.post_id]);
      await query("delete from post_edit_history where post_id=$1",[row.post_id]);
      await query("delete from post_photos where post_id=$1 and media_id=any($2::uuid[])",[row.post_id,attachments.map(item=>item.media_id)]);
      await query("update posts set body='',media_id=case when media_id=any($2::uuid[]) then null else media_id end,giphy_id=null,quote_of_id=null,pii_flags='{}' where id=$1 and safety_quarantined",[row.post_id,attachments.map(item=>item.media_id)]);
      await query("delete from posts where id=$1 and safety_quarantined and author_id is null",[row.post_id]);
    }
    for(const item of attachments)await query("delete from media where id=$1 and safety_quarantined",[item.media_id]);
    await query(`update reports set message_evidence=null,details='',target_post_id=null,message_id=null,target_user_id=null,community_gif_post_id=null,
      status='resolved',outcome=$2,moderator_note=null,resolved_at=now() where id=$1`,[row.report_id,remoteRef?"Safety disposition authorized; remote recording removal pending":"Safety case closed"]);
    await query("delete from reports where id=$1 and reporter_id is null",[row.report_id]);
    await event(query,row.id,actor,"disposition",row.lawful_until,row.review_on,authority,rationale,early);
    return {status:200,caseId:row.id,state:fileRef?"purge_pending":"released"};
  });
  if(result.state==="purge_pending"&&result.caseId)return finishFilePurge(result.caseId,actor);
  return result;
}
export async function retryHoldPurge(actor:string,input:Record<string,unknown>):Promise<Outcome>{
  if(!validHoldRef(input.caseId)||input.confirmed!==true)return fail(400,"Confirm retry of an already authorized disposition.");
  const result=await withTransaction(async query=>{
    await lockChildSafetyHoldGate(query);
    const [row]=await query<Case>("select *,lawful_until::text as lawful_until,review_on::text as review_on from child_safety_holds where id=$1 and state='purge_pending' for update",[input.caseId]);
    if(!row)return fail(404,"Pending disposition unavailable.");
    await event(query,row.id,actor,"purge_retry",row.lawful_until,row.review_on,row.authority,row.rationale);
    return {status:200,caseId:row.id,state:"purge_pending"};
  });
  return result.caseId?finishFilePurge(result.caseId,actor):result;
}

export async function dismissWithoutHold(actor:string,input:Record<string,unknown>):Promise<Outcome>{
  const reason=text(input.rationale);
  if(input.confirmed!==true||!validHoldRef(input.reportId)||!reason)return fail(400,"Confirm documented reason no lawful hold is required.");
  let remoteObject:string|null=null;
  const result=await withTransaction(async query=>{
    await lockChildSafetyHoldGate(query);
    const [report]=await query<{id:string;community_gif_media_id:string|null;podcast_media_id:string|null}>("select id,community_gif_media_id,podcast_media_id from reports where id=$1 and category='child_safety' and status in ('open','reviewing') for update",[input.reportId]);
    if(!report)return fail(404,"Case unavailable.");
    const [live]=await query<{target_kind:string;message_id:string|null}>("select target_kind,message_id from go_live_report_links where report_id=$1 for update",[report.id]);
    const [held]=await query("select id from child_safety_holds where report_ref=$1",[input.reportId]);
    if(held)return fail(409,"A safeguarding case exists; use its lawful disposition process.");
    if(live?.message_id){
      if(!(await query("select id from go_live_chat_messages where id=$1 and safety_quarantined for update",[live.message_id])).length)return fail(409,"Selected live evidence is unavailable.");
      if((await query("select id from child_safety_holds where live_message_id=$1 and state='active'",[live.message_id])).length)return fail(409,"The exact live message is already lawfully held under another case.");
      await query("update reports r set target_user_id=null,details='',moderator_note=null where exists(select 1 from go_live_report_links l where l.report_id=r.id and l.message_id=$1)",[live.message_id]);
      await query("update go_live_report_links set message_id=null,room_id=null,target_key=gen_random_uuid() where message_id=$1",[live.message_id]);
      if(!(await query("delete from go_live_chat_messages where id=$1 and safety_quarantined returning id",[live.message_id])).length)throw Error("Live text deletion unavailable");
    }else if(live)await query("update go_live_report_links set room_id=null,target_key=gen_random_uuid() where report_id=$1",[report.id]);
    // A dismissal without lawful hold never republishes a referred GIF. Delete only the selected unavailable asset.
    if(report.community_gif_media_id)await query("delete from media where id=$1 and community_gif and not safety_quarantined and exists(select 1 from community_gifs g where g.media_id=media.id and g.safety_reported)",[report.community_gif_media_id]);
    if(report.podcast_media_id){
      const [removed]=await query<{podcast_remote_object_id:string|null}>("delete from media where id=$1 and podcast_audio and not safety_quarantined and exists(select 1 from podcast_episodes e where e.media_id=media.id and e.safety_reported) returning podcast_remote_object_id",[report.podcast_media_id]);
      remoteObject=removed?.podcast_remote_object_id??null;
    }
    await query("insert into child_safety_no_hold_decisions(report_ref,actor_ref,reason) values($1,$2,$3)",[input.reportId,actor,reason]);
    await query("update reports set status='resolved',outcome='Safety report reviewed; no hold required',details='',moderator_note=null,resolved_at=now() where id=$1",[input.reportId]);
    await query("delete from reports where id=$1 and (target_type in ('community_gif','podcast_episode') or exists(select 1 from go_live_report_links l where l.report_id=reports.id)) and reporter_id is null",[input.reportId]);
    return {status:200,state:"dismissed"};
  });
  if(result.status===200&&remoteObject&&!await attemptRemotePurge(remoteObject))return {...result,remoteMediaPurgePending:true};
  return result;
}
