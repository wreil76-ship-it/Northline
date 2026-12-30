// Isolated synthetic on-disk PGlite + production-built HTTP routes only.
// SESSION_ACTIVITY_BASELINE=1 is diagnostic for the pre-fix build.
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {mkdtemp,readdir,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {performance} from 'node:perf_hooks';
const baseline=process.env.SESSION_ACTIVITY_BASELINE==='1';
const dir=await mkdtemp(join(tmpdir(),'giver-session-load-'));
const dbPath=join(dir,'db'),members={},initial={};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
let app,log='';
async function stop(){
 if(!app||app.exitCode!==null)return;
 app.kill('SIGTERM');
 await Promise.race([new Promise(r=>app.once('exit',r)),pause(5000)]);
 if(app.exitCode===null&&app.signalCode===null){app.kill('SIGKILL');await new Promise(r=>app.once('exit',r));}
}
try {
 const db=new PGlite(dbPath);
 try{
  await db.exec('create table schema_migrations(name text primary key)');
  for(const file of (await readdir('migrations')).filter(f=>f.endsWith('.sql')).sort()){
   await db.exec(await readFile(join('migrations',file),'utf8'));
   await db.query('insert into schema_migrations(name) values($1)',[file]);
  }
  for(const name of ['a','b','c','d','e','f','g','recent','expired','aged','revoked','suspended','logout','author']){
   const id=randomUUID(),sid=randomUUID(),token=randomBytes(32).toString('base64url');
   members[name]={id,sid,token,signup:randomBytes(32).toString('base64url')};
   await db.query("insert into users(id,handle,display_name,email,password_hash,created_at,age_band,age_declared_at,suspended) values($1,$2,$2,$3,'synthetic-only',now()-interval '2 days','adult',now(),$4)",[id,'sessionfixture'+name,name+'@fixture.invalid',name==='suspended']);
   const {rows:[row]}=await db.query("insert into sessions(id,user_id,token_hash,created_at,last_seen_at,revoked_at) values($1,$2,$3,now()-($4::text::interval),now()-($5::text::interval),case when $6 then now() else null end) returning last_seen_at",[sid,id,createHash('sha256').update(token).digest('hex'),name==='aged'?'31 days':'1 day',name==='expired'?'8 days':name==='recent'||name==='logout'?'5 seconds':'2 minutes',name==='revoked']);
   initial[name]=new Date(row.last_seen_at).toISOString();
  }
  for(let i=0;i<50;i++)await db.query("insert into posts(author_id,body,created_at) values($1,$2,now()-($3*interval '1 minute'))",[members.author.id,'Synthetic post '+i,i+1]);
  // Fixture-only write observation; never introduced to product migrations.
  await db.exec(`create table fixture_session_updates(session_id uuid, at timestamptz);
    create function fixture_session_update() returns trigger language plpgsql as $$
    begin insert into fixture_session_updates values(new.id,new.last_seen_at); return new; end $$;
    create trigger fixture_observe_session_update after update of last_seen_at on sessions
    for each row execute function fixture_session_update();`);
 }finally{await db.close();}
 const socket=createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));
 const base='http://127.0.0.1:'+port;
 const env={PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:'production',DATA_DIR:dir,NEXT_TELEMETRY_DISABLED:'1',GIVER_ADULT_ELIGIBILITY:'1',GIVER_APNS_ENABLED:'0',PASSWORD_EMAIL_RECOVERY_ENABLED:'0'};
 app=spawn(process.execPath,[resolve('node_modules/next/dist/bin/next'),'start','--port',String(port),'--hostname','127.0.0.1'],{env,stdio:['ignore','pipe','pipe']});
 app.stdout.on('data',x=>log+=x);app.stderr.on('data',x=>log+=x);
 let healthy=false;for(let i=0;i<150;i++){try{healthy=(await fetch(base+'/api/health')).ok;if(healthy)break;}catch{}if(app.exitCode!==null)break;await pause(200);}assert.ok(healthy,'local production fixture starts');
 async function request(name,path,init={}){
  const m=members[name],csrf='synthetic-csrf-only-1234567890';
  const headers={cookie:'nl_session='+m.token+'; nl_signup_safety='+m.signup+'; nl_csrf='+csrf,origin:base,'sec-fetch-site':'same-origin',...init.headers};
  if(init.method==='POST')headers['x-csrf-token']=csrf;
  const res=await fetch(base+path,{...init,headers});
  return {status:res.status,data:await res.json()};
 }
 const paths=['/api/me','/api/dm-unread','/api/notifications?unread=1&followers=1&radar=1','/api/feed?tab=latest'];
 const check=(r,path,name)=>{
  assert.equal(r.status,200,path);
  if(path==='/api/me'){assert.equal(r.data.user?.id,members[name].id);assert.ok(!('refresh_due'in r.data.user));}
  else if(path.startsWith('/api/feed'))assert.equal(r.data.posts.length,50);
  else if(path.startsWith('/api/dm-unread'))assert.equal(r.data.unreadConversations,0);
  else assert.equal(r.data.unread,0);
 };
 // Warm compiled endpoints using a different fresh synthetic session only.
 for(const path of paths)check(await request('author',path),path,'author');
 const latencies=[],started=performance.now();
 for(let batch=0;batch<12;batch++)await Promise.all(Array.from({length:14},async(_,i)=>{
  const name='abcdefg'[i%7],path=paths[(batch+i)%paths.length],start=performance.now();
  check(await request(name,path),path,name);latencies.push(performance.now()-start);
 }));
 const duration=Math.round(performance.now()-started);
 latencies.sort((a,b)=>a-b);
 for(const name of ['expired','aged','revoked','suspended']){
  assert.equal((await request(name,'/api/me')).data.user,null,name);
  assert.equal((await request(name,'/api/feed?tab=latest')).status,401,name);
 }
 assert.equal((await request('recent','/api/me')).data.user.id,members.recent.id);
 assert.equal((await request('recent','/api/me')).data.user.id,members.recent.id);
 assert.equal((await request('logout','/api/me')).data.user.id,members.logout.id);
 assert.equal((await request('logout','/api/auth/logout',{method:'POST'})).status,200);
 assert.equal((await request('logout','/api/me')).data.user,null);
 assert.equal((await request('logout','/api/feed?tab=latest')).status,401);
 assert.equal((await fetch(base+'/api/feed?tab=latest')).status,401);
 await stop();
 const inspect=new PGlite(dbPath);
 try{
  const {rows}=await inspect.query('select session_id,count(*)::int as n from fixture_session_updates group by session_id');
  const counts=new Map(rows.map(row=>[row.session_id,row.n]));
  const writes=[...'abcdefg'].reduce((n,name)=>n+(counts.get(members[name].sid)??0),0);
  if(baseline)assert.equal(writes,336,'baseline proxy and route each write per request');
  else assert.equal(writes,7,'one activity write per stale session even under concurrency');
  assert.equal(counts.get(members.recent.sid)??0,baseline?4:0,'recent activity is not rewritten');
  for(const name of ['expired','aged','revoked','suspended'])assert.equal(counts.get(members[name].sid)??0,0,name+' not refreshed');
  const {rows:[fresh]}=await inspect.query('select last_seen_at from sessions where id=$1',[members.recent.sid]);
  if(!baseline)assert.equal(new Date(fresh.last_seen_at).toISOString(),initial.recent,'recent timestamp unchanged');
  for(const name of 'abcdefg'){
   const {rows:[row]}=await inspect.query('select last_seen_at,now() as observed from sessions where id=$1',[members[name].sid]);
   assert.ok(new Date(row.last_seen_at)>new Date(initial[name]));
   assert.ok(new Date(row.last_seen_at)<=new Date(row.observed),'not future activity');
  }
  console.log('SESSION_ACTIVITY_METRIC '+JSON.stringify({baseline,requests:latencies.length,concurrency:14,activityWrites:writes,durationMs:duration,p50Ms:Math.round(latencies[Math.floor(latencies.length*.5)]),p95Ms:Math.round(latencies[Math.floor(latencies.length*.95)])}));
 }finally{await inspect.close();}
 console.log('PASS isolated HTTP session policy, activity writes, auth/expiry/suspension/revocation/logout, unread counts and 50-post feed');
}catch(error){console.error(log.slice(-4000));throw error;}
finally{await stop();await rm(dir,{recursive:true,force:true});}
