// Owner-only legal safeguarding registry. Metadata, never evidence bytes/body.
import { sql, sqlOne, withTransaction, type SqlQuery } from "./db";
import { deleteUploadStrict } from "./uploads";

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
type Case = {id:string;report_ref:string;target_type:string;report_id:string|null;post_id:string|null;message_id:string|null;media_id:string|null;media_mime:string|null;purge_media_ref:string|null;state:string;authority:string;rationale:string;lawful_until:string;created_at:string;updated_at:string;released_at:string|null};
type Report = {id:string;target_type:string;target_post_id:string|null;message_id:string|null;category:string;status:string};
type Outcome = {status:number;error?:string;caseId?:string;state?:string};
const fail=(status:number,error:string):Outcome=>({status,error});
export async function lockChildSafetyHoldGate(query:SqlQuery) {
  await query("select id from child_safety_hold_gate where id=1 for update");
}
async function event(query:SqlQuery,id:string,actor:string,action:string,until:string,authority:string,rationale:string){
  await query("insert into child_safety_hold_events(hold_id,actor_ref,action,lawful_until,authority,rationale) values($1,$2,$3,$4,$5,$6)",[id,actor,action,until,authority,rationale]);
}
const summarySql=`select id,report_ref as "reportRef",target_type as "targetType",state,media_mime as "selectedMediaKind",
 lawful_until::text as "lawfulUntil",authority,rationale,created_at as "createdAt",updated_at as "updatedAt",released_at as "releasedAt",
 (state='active' and lawful_until<=current_date) as "reviewDue"
 from child_safety_holds`;
