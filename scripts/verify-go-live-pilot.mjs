// No cloud service, credentials, music, real camera/mic, or member records.
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {mkdtemp,readdir,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {createRequire,registerHooks} from 'node:module';
import {TokenVerifier} from 'livekit-server-sdk';
// Node24 strips TS; resolve the actual app's extensionless, local imports.
registerHooks({resolve(specifier,ctx,next){return next(ctx.parentURL?.includes('/src/lib/')&&/^\.\/[a-z0-9-]+$/.test(specifier)?specifier+'.ts':specifier,ctx);}});
process.env.ADMIN_HANDLES='liveowner';
const {LIVE_PILOT,reservationWindow,normalizeLiveTopic}=await import('../src/lib/go-live-policy.ts');
const {reserveLiveRoomInTransaction,admitLiveParticipantInTransaction,approveLiveGuestInTransaction,pauseLivePilotInTransaction}=await import('../src/lib/go-live-reservations.ts');
const {signAdmittedLiveJoin}=await import('../src/lib/go-live-grants.ts');
const dir=await mkdtemp(join(tmpdir(),'giver-go-live-'));
const database=new PGlite(join(dir,'db'));
const users={};let app,browser;
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const testNow=new Date(new Date().toISOString().slice(0,7)+'-02T12:00:00Z');
const key='fixture-only-key',secret='synthetic-local-only-not-production-'.repeat(2);
try{
 await database.exec('create table schema_migrations(name text primary key)');
 for(const file of (await readdir('migrations')).filter(f=>f.endsWith('.sql')).sort()){
  await database.exec(await readFile(join('migrations',file),'utf8'));await database.query('insert into schema_migrations values($1)',[file]);
 }
 async function member(name,role='user',visibility='public',age='adult'){
  const id=randomUUID(),sessionId=randomUUID(),token=randomBytes(32).toString('base64url');
  await database.query('insert into users(id,handle,display_name,email,password_hash,role,visibility,age_band,age_declared_at) values($1,$2,$2,$3,$4,$5,$6,$7,now())',[id,name,name+'@fixture.invalid','fixture-no-password',role,visibility,age]);
  await database.query('insert into sessions(id,user_id,token_hash,created_at,last_seen_at) values($1,$2,$3,$4,$4)',[sessionId,id,createHash('sha256').update(token).digest('hex'),testNow.toISOString()]);
  users[name]={id,sessionId,token,adult:age==='adult',public:visibility==='public',suspended:false};return users[name];
 }
 const host=await member('livehost'),guest=await member('liveguest'),unapproved=await member('liveowner','moderator'),privateUser=await member('liveprivate','user','approved'),young=await member('liveyoung','user','public','ineligible'),blocked=await member('liveblocked'),muted=await member('livemuted'),viewer=await member('liveviewer'),ordinary=await member('liveother');
 const approval={userId:host.id,enrollmentId:randomUUID()};
 await database.query('insert into podcast_creator_slot(slot,user_id,enrollment_id) values(1,$1,$2)',[host.id,approval.enrollmentId]);
 const transaction=fn=>database.transaction(tx=>fn(async(s,p=[])=> (await tx.query(s,p)).rows));
 const reserve=(account=host,topic='Synthetic studio',at=testNow,sessionId=account.sessionId)=>transaction(q=>reserveLiveRoomInTransaction(q,account.id,sessionId,topic,at));
 const admit=(account,roomId,at=testNow,sessionId=account.sessionId)=>transaction(q=>admitLiveParticipantInTransaction(q,{roomId,userId:account.id,sessionId},at));
 assert.equal(normalizeLiveTopic('email@example.invalid'),null);
 assert.equal(normalizeLiveTopic('https://example.invalid'),null);
 assert.equal(reservationWindow(new Date('2030-01-31T23:35:00Z')),null);
 assert.equal((await reserve()).reason,'paused');
 // Test-only gate opening. No application route can do this.
 await database.exec('update go_live_pilot_guard set paused=false');
 assert.equal((await reserve()).reason,'watchdog_unavailable');
 await database.query('update go_live_worker_lease set verified_policy=true,healthy_until=$1',[new Date(testNow.getTime()+8000).toISOString()]);
 assert.equal((await reserve(unapproved)).reason,'unavailable');
 assert.equal((await reserve(host,'I will kill you')).reason,'unavailable');
 assert.equal((await reserve(host,'Meet at 12 Fiction Street')).reason,'unavailable');
 assert.equal((await reserve(host,'Example.com')).reason,'unavailable');
 const alternateHostSession=randomUUID();await database.query('insert into sessions(id,user_id,token_hash,created_at,last_seen_at) values($1,$2,$3,$4,$4)',[alternateHostSession,host.id,'synthetic-other-host-session',testNow.toISOString()]);
 assert.equal((await reserve(host,'Synthetic studio',testNow,guest.sessionId)).reason,'unavailable');
 const simultaneous=await Promise.all([reserve(),reserve()]);
 assert.equal(simultaneous.filter(r=>r.ok).length,1);
 assert.equal(simultaneous.filter(r=>r.reason==='busy').length,1);
 const room=simultaneous.find(r=>r.ok).id;
 assert.equal(await admit(viewer,room),null);
 assert.equal(await admit(host,room),null);
 // Confirmed provider creation simulated in isolated fixture only.
 await database.query("insert into go_live_room_control(room_id,phase,create_attempt_id,created_at,sentinel_arm_started_at,sentinel_created_ack_at,sentinel_heartbeat_until) values($1,'open',$2,$3,$3,$3,$4)",[room,randomUUID(),testNow.toISOString(),new Date(testNow.getTime()+8000).toISOString()]);
 await database.query("update go_live_rooms set status='running' where id=$1",[room]);
 assert.equal(await admit(viewer,room),null);
 assert.equal(await admit(host,room,testNow,alternateHostSession),null);
 const hostAdmission=await admit(host,room);
 assert.equal(hostAdmission.role,'host');assert.notEqual(hostAdmission.participantId,host.id);assert.notEqual(hostAdmission.participantId,host.sessionId);

 const approve=(by,target)=>transaction(q=>approveLiveGuestInTransaction(q,{roomId:room,hostId:by.id,sessionId:by.sessionId,guestId:target.id},testNow));
 assert.equal(await approve(viewer,guest),false);assert.equal(await approve(host,host),false);assert.equal(await approve(host,privateUser),false);await database.query('update podcast_creator_slot set enrollment_id=$1 where slot=1',[randomUUID()]);assert.equal(await approve(host,guest),false);assert.equal(await admit(viewer,room),null);await database.query('update podcast_creator_slot set enrollment_id=$1 where slot=1',[approval.enrollmentId]); // fixture resets exact prior state
 assert.equal(await approve(host,guest),true);assert.equal(await approve(host,ordinary),false);
 const guestAdmission=await admit(guest,room);assert.equal(guestAdmission.role,'guest');
 await database.query('insert into blocks(blocker_id,blocked_id) values($1,$2)',[blocked.id,host.id]);
 await database.query('insert into mutes(muter_id,muted_id) values($1,$2)',[guest.id,muted.id]);
 for(const denied of [blocked,muted,privateUser,young])assert.equal(await admit(denied,room),null);
 assert.equal(await admit(viewer,room,testNow,host.sessionId),null);
 const viewAdmission=await admit(viewer,room);assert.equal(viewAdmission.role,'audience');
 assert.deepEqual(await admit(viewer,room),viewAdmission);
 for(let i=0;i<24;i++){const u=await member('liveaud'+i);assert.equal((await admit(u,room)).role,'audience');}
 assert.equal(await admit(ordinary,room),null,'26th viewer blocked');
 const tally=(await database.query('select count(*)::int n from go_live_admissions where room_id=$1',[room])).rows[0];assert.equal(tally.n,27);
 for(const admission of [hostAdmission,guestAdmission,viewAdmission]){
  const signed=await signAdmittedLiveJoin(admission,key,secret);const raw=JSON.parse(Buffer.from(signed.split('.')[1],'base64url').toString());
  await new TokenVerifier(key,secret).verify(signed);
  assert.equal(raw.sub,admission.participantId);assert.ok(raw.exp-raw.nbf<=LIVE_PILOT.joinTokenSeconds);assert.equal(raw.video.room,'giver-live-'+room);
  assert.equal(raw.video.canSubscribe,true);assert.equal(raw.video.canPublish,admission.role!=='audience');
  assert.equal(raw.video.canPublishData,false);assert.equal(raw.video.roomAdmin,false);assert.equal(raw.video.roomRecord,false);assert.equal(raw.video.roomCreate,false);assert.equal(raw.video.canUpdateOwnMetadata,false);
  if(admission.role!=='audience')assert.deepEqual(raw.video.canPublishSources,['camera','microphone']);else assert.equal(raw.video.canPublishSources,undefined);
  assert.equal(raw.name,undefined);assert.equal(raw.metadata,undefined);assert.equal(raw.attributes,undefined);assert.equal(raw.roomConfig,undefined);
  assert.ok(!JSON.stringify(raw).includes(host.id)&&!JSON.stringify(raw).includes(viewer.sessionId));
 }
 await assert.rejects(signAdmittedLiveJoin({...viewAdmission,role:'administrator'},key,secret));
 await database.query('update sessions set revoked_at=now() where id=$1',[host.sessionId]);
 assert.equal(await admit(viewer,room),null,'host revoked');
 const stale=new Date(testNow.getTime()+31*60_000);assert.equal(await admit(guest,room,stale),null);
 await database.query('delete from podcast_creator_slot');await database.query('insert into podcast_creator_slot(slot,user_id) values(1,$1)',[ordinary.id]);
 assert.equal((await reserve(ordinary,'Another studio',stale)).reason,'watchdog_unavailable');
 assert.equal((await reserve(ordinary)).reason,'busy');
 assert.deepEqual(await transaction(pauseLivePilotInTransaction),[room]);
 assert.equal(await admit(guest,room),null);
 await database.query('delete from users where id=$1',[host.id]);
 const retained=(await database.query('select host_id,status from go_live_rooms where id=$1',[room])).rows[0];assert.deepEqual(retained,{host_id:null,status:'stopping'});
 const charged=(await database.query('select reserved_minutes,reserved_bytes,rooms_started from go_live_month_budget')).rows[0];assert.equal(charged.reserved_minutes,1080);assert.equal(Number(charged.reserved_bytes),10_000_000_000);assert.equal(charged.rooms_started,1);
 // Simulate operator-reconciled closure in fixture; never use this manual UPDATE in live.
 await database.exec("delete from go_live_admissions; delete from go_live_guest_grant; update go_live_rooms set status='closed',creator_generation=null,topic='Closed fixture'; update go_live_pilot_guard set paused=false");
 for(let i=0;i<3;i++){
  const r=await reserve(ordinary);assert.equal(r.ok,true);await database.query("update go_live_rooms set status='closed', creator_generation=null, topic='Closed fixture' where id=$1",[r.id]);
 }
 assert.equal((await reserve(ordinary)).reason,'capacity');
 // Earlier capacity fixtures remain closed; do not manually erase retained
 // issued identities or fabricate canonical provider closure proof.
 await database.exec("update go_live_pilot_guard set paused=true");
 // Fresh valid synthetic session for mobile entry point.
 await database.query('update sessions set created_at=now(),last_seen_at=now() where id in ($1,$2,$3)',[viewer.sessionId,privateUser.sessionId,young.sessionId]);
 await database.close();
 const sock=createServer();await new Promise(r=>sock.listen(0,'127.0.0.1',r));const port=sock.address().port;await new Promise(r=>sock.close(r));const base='http://127.0.0.1:'+port;
 const env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:'1',GIVER_ADULT_ELIGIBILITY:'1',GIVER_GO_LIVE_ENABLED:'1',LIVEKIT_URL:'wss://forbidden.fixture.invalid',LIVEKIT_API_KEY:'synthetic',LIVEKIT_API_SECRET:'synthetic-not-used'};
 for(const k of ['DATABASE_URL','DATABASE_URL_UNPOOLED','FLY_APP_NAME','CURSOR_APP_ID','GIVER_APNS_PRIVATE_KEY','RESEND_API_KEY'])delete env[k];
 let log='';app=spawn(process.execPath,[resolve('node_modules/next/dist/bin/next'),'start','--port',String(port),'--hostname','127.0.0.1'],{env,stdio:['ignore','pipe','pipe']});app.stdout.on('data',x=>log+=x);app.stderr.on('data',x=>log+=x);
 let online=false;for(let i=0;i<150;i++){try{if((await fetch(base+'/api/health')).ok){online=true;break;}}catch{}await delay(200);}assert.ok(online,log.slice(-1000));
 const call=(user,path)=>fetch(base+path,{headers:user?{cookie:'nl_session='+user.token}:{}});
 assert.equal((await call(null,'/api/go-live')).status,401);assert.equal((await call(privateUser,'/api/go-live')).status,403);assert.equal((await call(young,'/api/go-live')).status,403);
 const pageHeaders=await call(viewer,'/go-live');assert.equal(pageHeaders.status,200);assert.match(pageHeaders.headers.get('permissions-policy')??'',/camera=\(\), microphone=\(\)/);assert.doesNotMatch(pageHeaders.headers.get('content-security-policy')??'',/livekit\.cloud/i);
 const config=await call(viewer,'/api/go-live');assert.equal(config.status,200);assert.deepEqual(await config.json(),{enabled:false,status:'not_available',limits:{roomMinutes:30,listeners:25,guests:1}});
 const response=await fetch(base+'/api/go-live',{method:'POST',headers:{cookie:'nl_session='+viewer.token,origin:base,'sec-fetch-site':'same-origin','content-type':'application/json'},body:'{}'});assert.equal(response.status,403);
 const {chromium}=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH??'.','package.json'))('playwright');
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1']});
 for(const width of [320,390]){
  const ctx=await browser.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  let externalRequests=0,captureCalls=0;
  await ctx.route('**/*',r=>{if(new URL(r.request().url()).origin===base)return r.continue();externalRequests++;return r.abort();});
  await ctx.addInitScript(()=>{window.syntheticCaptureCalls=0;if(navigator.mediaDevices){navigator.mediaDevices.getUserMedia=()=>{window.syntheticCaptureCalls++;return Promise.reject(new Error('Fixture prohibits capture'));};}});
  await ctx.addCookies([{name:'nl_session',value:viewer.token,url:base}]);const page=await ctx.newPage();await page.goto(base+'/go-live');
  await page.getByRole('heading',{name:'🎙️ Go Live'}).waitFor();assert.equal(await page.getByRole('button',{name:'Go Live (not available)'}).isEnabled(),false);
  assert.equal(await page.getByText('Live hosting is not available yet.').isVisible(),true);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  captureCalls=await page.evaluate(()=>window.syntheticCaptureCalls);assert.equal(captureCalls,0);assert.equal(externalRequests,0);
  await ctx.close();
 }
 console.log('PASS: locked disabled route and mobile UI; immutable ordinary creator approval, atomic one-room/4-reservation budget, bounded 25-viewer/host/guest seats, session/block/mute/privacy/age gates, opaque official SDK grants, paused/stopping capacity survives expiry/deletion; no provider network/capture.');
}finally{
 await browser?.close();if(app?.exitCode===null){app.kill('SIGTERM');await new Promise(r=>app.once('exit',r));}
 await database.close().catch(()=>{});await rm(dir,{recursive:true,force:true});
}
