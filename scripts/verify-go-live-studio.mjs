// Local-only synthetic UI and actual adapter with fake SDK. No real devices,
// accounts, media, LiveKit cloud, provider secrets, or production route changes.
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {readdir,readFile,mkdtemp,mkdir,cp,copyFile,symlink,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {spawn,execFileSync} from 'node:child_process';
import {createServer} from 'node:net';
import {createRequire,registerHooks} from 'node:module';
registerHooks({resolve(specifier,ctx,next){return next(ctx.parentURL?.includes('/src/lib/')&&/^\.\/[a-z0-9-]+$/.test(specifier)?specifier+'.ts':specifier,ctx);}});
const {signAdmittedLiveJoin}=await import('../src/lib/go-live-grants.ts');
const {validateStudioGrant,cloudSignalOrigin}=await import('../src/lib/go-live-studio-contract.ts');
const {createLivekitStudioDriver}=await import('../src/lib/go-live-studio-driver.ts');
const roomId=randomUUID(), participantId=randomUUID(), grantId=randomUUID(), signalUrl='wss://synthetic-only.livekit.cloud';
for(const role of ['host','guest','audience']) {
 const claims={roomId,participantId,role,remainingSeconds:40};
 const token=await signAdmittedLiveJoin(claims,'fixture','fictional-test-secret-only-000000000000');
 const g={roomId,participantId,grantId,role,token,signalUrl,deadlineAt:new Date(Date.now()+60_000).toISOString()};
 assert.ok(validateStudioGrant(g,role,roomId,signalUrl));
 assert.equal(validateStudioGrant(g,role,roomId,'wss://other.livekit.cloud'),null);
 assert.equal(validateStudioGrant({...g,signalUrl:'wss://invalid.example/'},role,roomId,signalUrl),null);
 assert.equal(validateStudioGrant({...g,signalUrl:signalUrl+'/extra'},role,roomId,signalUrl),null);
 assert.equal(validateStudioGrant(g,role,randomUUID(),signalUrl),null);
 assert.equal(validateStudioGrant({...g,deadlineAt:new Date(Date.now()-5).toISOString()},role,roomId,signalUrl),null);
 assert.equal(validateStudioGrant(g,role,roomId,signalUrl,Date.now()+45_000),null);
}
for(const invalid of ['https://synthetic-only.livekit.cloud','wss://a.livekit.cloud.evil.invalid','wss://a.livekit.cloud@other.invalid','wss://a.livekit.cloud?token=x','ws://localhost:7880','wss://a.livekit.cloud/a','wss://a.livekit.cloud:1234'])assert.equal(cloudSignalOrigin(invalid),null);
let loaded=0;
const rejecting=createLivekitStudioDriver(async()=>{loaded++;throw Error('Not called')});
await assert.rejects(rejecting.connect({grant:{},expectedRole:'host',expectedRoomId:null,expectedSignalOrigin:signalUrl,tracks:[],signal:new AbortController().signal,onRemoteMedia(){},onUnexpectedDisconnect(){}}));assert.equal(loaded,0);
const fixture=await mkdtemp(join(dirname(process.cwd()),'.giver-studio-ui-'));
const data=join(fixture,'isolated-data'); await mkdir(data); const db=new PGlite(join(data,'db')); let app,browser;
const delay=ms=>new Promise(r=>setTimeout(r,ms));
try {
 for(const dir of ['src','public','migrations'])await cp(dir,join(fixture,dir),{recursive:true});
 for(const file of ['package.json','package-lock.json','tsconfig.json','next.config.ts'])await copyFile(file,join(fixture,file));
 // Replace only a throwaway copy of the actual Go Live entry point, never
 // expose a fixture activation path in the real app or committed routes.
 await copyFile('scripts/fixtures/go-live-studio-page.tsx',join(fixture,'src/app/go-live/page.tsx'));
 execFileSync('cp',['-a','--reflink=auto',resolve('node_modules'),join(fixture,'node_modules')]);
 await db.exec('create table schema_migrations(name text primary key)');
 for(const file of (await readdir('migrations')).filter(f=>f.endsWith('.sql')).sort()){await db.exec(await readFile(join('migrations',file),'utf8'));await db.query('insert into schema_migrations values($1)',[file]);}
 const id=randomUUID(), token=randomBytes(32).toString('base64url');
 await db.query("insert into users(id,handle,display_name,email,password_hash,role,visibility,age_band,age_declared_at) values($1,'studiofixture','Synthetic studio','studiofixture@fixture.invalid','fixture-no-password','user','public','adult',now())",[id]);
 await db.query('insert into sessions(id,user_id,token_hash,created_at,last_seen_at) values($1,$2,$3,now(),now())',[randomUUID(),id,createHash('sha256').update(token).digest('hex')]);
 await db.close();
 const sock=createServer(); await new Promise(r=>sock.listen(0,'127.0.0.1',r)); const port=sock.address().port; await new Promise(r=>sock.close(r)); const base='http://127.0.0.1:'+port;
 const env={...process.env,DATA_DIR:data,PORT:String(port),NEXT_TELEMETRY_DISABLED:'1',GIVER_ADULT_ELIGIBILITY:'1'};
 for(const k of ['DATABASE_URL','DATABASE_URL_UNPOOLED','FLY_APP_NAME','CURSOR_APP_ID','LIVEKIT_URL','LIVEKIT_API_KEY','LIVEKIT_API_SECRET','GIVER_APNS_PRIVATE_KEY','RESEND_API_KEY','GIVER_GO_LIVE_ENABLED'])delete env[k];
 // Build a throwaway checkout with copied installed deps, no symlink/root ambiguity.
 console.log('Building isolated Go Live UI fixture');
 execFileSync(process.execPath,[join(fixture,'node_modules/next/dist/bin/next'),'build'],{cwd:fixture,env,stdio:'inherit',timeout:240_000});
 let log=''; app=spawn(process.execPath,[join(fixture,'node_modules/next/dist/bin/next'),'start','--port',String(port),'--hostname','127.0.0.1'],{cwd:fixture,env,stdio:['ignore','pipe','pipe']});
 app.stdout.on('data',x=>log+=x);app.stderr.on('data',x=>log+=x);
 let online=false;for(let i=0;i<120;i++){try{if((await fetch(base+'/api/health',{signal:AbortSignal.timeout(3000)})).ok){online=true;break}}catch{} await delay(500)}assert.ok(online,log.slice(-3000));
 const {chromium}=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH??'.','package.json'))('playwright');
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1']});
 const events=p=>p.evaluate(()=>window.studioFixture.events); const count=async(p,a)=>(await events(p)).filter(e=>e.action===a).length;
 const mode=(p,value)=>p.evaluate(value=>{window.studioFixture.mode=value},value);
 const released=p=>p.evaluate(()=>window.studioFixture.release?.());
 const get=async(p,a)=> (await events(p)).filter(e=>e.action===a).at(-1);
 for(const width of [320,390]){
  const ctx=await browser.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  let externalRequests=0; await ctx.route('**/*',r=>{if(new URL(r.request().url()).origin===base)return r.continue(); externalRequests++;return r.abort();});
  await ctx.addInitScript(()=>{window.realCaptureAttempts=0; if(navigator.mediaDevices){navigator.mediaDevices.getUserMedia=()=>{window.realCaptureAttempts++;return Promise.reject(Error('Fixture prohibits device capture'))}; navigator.mediaDevices.enumerateDevices=()=>{throw Error('Fixture prohibits physical device enumeration')};}});
  await ctx.addCookies([{name:'nl_session',value:token,url:base}]); const p=await ctx.newPage(); await p.goto(base+'/go-live'); await p.getByRole('heading',{name:'Local studio fixture'}).waitFor({timeout:120_000});
  const button=name=>p.getByRole('button',{name,exact:true}), label=name=>p.getByLabel(name,{exact:true});
  const preview=async(camera=true,mic=false)=>{if(camera)await label('Camera').check();if(mic)await label('Microphone').check(); await button('Preview selected devices').click();await p.getByText('Private preview. Not live.',{exact:true}).waitFor()};
  const consent=async()=>p.getByRole('checkbox',{name:/I consent/}).check();
  assert.equal(await label('Camera').isChecked(),false);assert.equal(await label('Microphone').isChecked(),false);
  assert.equal(await button('Preview selected devices').isEnabled(),false);assert.deepEqual(await events(p),[]);
  await button('List devices').click();assert.equal(await count(p,'enumerate'),1);assert.equal(await count(p,'preview'),0);
  await label('Room topic').fill('Synthetic room'); await label('Camera').check(); await label('Microphone').check();
  await label('Camera device').selectOption('fixture-camera');await label('Microphone device').selectOption('fixture-mic');
  await button('Preview selected devices').click();await p.getByText('Private preview. Not live.',{exact:true}).waitFor();
  assert.equal(await count(p,'join'),0);assert.equal(await count(p,'sdk-load'),0);assert.equal((await get(p,'preview')).constraints.video.deviceId.exact,'fixture-camera');assert.equal((await get(p,'preview')).constraints.audio.deviceId.exact,'fixture-mic');
  assert.equal(await button('Start live').isEnabled(),false);await consent();await button('Start live').click();await p.getByText('Connected to live studio.',{exact:true}).waitFor();
  assert.deepEqual((await get(p,'join')).intent,{action:'start',topic:'Synthetic room',consent:true});assert.equal(await count(p,'sdk-load'),1);
  assert.equal((await get(p,'sdk-connect')).options.maxRetries,0);assert.equal(await count(p,'publish'),2);assert.ok((await events(p)).filter(e=>e.action==='publish').every(e=>['camera','microphone'].includes(e.options.source)));
  for(const name of ['Incoming live audio','Incoming live video']) assert.deepEqual(await label(name).evaluate(el=>({paused:el.paused,autoplay:el.autoplay,controls:el.controls})),{paused:true,autoplay:false,controls:true});
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  await label('Select eligible guest').selectOption({label:'Fixture guest'});await button('Approve guest').click();await p.getByText('Guest approval requested.',{exact:false}).waitFor();assert.equal(await count(p,'approve'),1);
  await button('Stop live').click();await p.getByText('Your devices are off. Stop requested.',{exact:true}).waitFor();assert.equal(await count(p,'leave'),1);assert.equal(await count(p,'track-stop'),2);assert.equal(await label('Incoming live audio').count(),0);
  await button('Fixture guest').click(); await preview(false,true);await consent();await button('Join live as guest').click();await p.getByText('Connected to live studio.',{exact:true}).waitFor();assert.equal((await get(p,'join')).intent.action,'join');assert.equal(await count(p,'publish'),3);assert.equal((await get(p,'publish')).kind,'audio');await button('Leave live').click();assert.equal(await count(p,'leave'),2);assert.equal(await count(p,'track-stop'),3);
  await button('Fixture audience').click();assert.equal(await label('Microphone').count(),0);assert.equal(await button('List devices').count(),0);assert.equal(await button('Watch now').isEnabled(),false);await consent();await button('Watch now').click();await p.getByText('Connected as a viewer.',{exact:true}).waitFor();assert.equal(await count(p,'publish'),3);assert.equal(await count(p,'preview'),2);assert.equal((await get(p,'join')).intent.action,'join');await p.evaluate(()=>window.studioFixture.disconnect());await p.getByText('Live connection ended.',{exact:false}).waitFor();assert.equal(await count(p,'leave'),3);
  for(const m of ['bad-url','bad-role','bad-claims']) { await mode(p,m); const loads=await count(p,'sdk-load'), leaves=await count(p,'leave');await consent();await button('Watch now').click();await p.getByText('Could not connect to the live room.',{exact:false}).waitFor();assert.equal(await count(p,'sdk-load'),loads);assert.equal(await count(p,'leave'),leaves+1); }
  await mode(p,'bad-track');await consent();await button('Watch now').click();await p.getByText('Connected as a viewer.',{exact:true}).waitFor();assert.equal((await get(p,'subscribe')).b,false);assert.equal(await label('Incoming live video').count(),0);await button('Leave live').click();
  await mode(p,'slow-grant');await consent();const leaves=await count(p,'leave'), loads=await count(p,'sdk-load');await button('Watch now').click();await p.getByText('Connecting to live room…',{exact:true}).waitFor(); await button('Cancel').click();await released(p);await p.waitForFunction(n=>window.studioFixture.events.filter(e=>e.action==='leave').length===n,leaves+1);assert.equal(await count(p,'sdk-load'),loads);
  await mode(p,'slow-connect');await consent();const beforeConnect=await count(p,'sdk-connect'), beforeLeave=await count(p,'leave');await button('Watch now').click();await p.waitForFunction(n=>window.studioFixture.events.filter(e=>e.action==='sdk-connect').length===n,beforeConnect+1);await button('Cancel').click();await released(p);await p.waitForFunction(n=>window.studioFixture.events.filter(e=>e.action==='leave').length===n,beforeLeave+1);await p.waitForTimeout(200);assert.equal(await p.getByText('Connected as a viewer.',{exact:true}).count(),0);
  await button('Fixture host').click();await mode(p,'denied-preview');await label('Camera').check();await button('Preview selected devices').click();await p.getByText('Camera or microphone permission was denied',{exact:false}).waitFor();assert.equal(await label('Camera').isChecked(),false);
  await mode(p,'slow-preview');await label('Microphone').check();const trackStops=await count(p,'track-stop');await button('Preview selected devices').click();await p.getByText('Waiting for device permission…',{exact:true}).waitFor();await button('Cancel').click();await released(p);await p.waitForFunction(n=>window.studioFixture.events.filter(e=>e.action==='track-stop').length===n,trackStops+1);
  // Worker prepares asynchronously: no capture or provider connection while waiting, explicit re-preview + Continue.
  await mode(p,'preparing');await preview(true,false);await label('Room topic').fill('Preparation fixture');await consent();const prepStops=await count(p,'track-stop'), prepLoads=await count(p,'sdk-load');await button('Start live').click();await p.getByText('A room is being prepared.',{exact:false}).waitFor();assert.equal(await count(p,'track-stop'),prepStops+1);assert.equal(await count(p,'sdk-load'),prepLoads);assert.equal(await button('Continue to live').count(),0);
  await mode(p,'normal');await button('Preview selected devices').click();await p.getByText('Private preview. Not live.',{exact:true}).waitFor();await consent();await button('Continue to live').click();await p.getByText('Connected to live studio.',{exact:true}).waitFor();assert.equal((await get(p,'join')).intent.action,'join');await button('Stop live').click();
  await mode(p,'slow-preparing');await preview(true,false);await label('Room topic').fill('Late prepare fixture');await consent();const cancellations=await count(p,'cancel-start');await button('Start live').click();await p.getByText('Connecting to live room…',{exact:true}).waitFor();await button('Cancel').click();await released(p);await p.waitForFunction(n=>window.studioFixture.events.filter(e=>e.action==='cancel-start').length===n,cancellations+1);
  await mode(p,'normal');await preview(true,false);await label('Room topic').fill('Device loss fixture');await consent();await button('Start live').click();await p.getByText('Connected to live studio.',{exact:true}).waitFor();const lostLeave=await count(p,'leave');await p.evaluate(()=>window.studioFixture.trackEnd());await p.getByText('A selected device stopped.',{exact:false}).waitFor();assert.equal(await count(p,'leave'),lostLeave+1);
  await preview(true,false);await label('Room topic').fill('Hidden fixture');await consent();await button('Start live').click();await p.getByText('Connected to live studio.',{exact:true}).waitFor();const hiddenLeave=await count(p,'leave');await p.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});await p.getByText('Live controls closed when the page was hidden.',{exact:true}).waitFor();assert.equal(await count(p,'leave'),hiddenLeave+1);await p.evaluate(()=>{delete document.hidden;});
  await mode(p,'leave-failure');await preview(false,true);await label('Room topic').fill('Failed stop fixture');await consent();await button('Start live').click();await p.getByText('Connected to live studio.',{exact:true}).waitFor();await button('Stop live').click();await p.getByText('Server stop could not be confirmed',{exact:false}).waitFor();assert.equal(await label('Microphone').isChecked(),false);
  await mode(p,'normal');await preview(true,false);await label('Room topic').fill('Another fixture');await consent();await button('Start live').click();await p.getByText('Connected to live studio.',{exact:true}).waitFor();const beforeUnmount=await count(p,'leave'), captured=await count(p,'track-stop');await button('Unmount fixture').click();await p.waitForFunction(n=>window.studioFixture.events.filter(e=>e.action==='leave').length===n,beforeUnmount+1);assert.equal(await count(p,'track-stop'),captured+1);
  assert.equal(await p.evaluate(()=>window.realCaptureAttempts),0);assert.equal(externalRequests,0);await ctx.close();
 }
 console.log('PASS: actual isolated 320/390px Go Live entry, host/guest preview and explicit broadcast, audience watch-only, SDK adapter fake transport, invalid grant/source denial, manual remote media, guest approval, cancellation/late response, unmount/device cleanup; no external requests or device capture. Official SDK signing verifies grant compatibility.');
}catch(e){console.error(e);throw e;}finally{await browser?.close();if(app?.exitCode===null){app.kill('SIGTERM');await Promise.race([new Promise(r=>app.once('exit',r)),delay(4000)]);}await db.close().catch(()=>{});await rm(fixture,{recursive:true,force:true});}
