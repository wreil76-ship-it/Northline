// Disposable in-memory PGlite fixture. No live accounts, credentials, audio or workers.
// The integrated two-server fixture must separately prove real HTTP authorization,
// callback scope, purge receipt verification and user-facing status.
import assert from "node:assert/strict";
import {randomUUID,createHash} from "node:crypto";
import {readFile,readdir} from "node:fs/promises";
import {PGlite} from "@electric-sql/pglite";
const db=new PGlite(),q=async(text,params=[]) => (await db.query(text,params)).rows;
const hex=x=>createHash("sha256").update(x).digest("hex");
async function account(){
 const id=randomUUID(),sid=randomUUID(),handle="test"+id.replaceAll("-","").slice(0,12);
 await q("insert into users(id,handle,display_name,email,password_hash) values($1,$2,'Synthetic fixture',$3,'fixture-no-password')",[id,handle,handle+"@fixture.invalid"]);
 await q("insert into sessions(id,user_id,token_hash) values($1,$2,$3)",[sid,id,hex(sid)]);
 const [show]=await q("insert into podcast_shows(owner_id,title,description) values($1,'Synthetic fixture','') returning id",[id]);
 return {id,sid,show:show.id};
}
async function episode(a){
 const [e]=await q("insert into podcast_episodes(show_id,title,description) values($1,'Synthetic episode','') returning id",[a.show]);return e.id;
}
async function job(a,e,state="reserved"){
 const object=randomUUID(),digest=hex(object),ready=state==="ready"||state==="committed";
 await q(`insert into podcast_worker_jobs(object_id,episode_id,user_id,session_id,state,capability_hash,input_length,remote_length,remote_sha256,duration_ms,expires_at)
  values($1,$2,$3,$4,$5,$6,123,$7,$8,$9,now()+interval '10 minutes')`,[object,e,a.id,a.sid,state,hex("cap:"+object),ready?123:null,ready?digest:null,ready?3600000:null]);
 return {object,digest};
}
async function remote(a,{reported=false}={}){
 const e=await episode(a),j=await job(a,e,"ready");
 const [m]=await q(`insert into media(owner_id,mime,bytes,width,height,podcast_audio,podcast_remote_object_id,podcast_remote_length,podcast_remote_sha256)
  values($1,'audio/mpeg',''::bytea,1,1,true,$2,123,$3) returning id`,[a.id,j.object,j.digest]);
 await q("update podcast_episodes set media_id=$1,duration_ms=3600000,safety_reported=$2 where id=$3",[m.id,reported,e]);
 await q("update podcast_worker_jobs set state='committed' where object_id=$1",[j.object]);
 return {...j,e,m:m.id};
}
const outbox=async object=>(await q("select state,receipt from podcast_remote_purges where object_id=$1",[object]))[0];
const exists=async(table,id)=>(await q("select 1 from "+table+" where id=$1",[id])).length===1;
try{
 const files=(await readdir("migrations")).filter(x=>x.endsWith(".sql")).sort(),migration="121_podcast_remote_lifecycle.sql";
 assert.ok(files.includes(migration));
 for(const f of files.filter(x=>x<migration))await db.exec(await readFile("migrations/"+f,"utf8"));
 const old=await account(),e=await episode(old);
 const [legacy]=await q("insert into media(owner_id,mime,bytes,width,height,podcast_audio) values($1,'audio/mpeg',$2,1,1,true) returning id",[old.id,Buffer.from([0,1,2,3])]);
 await q("update podcast_episodes set media_id=$1,duration_ms=1200000 where id=$2",[legacy.id,e]);
 for(const f of files.filter(x=>x>=migration))await db.exec(await readFile("migrations/"+f,"utf8"));
 const [retained]=await q("select bytes,podcast_remote_object_id,podcast_remote_length from media where id=$1",[legacy.id]);
 assert.deepEqual(Buffer.from(retained.bytes),Buffer.from([0,1,2,3]));assert.equal(retained.podcast_remote_object_id,null);assert.equal(retained.podcast_remote_length,null);
 // Existing legacy media keeps byte cap; remote fields require exact zero bytes,
 // podcast-only shape, complete bounded immutable receipt.
 const a=await account(),x=randomUUID(),digest=hex(x);
 await assert.rejects(q("insert into media(owner_id,mime,bytes,width,height,podcast_audio,podcast_remote_object_id,podcast_remote_length,podcast_remote_sha256) values($1,'audio/mpeg',$2,1,1,true,$3,123,$4)",[a.id,Buffer.from([1]),x,digest]));
 await assert.rejects(q("insert into media(owner_id,mime,bytes,width,height,podcast_audio,podcast_remote_object_id,podcast_remote_length) values($1,'audio/mpeg',''::bytea,1,1,true,$2,123)",[a.id,x]));
 await assert.rejects(q("insert into media(owner_id,mime,bytes,width,height,podcast_audio,podcast_remote_object_id,podcast_remote_length,podcast_remote_sha256) values($1,'audio/mpeg',''::bytea,1,1,false,$2,123,$3)",[a.id,x,digest]));
 assert.equal((await q("select count(*)::int as n from podcast_remote_purges"))[0].n,0);
 // Cancel uncommitted draft and explicit failed-state queue: dedup even when
 // cascading later. Retired IDs can never re-enter storage or reservation.
 let draft=await episode(a),j=await job(a,draft);
 await q("delete from podcast_episodes where id=$1",[draft]);
 assert.equal((await outbox(j.object)).state,"pending");
 draft=await episode(a);j=await job(a,draft);
 await q("update podcast_worker_jobs set state='failed' where object_id=$1",[j.object]);
 assert.equal((await outbox(j.object)).state,"pending");
 await q("delete from podcast_episodes where id=$1",[draft]);
 assert.equal((await q("select count(*)::int as n from podcast_remote_purges where object_id=$1",[j.object]))[0].n,1);
 await assert.rejects(q("insert into media(owner_id,mime,bytes,width,height,podcast_audio,podcast_remote_object_id,podcast_remote_length,podcast_remote_sha256) values($1,'audio/mpeg',''::bytea,1,1,true,$2,123,$3)",[a.id,j.object,j.digest]));
 // Normal media deletion, show removal, account cascade, and moderator removal
 // all exercise actual DB cascades and transaction triggers, never a direct purge.
 for(const route of ["episode","show","account","moderator"]){
  const u=await account(),asset=await remote(u);
  await assert.rejects(q("update media set podcast_remote_length=124 where id=$1",[asset.m]));
  const deleteSQL=route==="episode"||route==="moderator"?"delete from media where id=$1 and podcast_audio and not safety_quarantined":route==="show"?"delete from media where id in(select media_id from podcast_episodes where show_id=$1) and not safety_quarantined":"delete from users where id=$1";
  await q(deleteSQL,[route==="account"?u.id:route==="show"?u.show:asset.m]);
  if(route==="show")await q("delete from podcast_shows where id=$1",[u.show]);
  assert.equal(await exists("media",asset.m),false);
  assert.equal((await outbox(asset.object)).state,"pending");
  assert.equal((await q("select count(*)::int as n from podcast_remote_purges where object_id=$1",[asset.object]))[0].n,1);
 }
 // No-hold decision on a reported recording removes only the exact referred
 // object, and doesn't republish it or bypass the pending deletion outbox.
 const reporter=await account(),nohold=await account(),referred=await remote(nohold,{reported:true});
 const [report]=await q("insert into reports(reporter_id,target_type,target_user_id,category,podcast_media_id) values($1,'podcast_episode',$2,'child_safety',$3) returning id",[reporter.id,nohold.id,referred.m]);
 await db.transaction(async tx=>{
  await tx.query("select id from child_safety_hold_gate where id=1 for update");
  await tx.query("delete from media where id=$1 and podcast_audio and not safety_quarantined and exists(select 1 from podcast_episodes e where e.media_id=media.id and e.safety_reported)",[referred.m]);
  await tx.query("insert into child_safety_no_hold_decisions(report_ref,actor_ref,reason) values($1,$2,'Synthetic no-hold rationale')",[report.id,reporter.id]);
  await tx.query("update reports set status='resolved' where id=$1",[report.id]);
 });
 assert.equal((await outbox(referred.object)).state,"pending");
 // Selected hold removes episode/job only while preserving the single remote
 // media row. Account deletion detaches its owner; no outbox exists yet.
 const heldUser=await account(),held=await remote(heldUser,{reported:true});
 const [r]=await q("insert into reports(reporter_id,target_type,target_user_id,category,podcast_media_id) values($1,'podcast_episode',$2,'child_safety',$3) returning id",[reporter.id,heldUser.id,held.m]);
 const [h]=await q(`insert into child_safety_holds(report_ref,target_type,report_id,authority,rationale,lawful_until,review_on,evidence_version)
  values($1,'podcast_episode',$1,'Synthetic authority','Synthetic restriction',current_date+10,current_date+5,'not_applicable') returning id`,[r.id]);
 await db.transaction(async tx=>{
  await tx.query("select id from child_safety_hold_gate where id=1 for update");
  await tx.query("insert into child_safety_hold_media(hold_id,media_id,mime,original_position) values($1,$2,'audio/mpeg',1)",[h.id,held.m]);
  await tx.query("update media set safety_quarantined=true where id=$1",[held.m]);
  await tx.query("delete from podcast_episodes where id=$1",[held.e]);
 });
 assert.equal(await exists("media",held.m),true);assert.equal(await outbox(held.object),undefined);
 await assert.rejects(q("delete from media where id=$1",[held.m]));
 await db.transaction(async tx=>{
  await tx.query("update media set owner_id=null where owner_id=$1 and safety_quarantined",[heldUser.id]);
  await tx.query("delete from users where id=$1",[heldUser.id]);
 });
 assert.equal(await exists("media",held.m),true);assert.equal(await outbox(held.object),undefined);
 // Explicit authorized disposition moves legal case to pending (not released).
 await db.transaction(async tx=>{
  await tx.query("select id from child_safety_hold_gate where id=1 for update");
  await tx.query("update child_safety_hold_media set media_id=null,state='purge_pending',purge_kind='podcast_remote',purge_ref=$2 where hold_id=$1",[h.id,held.object]);
  await tx.query("update child_safety_holds set state='purge_pending',report_id=null,attribution=null where id=$1",[h.id]);
  await tx.query("delete from media where id=$1 and safety_quarantined",[held.m]);
 });
 assert.equal((await outbox(held.object)).state,"pending");
 await assert.rejects(q("update child_safety_hold_media set state='released',purge_ref=null where hold_id=$1",[h.id]));
 await assert.rejects(q("update child_safety_holds set state='released' where id=$1",[h.id]));
 await assert.rejects(q("update podcast_remote_purges set state='purged',purged_at=now() where object_id=$1",[held.object]));
 // A synthetic authoritative receipt (not a 404/partial result) permits the
 // terminal transition; transport authenticity is a separate integration test.
 await q("update podcast_remote_purges set state='purged',receipt=$2,purged_at=now() where object_id=$1",[held.object,hex("receipt:"+held.object)]);
 await q("update child_safety_hold_media set state='released',purge_ref=null where hold_id=$1",[h.id]);
 await q("update child_safety_holds set state='released',released_at=now() where id=$1",[h.id]);
 assert.equal((await q("select state from child_safety_holds where id=$1",[h.id]))[0].state,"released");
 // No legacy outbox mutation when old DB-only audio is removed.
 const before=(await q("select count(*)::int as n from podcast_remote_purges"))[0].n;
 await q("delete from media where id=$1",[legacy.id]);
 assert.equal((await q("select count(*)::int as n from podcast_remote_purges"))[0].n,before);
 console.log("PASS legacy upgrade, strict remote receipt, job/cascade outbox, no-hold removal, active hold + account deletion preserved, remote disposition requires terminal receipt");
}finally{await db.close();}

