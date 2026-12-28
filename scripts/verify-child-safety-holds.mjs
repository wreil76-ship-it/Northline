import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawn,execFileSync } from "node:child_process";
import { mkdtemp,readFile,rm,access } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { PGlite } from "@electric-sql/pglite";
import sharp from "sharp";

const temp=await mkdtemp(join(tmpdir(),"giver-hold-synthetic-"));
const ports=createServer();await new Promise(r=>ports.listen(0,"127.0.0.1",r));const port=ports.address().port;await new Promise(r=>ports.close(r));
const base="http://127.0.0.1:"+port,hook="/api/admin/child-safety-holds";
const env={...process.env,DATA_DIR:temp,GIVER_APNS_ENABLED:"0",GIVER_ADULT_ELIGIBILITY:"0",GIVER_MEDIA_REVIEW_ENABLED:"1",ADMIN_HANDLES:"syntheticholdowner",ALLOW_LOCAL_DM_TRANSLATION:"1",DM_TRANSLATION_URL:base+"/translate"};
for(const key of ["DATABASE_URL","CURSOR_APP_ID","FLY_APP_NAME","TRUST_PROXY","GIPHY_WEB_KEY","GIPHY_IOS_PICKER_KEY","GIPHY_IOS_FEED_KEY","RESEND_API_KEY","GIVER_APNS_PRIVATE_KEY"])delete env[key];
const pw=randomBytes(12).toString("base64url")+"A1";
let child;
async function start(){
  child=spawn(process.execPath,["node_modules/next/dist/bin/next","start","--hostname","127.0.0.1","--port",String(port)],{env,stdio:["ignore","ignore","inherit"]});
  for(let i=0;i<100;i++){try{if((await fetch(base+"/api/health")).ok)return;}catch{}await delay(250);}throw Error("Synthetic server unavailable.");
}
async function stop(){if(child&&child.exitCode===null&&child.signalCode===null){child.kill();await new Promise(r=>child.once("exit",r));}}
const jar=()=>new Map();
async function call(j,path,method="GET",body,headersExtra={}){
  const headers=new Headers({origin:base,"sec-fetch-site":"same-origin",cookie:[...j].map(([k,v])=>k+"="+v).join("; "),...headersExtra});
  if(method!=="GET"&&method!=="HEAD"&&!headers.has("x-csrf-token"))headers.set("x-csrf-token",decodeURIComponent(j.get("nl_csrf")??""));
  if(typeof body==="string")headers.set("content-type","application/json");
  const r=await fetch(base+path,{method,body,headers});
  for(const cookie of r.headers.getSetCookie()){const pair=cookie.split(";")[0],eq=pair.indexOf("=");j.set(pair.slice(0,eq),pair.slice(eq+1));}return r;
}
async function json(j,path,method="GET",body,expected=200){
  const r=await call(j,path,method,body===undefined?undefined:JSON.stringify(body));const txt=await r.text();assert.equal(r.status,expected,path+" synthetic response "+txt.slice(0,500));return JSON.parse(txt);
}
async function signup(handle){const j=jar(),data=await json(j,"/api/auth/signup","POST",{handle,displayName:"Synthetic safeguarding test",email:handle+"@example.test",password:pw});return {j,id:data.user.id,handle};}
async function image(j,color){const png=await sharp({create:{width:32,height:32,channels:3,background:color}}).png().toBuffer();const form=new FormData();form.set("file",new Blob([png],{type:"image/png"}),"synthetic.png");const r=await call(j,"/api/media","POST",form);assert.equal(r.status,201);return(await r.json()).id;}
async function approve(owner,id){await json(owner.j,"/api/moderation/media/"+id,"POST",{action:"approve",confirm:true});}
async function report(j,payload){await json(j,"/api/reports","POST",payload,201);const list=(await json(j,"/api/reports")).reports;return list.find(x=>x.category===payload.category&&x.target_type===payload.targetType).id;}
const date=(days)=>new Date(Date.now()+days*86400000).toISOString().slice(0,10);
const basis={authority:"Synthetic authority reference QA-123",rationale:"Synthetic selected evidence retention",lawfulUntil:date(2),reviewOn:date(1),confirmed:true};
const decline=async(j,url)=>{const r=await call(j,url);if(url.startsWith(hook))assert.ok([403,404].includes(r.status),url+" forbidden");else assert.equal(r.status,404,url);};
const media=(id)=>"/api/media/"+id;
async function hold(owner,reportId,mediaIds=[]){return (await json(owner.j,hook,"POST",{action:"create",reportId,mediaIds,...basis},201)).caseId;}
async function deniedMedia(accounts,id,reportId){
  for(const j of accounts)for(const path of [media(id),media(id)+"?review=1",media(id)+"?report="+reportId]){
    assert.equal((await call(j,path)).status,404);assert.equal((await call(j,path,"HEAD")).status,404);
    assert.equal((await call(j,path,"GET",undefined,{range:"bytes=0-1"})).status,404);
  }
}
let owner,subject,reporter,mod,peer,photo,otherPhoto,video,post,videoPost,reply,msg,postCase,msgCase,videoCase,ordinaryReport,originalDisk,originalVideo,secondPhoto;
try{
 execFileSync(process.execPath,["--experimental-strip-types","scripts/seed-isolated-owner.mjs","syntheticholdowner"],{env,stdio:"inherit"});
 await start();owner={j:jar(),handle:"syntheticholdowner"};await json(owner.j,"/api/auth/login","POST",{login:owner.handle,password:"Local-isolated-owner-1A!"});subject=await signup("syntheticholdsubject");reporter=await signup("syntheticholdreport");mod=await signup("syntheticholdmod");peer=await signup("syntheticholdpeer");
 await json(owner.j,"/api/admin/moderator","POST",{handle:mod.handle,role:"moderator"});
 await json(subject.j,"/api/me","PATCH",{dmPolicy:"everyone"});await json(reporter.j,"/api/me","PATCH",{dmPolicy:"everyone"});
 photo=await image(subject.j,"blue");otherPhoto=await image(subject.j,"green");secondPhoto=await image(subject.j,"orange");
 post=(await json(subject.j,"/api/posts","POST",{body:"Synthetic selected post body marker",photoIds:[photo,otherPhoto,secondPhoto]},201)).post.id;
 await approve(mod,photo);await approve(mod,otherPhoto);await approve(mod,secondPhoto);
 reply=(await json(peer.j,"/api/posts","POST",{body:"Synthetic unrelated reply",replyToId:post},201)).post.id;
 const quoted=(await json(peer.j,"/api/posts","POST",{body:"Synthetic public quote",quoteOfId:post},201)).post.id;
 assert.equal((await call(peer.j,media(photo))).status,200);
 originalDisk=await readFile(join(temp,"uploads",photo+".webp"));
 const pReport=await report(reporter.j,{targetType:"post",postId:post,category:"child_safety",details:"SYNTHETIC IGNORED REPORT TEXT"});
 await json(subject.j,"/api/posts/"+post,"PATCH",{body:"Synthetic edited after report",expectedEditedAt:null});
 const ordinaryPost=await report(peer.j,{targetType:"post",postId:post,category:"harassment",details:"Synthetic ordinary post report"});
 await decline(mod.j,hook);await decline(peer.j,hook+"?report="+pReport);await decline(owner.j,media(otherPhoto)+"?report="+pReport);
 const candidate=await json(owner.j,hook+"?report="+pReport);assert.equal(candidate.attachments.length,3);
 assert.ok(!JSON.stringify(candidate).includes("Synthetic selected post body marker"));
 const mistaken=(await json(peer.j,"/api/posts","POST",{body:"Synthetic mistaken report"},201)).post.id;
 const mistakenReport=await report(subject.j,{targetType:"post",postId:mistaken,category:"child_safety"});
 assert.ok([403,404].includes((await call(mod.j,hook,"POST",JSON.stringify({action:"dismiss",reportId:mistakenReport,rationale:"Synthetic mistaken report",confirmed:true}))).status));
 await json(owner.j,hook,"POST",{action:"dismiss",reportId:mistakenReport,rationale:"Synthetic mistaken report",confirmed:true});
 assert.equal((await call(peer.j,"/api/posts/"+mistaken)).status,200);
 const unrelated=await image(peer.j,"yellow");
 await json(owner.j,hook,"POST",{action:"create",reportId:pReport,mediaIds:[photo,unrelated],...basis},409);
 assert.equal((await call(peer.j,media(photo))).status,200,"Invalid selection rolls back without quarantine");
 assert.equal((await call(owner.j,hook,"POST",JSON.stringify({action:"create",reportId:pReport,mediaIds:[photo],...basis}),{"x-csrf-token":"bad"})).status,403);
 await json(owner.j,hook,"POST",{action:"create",reportId:pReport,mediaIds:[photo],...basis,lawfulUntil:date(-1)},400);
 postCase=await hold(owner,pReport,[photo,secondPhoto]);
 await deniedMedia([owner.j,subject.j,mod.j,reporter.j,peer.j],photo,pReport);await deniedMedia([owner.j,subject.j,mod.j,reporter.j,peer.j],secondPhoto,pReport);
 await json(owner.j,hook,"POST",{action:"dispose",caseId:postCase,authority:"Synthetic authority",rationale:"Synthetic reason",confirmed:true},400);
 await decline(subject.j,"/api/posts/"+post);await decline(owner.j,"/api/posts/"+post);
 assert.ok(!JSON.stringify(await json(peer.j,"/api/posts/"+quoted)).includes("Synthetic selected post body marker"));
 assert.ok(!JSON.stringify(await json(subject.j,"/api/export")).includes("Synthetic selected post body marker"));
 assert.ok(!JSON.stringify(await json(mod.j,"/api/moderation")).includes(ordinaryPost));
 assert.ok(!JSON.stringify(await json(owner.j,"/api/moderation")).includes("Synthetic selected post body marker"));
 assert.ok(!JSON.stringify(await json(mod.j,"/api/moderation/media")).includes(photo));
 await json(owner.j,hook,"POST",{action:"extend",caseId:postCase,...basis,lawfulUntil:date(4)});
 assert.equal((await json(owner.j,hook+"?case="+postCase)).events.length,2);

 msg=(await json(subject.j,"/api/messages/"+reporter.handle,"POST",{body:"Synthetic selected private message marker"},201)).message.id;
 await json(subject.j,"/api/messages/"+reporter.handle,"POST",{body:"Synthetic unselected message stays ordinary"},201);
 ordinaryReport=await report(reporter.j,{targetType:"message",messageId:msg,category:"harassment",details:"Synthetic ordinary report"});
 const childReport=await report(reporter.j,{targetType:"message",messageId:msg,category:"child_safety"});
 assert.ok(JSON.stringify(await json(mod.j,"/api/moderation")).includes("Synthetic selected private message marker"));
 msgCase=await hold(owner,childReport,[]);
 assert.ok(!JSON.stringify(await json(reporter.j,"/api/messages/"+subject.handle)).includes("Synthetic selected private message marker"));
 assert.ok(JSON.stringify(await json(reporter.j,"/api/messages/"+subject.handle)).includes("Synthetic unselected message stays ordinary"));
 assert.ok(!JSON.stringify(await json(subject.j,"/api/export")).includes("Synthetic selected private message marker"));
 assert.ok(!JSON.stringify(await json(reporter.j,"/api/export")).includes("Synthetic selected private message marker"));
 assert.ok(!JSON.stringify(await json(mod.j,"/api/moderation")).includes(ordinaryReport));
 await json(mod.j,"/api/moderation/"+ordinaryReport,"POST",{action:"review"},404);
 await json(reporter.j,"/api/message-translation","POST",{id:msg,source:"en",target:"en"},404);
 
 const fixture=join(temp,"silent-synthetic.mp4");execFileSync("ffmpeg",["-nostdin","-v","error","-y","-f","lavfi","-i","color=c=red:size=100x70:rate=5","-t","1","-c:v","libx264","-threads","1",fixture]);
 const videoResult=await call(subject.j,"/api/videos","POST",await readFile(fixture),{"content-type":"application/octet-stream"});assert.equal(videoResult.status,201);video=(await videoResult.json()).id;
 videoPost=(await json(subject.j,"/api/posts","POST",{body:"Synthetic selected silent clip",mediaId:video},201)).post.id;await approve(mod,video);
 const original=await call(peer.j,media(video));assert.equal(original.status,200);originalVideo=Buffer.from(await original.arrayBuffer());
 assert.equal((await call(peer.j,media(video),"GET",undefined,{range:"bytes=0-1"})).status,206);
 const clipReport=await report(peer.j,{targetType:"post",postId:videoPost,category:"child_safety"});
 videoCase=await hold(owner,clipReport,[video]);await deniedMedia([owner.j,subject.j,mod.j,peer.j],video,clipReport);
 
 // Delete reporter and target independently. Unrelated content must still follow normal cascade.
 await json(reporter.j,"/api/account","DELETE",{password:pw,confirmed:true});await json(subject.j,"/api/account","DELETE",{password:pw,confirmed:true});
 await decline(peer.j,"/api/users/"+subject.handle);await decline(peer.j,"/api/posts/"+reply);await denyFile(otherPhoto);
 await access(join(temp,"uploads",secondPhoto+".webp"));await access(join(temp,"uploads",photo+".webp"));assert.deepEqual(await readFile(join(temp,"uploads",photo+".webp")),originalDisk);
 const list=(await json(owner.j,hook)).cases;assert.equal(list.filter(x=>[postCase,msgCase,videoCase].includes(x.id)&&x.state==="active").length,3);
 // Verify retained existing rows byte-for-byte, no account or unselected evidence copy, after stopping isolated server.
 await stop();let db=new PGlite(join(temp,"db"));
 try{
   const query=async(q,args)=>(await db.query(q,args)).rows;
   assert.equal((await query("select owner_id,safety_quarantined from media where id=$1",[photo]))[0].owner_id,null);
   const clip=(await query("select bytes,owner_id,safety_quarantined from media where id=$1",[video]))[0];assert.equal(clip.owner_id,null);assert.equal(clip.safety_quarantined,true);assert.deepEqual(Buffer.from(clip.bytes),originalVideo);
   assert.deepEqual((await query("select author_id,safety_quarantined,body from posts where id=$1",[post]))[0],{author_id:null,safety_quarantined:true,body:""});
   assert.equal((await query("select attribution from child_safety_holds where id=$1",[postCase]))[0].attribution.authorId,subject.id);
   const revision=await query("select e.body from child_safety_holds h join post_edit_history e on e.id=h.revision_id where h.id=$1",[postCase]);assert.equal(revision[0].body,"Synthetic selected post body marker");
   assert.equal((await query("select count(*) n from post_edit_history where post_id=$1",[post]))[0].n.toString(),"1");
   assert.deepEqual((await query("select original_position from child_safety_hold_media where hold_id=$1 and state='active' order by original_position",[postCase])).map(x=>x.original_position),[1,3]);
   for(const table of ["likes","boosts","bookmarks","post_views","context_notes","post_hashtags","mentions","jukebox_tracks","post_photos"])assert.equal((await query("select count(*) n from "+table+" where post_id=$1",[post]))[0].n.toString(),"0");
   const dm=(await query("select sender_id,recipient_id,safety_quarantined from direct_messages where id=$1",[msg]))[0];assert.deepEqual(dm,{sender_id:null,recipient_id:null,safety_quarantined:true});
   assert.equal((await query("select count(*) n from direct_messages where body='Synthetic unselected message stays ordinary'",[]))[0].n.toString(),"0");
   assert.equal((await query("select count(*) n from reports where category='child_safety' and message_evidence is not null",[]))[0].n.toString(),"0");
   assert.equal((await query("select count(*) n from users where id=any($1::uuid[])",[[subject.id,reporter.id]]))[0].n.toString(),"0");
 }finally{await db.close();}
 await start();
 for(const id of [postCase,msgCase,videoCase])await json(owner.j,hook,"POST",{action:"dispose",caseId:id,authority:"Synthetic authority disposition QA-123",rationale:"Synthetic approved disposition",earlyReleaseBasis:"Synthetic express early disposition authority",confirmed:true});
 await assert.rejects(access(join(temp,"uploads",photo+".webp")));await assert.rejects(access(join(temp,"uploads",secondPhoto+".webp")));
 await decline(peer.j,media(photo));await decline(peer.j,media(video));
 assert.equal((await json(owner.j,hook)).cases.filter(x=>[postCase,msgCase,videoCase].includes(x.id)&&x.state==="released").length,3);
 
 // Concurrent hold/account deletion must serialize: either hold wins with preserved row, or
 // normal deletion wins and no hold can claim missing evidence.
 const racer=await signup("syntheticholdrace"),raceReporter=await signup("syntheticholdrpt");
 const racePhoto=await image(racer.j,"purple"),racePost=(await json(racer.j,"/api/posts","POST",{body:"Synthetic race marker",mediaId:racePhoto},201)).post.id;
 await approve(mod,racePhoto);const raceReport=await report(raceReporter.j,{targetType:"post",postId:racePost,category:"child_safety"});
 const [a,b]=await Promise.all([call(owner.j,hook,"POST",JSON.stringify({action:"create",reportId:raceReport,mediaIds:[racePhoto],...basis})),call(racer.j,"/api/account","DELETE",JSON.stringify({password:pw,confirmed:true}))]);
 assert.equal(b.status,200);assert.ok([201,404,409].includes(a.status));await decline(peer.j,media(racePhoto));
 if(a.status===201){const data=await a.json();await access(join(temp,"uploads",racePhoto+".webp"));await json(owner.j,hook,"POST",{action:"dispose",caseId:data.caseId,authority:"Synthetic authority disposition",rationale:"Synthetic approved race disposition",earlyReleaseBasis:"Synthetic express early disposition authority",confirmed:true});}
 await assert.rejects(access(join(temp,"uploads",racePhoto+".webp")));
 console.log("Synthetic quarantine, exact raw-row preservation (no extra copy), authority/date/authorization, invalid selection rollback, owner and normal media/DM/report/export denial, account cascades, selected file retention and disposition, concurrency passed.");
}finally{await stop();await rm(temp,{recursive:true,force:true});}
async function denyFile(id){await assert.rejects(access(join(temp,"uploads",id+".webp")));}
