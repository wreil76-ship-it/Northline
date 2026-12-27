import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";

const dir=await mkdtemp(join(tmpdir(),"giver-substack-repair-"));
const db=new PGlite(join(dir,"db"));
const user=randomUUID(), token=randomBytes(32).toString("base64url");
const link="https://substack.com/home/post/p-223849760";
const specimens=[
  {body:"Charity event "+link, old:["sin"], expected:[]},
  {body:link+" 000-000-000",old:["sin"],expected:["sin"]},
  {body:link+" Phone 555-010-1234",old:["sin","phone"],expected:["phone"]},
  {body:link+" Meet at 123 Example Street",old:["sin","address"],expected:["address"]},
  {body:"https://substack.com.evil.test/home/post/p-223849760",old:["sin"],expected:["sin"]},
  {body:link+"?secret=000000000",old:["sin"],expected:["sin"]},
  {body:"Unrelated synthetic SIN 000-000-000",old:["sin"],expected:["sin"]},
  {body:link+" hidden fixture",old:["sin"],expected:["sin"],hidden:true},
  {body:link+" removed fixture",old:["sin"],expected:["sin"],removed:true},
];
try {
  await db.exec("create table schema_migrations(name text primary key)");
  for(const file of (await readdir("migrations")).filter(x=>x.endsWith(".sql")).sort()){
    await db.exec(await readFile(join("migrations",file),"utf8"));await db.query("insert into schema_migrations values($1)",[file]);
  }
  await db.query("insert into users(id,handle,display_name,email,password_hash,age_band,age_declared_at) values($1,'fixture','Synthetic fixture','fixture@example.invalid','fixture-only','adult',now())",[user]);
  await db.query("insert into sessions(user_id,token_hash) values($1,$2)",[user,createHash("sha256").update(token).digest("hex")]);
  for(const p of specimens){
    p.id=randomUUID();
    const [row]=(await db.query("insert into posts(id,author_id,body,pii_flags,hidden,removed) values($1,$2,$3,$4,$5,$6) returning created_at",[p.id,user,p.body,p.old,!!p.hidden,!!p.removed])).rows;
    p.createdAt=String(row.created_at);
  }
} finally {await db.close();}
const server=createServer();await new Promise(r=>server.listen(0,"127.0.0.1",r));
const port=server.address().port;await new Promise(r=>server.close(r));
const base="http://127.0.0.1:"+port;
const env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:"1",GIVER_ADULT_ELIGIBILITY:"0",PASSWORD_EMAIL_RECOVERY_ENABLED:"0",GIVER_APNS_ENABLED:"0"};
for(const k of ["DATABASE_URL","DATABASE_URL_UNPOOLED","FLY_APP_NAME","CURSOR_APP_ID","GIVER_APNS_PRIVATE_KEY","RESEND_API_KEY"])delete env[k];
const app=spawn(process.execPath,[resolve("node_modules/next/dist/bin/next"),"start","--port",String(port),"--hostname","127.0.0.1"],{env,stdio:["ignore","pipe","pipe"]});
let logs="";app.stdout.on("data",x=>logs+=x);app.stderr.on("data",x=>logs+=x);
let success=false;
try{
  let ready=false;
  for(let i=0;i<120;i++){try{ready=(await fetch(base+"/api/health")).ok;if(ready)break;}catch{}await new Promise(r=>setTimeout(r,300));}
  assert.ok(ready,logs);
  for(const p of specimens.filter(x=>!x.hidden&&!x.removed)){
    const res=await fetch(base+"/api/posts/"+p.id,{headers:{cookie:"nl_session="+token}});
    assert.equal(res.status,200);
    const {post}=await res.json();
    assert.equal(post.body,p.body);
    assert.deepEqual(post.piiFlags,p.expected);
  }
  assert.match(logs,/Substack article false SIN warnings corrected: 3/);
  success=true;
} catch(error){console.error(logs.slice(-9000));throw error;}
finally {
  app.kill("SIGTERM");await new Promise(r=>{if(app.exitCode!==null)return r();app.once("exit",r);setTimeout(()=>{app.kill("SIGKILL");r();},4000).unref();});
  const check=new PGlite(join(dir,"db"));
  try{
    if(success)for(const p of specimens){
      const [row]=(await check.query("select body,pii_flags,hidden,removed,created_at from posts where id=$1",[p.id])).rows;
      assert.deepEqual(row.pii_flags,p.expected);
      assert.equal(row.body,p.body);
      assert.equal(row.hidden,!!p.hidden);assert.equal(row.removed,!!p.removed);
      assert.equal(String(row.created_at),p.createdAt);
    }
  }finally{await check.close();await rm(dir,{recursive:true,force:true});}
}
console.log("Existing false Substack warnings corrected; real SIN, phone/address, unrelated and hidden/removed records preserved.");