export async function holdSummaries() {
  return sql(`${summarySql} order by (state='active' and lawful_until<=current_date) desc,updated_at desc limit 100`);
}
export async function holdEvents(caseId:string){
  if(!validHoldRef(caseId))return null;
  const selected=await sqlOne(`${summarySql} where id=$1`,[caseId]);if(!selected)return null;
  const events=await sql(`select action,lawful_until::text as "lawfulUntil",authority,rationale,created_at as "createdAt" from child_safety_hold_events where hold_id=$1 order by created_at asc,id limit 100`,[caseId]);
  return {selected,events};
}
export async function holdCandidate(ref:string){
  if(!validHoldRef(ref))return null;
  const existing=await sqlOne(`${summarySql} where report_ref=$1`,[ref]);
  if(existing)return {existing};
  const report=await sqlOne<Report>("select id,target_type,target_post_id,message_id,category,status from reports where id=$1 and category='child_safety'",[ref]);
  if(!report||!["open","reviewing"].includes(report.status))return null;
  if(report.target_type==="post"){
    if(!report.target_post_id)return {reportRef:ref,targetType:report.target_type,available:false,attachments:[]};
    const post=await sqlOne<{id:string}>("select id from posts where id=$1 and not safety_quarantined",[report.target_post_id]);
    if(!post)return {reportRef:ref,targetType:report.target_type,available:false,attachments:[]};
    // IDs, MIME and position only. No media read, thumbnail, URL, body, account or report details.
    const attachments=await sql(`select id,mime,min(position) as position from (
      select m.id,m.mime,0 as position from posts p join media m on m.id=p.media_id
        where p.id=$1 and m.owner_id=p.author_id and not m.safety_quarantined
      union all select m.id,m.mime,pp.position from post_photos pp join posts p on p.id=pp.post_id
        join media m on m.id=pp.media_id where pp.post_id=$1 and m.owner_id=p.author_id and not m.safety_quarantined
      ) choices group by id,mime order by position,id`,[report.target_post_id]);
    return {reportRef:ref,targetType:report.target_type,available:true,attachments};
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
  const selected=input.mediaId===null?null:input.mediaId;
  if(input.confirmed!==true||!validHoldRef(input.reportId)||!authority||!rationale||!until||
     !(selected===null||validHoldRef(selected)))return fail(400,"Explicit report, selected attachment or none, authority, reason, and future lawful-until date are required.");
  return withTransaction(async query=>{
    await lockChildSafetyHoldGate(query);
    const [prior]=await query("select id from child_safety_holds where report_ref=$1",[input.reportId]);
    if(prior)return fail(409,"A safeguarding case already exists for this report.");
    const [report]=await query<Report>("select id,target_type,target_post_id,message_id,category,status from reports where id=$1 for update",[input.reportId]);
    if(!report||report.category!=="child_safety"||!["open","reviewing"].includes(report.status))return fail(404,"Case unavailable.");
    let postId:string|null=null,messageId:string|null=null,mediaId:string|null=null,mime:string|null=null;
    if(report.target_type==="post"){
      const [post]=report.target_post_id?await query<{id:string;author_id:string;media_id:string|null}>("select id,author_id,media_id from posts where id=$1 and not safety_quarantined for update",[report.target_post_id]):[];
      if(!post)return fail(409,"The selected reported post is no longer available.");
      postId=post.id;
      if(selected!==null){
        const [m]=await query<{id:string;mime:string}>(`select m.id,m.mime from media m where m.id=$1 and m.owner_id=$2 and not m.safety_quarantined
          and ($1=$3 or exists(select 1 from post_photos pp where pp.post_id=$4 and pp.media_id=$1)) for update`,[selected,post.author_id,post.media_id,post.id]);
        if(!m)return fail(409,"Selected attachment is unavailable or not part of this reported post.");
        mediaId=m.id;mime=m.mime;
      }
    }else if(report.target_type==="message"){
      if(selected!==null)return fail(400,"This message has no eligible attachment.");
      const [m]=report.message_id?await query<{id:string}>("select id from direct_messages where id=$1 and not safety_quarantined for update",[report.message_id]):[];
      if(!m)return fail(409,"Selected reported message is no longer available.");
      messageId=m.id;
    }else if(report.target_type!=="profile"||selected!==null)return fail(400,"Profile cases retain report metadata only.");
    const [held]=await query<{id:string}>(`insert into child_safety_holds(report_ref,target_type,report_id,post_id,message_id,media_id,media_mime,authority,rationale,lawful_until)
     values($1,$2,$1,$3,$4,$5,$6,$7,$8,$9) returning id`,[report.id,report.target_type,postId,messageId,mediaId,mime,authority,rationale,until]);
    if(postId)await query("update posts set safety_quarantined=true,hidden=true,removed=true,reply_to_id=null where id=$1",[postId]);
    if(postId)await query("update users set pinned_post_id=null where pinned_post_id=$1",[postId]);
    if(messageId)await query("update direct_messages set safety_quarantined=true,unread=false where id=$1",[messageId]);
    if(mediaId){
      await query("update media set safety_quarantined=true where id=$1",[mediaId]);
      await query("update users set avatar_id=null where avatar_id=$1",[mediaId]);
    }
    await query("update reports set status='reviewing' where id=$1",[report.id]);
    await event(query,held.id,actor,"create",until,authority,rationale);
    return {status:201,caseId:held.id,state:"active"};
  });
}
export async function extendHold(actor:string,input:Record<string,unknown>):Promise<Outcome>{
  const authority=text(input.authority),rationale=text(input.rationale),until=date(input.lawfulUntil);
  if(input.confirmed!==true||!validHoldRef(input.caseId)||!authority||!rationale||!until)return fail(400,"Confirmed authority, reason and future date required.");
  return withTransaction(async query=>{
    await lockChildSafetyHoldGate(query);
    const [row]=await query<Case>("select *,lawful_until::text as lawful_until from child_safety_holds where id=$1 for update",[input.caseId]);
    if(!row||row.state!=="active")return fail(404,"Active case unavailable.");
    if(until<=row.lawful_until)return fail(400,"An extension must be later than the existing lawful date.");
    await query("update child_safety_holds set authority=$2,rationale=$3,lawful_until=$4,updated_at=now() where id=$1",[row.id,authority,rationale,until]);
    await event(query,row.id,actor,"extend",until,authority,rationale);return {status:200,caseId:row.id,state:"active"};
  });
}
async function finishFilePurge(id:string,actor:string):Promise<Outcome>{
  const row=await sqlOne<Case>("select *,lawful_until::text as lawful_until from child_safety_holds where id=$1 and state='purge_pending'",[id]);
  if(!row)return fail(404,"Pending disposition unavailable.");
  try{await deleteUploadStrict(row.purge_media_ref!);}catch{return {status:503,error:"Existing file removal is pending. Retry the authorized disposition; no content is accessible.",caseId:id,state:"purge_pending"};}
  return withTransaction(async query=>{
    await lockChildSafetyHoldGate(query);
    const [current]=await query<Case>("select *,lawful_until::text as lawful_until from child_safety_holds where id=$1 and state='purge_pending' for update",[id]);
    if(!current)return fail(404,"Pending disposition unavailable.");
    await query("update child_safety_holds set state='released',purge_media_ref=null,released_at=now(),updated_at=now() where id=$1",[id]);
    await event(query,id,actor,"purge_complete",current.lawful_until,current.authority,current.rationale);
    return {status:200,caseId:id,state:"released"};
  });
}
export async function disposeHold(actor:string,input:Record<string,unknown>):Promise<Outcome>{
  const authority=text(input.authority),rationale=text(input.rationale);
  if(input.confirmed!==true||!validHoldRef(input.caseId)||!authority||!rationale)return fail(400,"Confirm explicit lawful disposition with authority and reason.");
  const result=await withTransaction(async query=>{
    await lockChildSafetyHoldGate(query);
    const [row]=await query<Case>("select *,lawful_until::text as lawful_until from child_safety_holds where id=$1 for update",[input.caseId]);
    if(!row||row.state!=="active")return fail(404,"Active case unavailable.");
    const fileRef=row.media_id&&row.media_mime!=="video/mp4"?row.media_id:null;
    // Drop the RESTRICT references in the same transaction as removing selected evidence.
    // A failed disposition rolls all changes back. No public content is restored.
    await query(`update child_safety_holds set state=$2,report_id=null,post_id=null,message_id=null,media_id=null,purge_media_ref=$3,
      authority=$4,rationale=$5,updated_at=now(),released_at=case when $2='released' then now() else null end where id=$1`,
      [row.id,fileRef?"purge_pending":"released",fileRef,authority,rationale]);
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
      await query("delete from post_photos where post_id=$1",[row.post_id]);
      await query("update posts set body='',media_id=null,giphy_id=null,quote_of_id=null,pii_flags='{}' where id=$1 and safety_quarantined",[row.post_id]);
      await query("delete from posts where id=$1 and safety_quarantined and author_id is null",[row.post_id]);
    }
    if(row.media_id)await query("delete from media where id=$1 and safety_quarantined",[row.media_id]);
    await query(`update reports set message_evidence=null,details='',target_post_id=null,message_id=null,target_user_id=null,
      status='resolved',outcome='Safety case closed',moderator_note=null,resolved_at=now() where id=$1`,[row.report_id]);
    await query("delete from reports where id=$1 and reporter_id is null",[row.report_id]);
    await event(query,row.id,actor,"disposition",row.lawful_until,authority,rationale);
    return {status:200,caseId:row.id,state:fileRef?"purge_pending":"released"};
  });
  if(result.state==="purge_pending"&&result.caseId)return finishFilePurge(result.caseId,actor);
  return result;
}
export async function retryHoldPurge(actor:string,input:Record<string,unknown>):Promise<Outcome>{
  if(!validHoldRef(input.caseId)||input.confirmed!==true)return fail(400,"Confirm retry of an already authorized disposition.");
  const result=await withTransaction(async query=>{
    await lockChildSafetyHoldGate(query);
    const [row]=await query<Case>("select *,lawful_until::text as lawful_until from child_safety_holds where id=$1 and state='purge_pending' for update",[input.caseId]);
    if(!row)return fail(404,"Pending disposition unavailable.");
    await event(query,row.id,actor,"purge_retry",row.lawful_until,row.authority,row.rationale);
    return {status:200,caseId:row.id,state:"purge_pending"};
  });
  return result.caseId?finishFilePurge(result.caseId,actor):result;
}
