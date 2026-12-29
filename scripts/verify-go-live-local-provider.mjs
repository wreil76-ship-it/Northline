// Explicitly opt-in localhost-only integration with SHA-verified LiveKit binary.
// Synthetic canvas track and zero-amplitude audio, no getUserMedia, no real data,
// no provider cloud, no external content or keys. Run after normal Go Live CI.
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {createServer as httpServer} from 'node:http';
import {createServer as tcpServer} from 'node:net';
import {readFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {resolve} from 'node:path';
import {createRequire,registerHooks} from 'node:module';
import {RoomServiceClient} from 'livekit-server-sdk';
registerHooks({resolve(specifier,ctx,next){return next(ctx.parentURL?.includes('/src/lib/go-live-')&&specifier==='./go-live-policy'?specifier+'.ts':specifier,ctx);}});
const {signAdmittedLiveJoin}=await import('../src/lib/go-live-grants.ts');
const binary=process.env.LOCAL_LIVEKIT_BINARY;if(!binary)throw Error('Set path to SHA-verified local LiveKit binary');
const {chromium}=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH??'.','package.json'))('playwright');
async function port(){const s=tcpServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const p=s.address().port;await new Promise(r=>s.close(r));return p;}
const signal=await port(),rtc=await port();
const key='fixture-key-'+randomBytes(6).toString('hex'),secret=randomBytes(48).toString('hex');
const roomId=randomUUID(),roomName='giver-live-'+roomId;
const yaml=`port: ${signal}\nbind_addresses: [127.0.0.1]\nrtc:\n  tcp_port: ${rtc}\n  use_external_ip: false\n  node_ip: 127.0.0.1\n  enable_loopback_candidate: true\n  stun_servers: []\n  ips:\n    includes: [127.0.0.1/32]\nroom:\n  auto_create: false\nkeys:\n  ${key}: ${secret}\nturn:\n  enabled: false\nlogging:\n  level: warn\n`;
const env={...process.env};for(const k of Object.keys(env))if(/^LIVEKIT_|^NODE_IP$|^REDIS_/.test(k))delete env[k];
const server=spawn(binary,['--dev','--bind','127.0.0.1','--node-ip','127.0.0.1','--config-body',yaml],{env,stdio:['ignore','pipe','pipe']});
let logs='';server.stdout.on('data',x=>logs+=x);server.stderr.on('data',x=>logs+=x);
const delay=ms=>new Promise(r=>setTimeout(r,ms));
let fixture,browser;
try{
 const service=new RoomServiceClient('http://127.0.0.1:'+signal,key,secret);
 let ready=false;for(let n=0;n<100;n++){try{await service.listRooms();ready=true;break;}catch{}if(server.exitCode!==null)break;await delay(100);}assert.ok(ready,'Local provider did not start: '+logs.slice(-1200));
 await service.createRoom({name:roomName,maxParticipants:27,emptyTimeout:120,departureTimeout:5});
 const bundle=await readFile(resolve('node_modules/livekit-client/dist/livekit-client.umd.js'));
 // Browser fixture intentionally separate from app production UI (not routable there).
 fixture=httpServer((req,res)=>{
  if(req.url==='/sdk.js'){res.setHeader('content-type','application/javascript');return res.end(bundle);}
  if(req.url!=='/'){res.statusCode=404;return res.end();}
  res.setHeader('content-type','text/html');res.end(`<!doctype html><html><title>Local synthetic live room</title><meta name="viewport" content="width=device-width,initial-scale=1"><script src="/sdk.js"></script><button id="join">Join fixture</button><button id="publish">Publish synthetic fixture</button><button id="leave">Leave</button><p id="status">Off</p><script>
 const status=document.getElementById('status');let room,videoTrack,audioTrack,ctx;window.events=[];window.captureCalls=0;
 if(navigator.mediaDevices){navigator.mediaDevices.getUserMedia=()=>{window.captureCalls++;return Promise.reject(Error('Real device capture forbidden'));};}
 document.querySelector('#join').onclick=async()=>{try{room=new LivekitClient.Room({adaptiveStream:true,dynacast:true,stopLocalTrackOnUnpublish:true});window.testRoom=room;room.on(LivekitClient.RoomEvent.Disconnected,()=>{status.textContent='Disconnected';window.events.push('disconnected');});room.on(LivekitClient.RoomEvent.TrackSubscribed,()=>window.events.push('track'));await room.connect(window.fixtureUrl,window.fixtureToken,{autoSubscribe:true,rtcConfig:{iceServers:[]},maxRetries:0});status.textContent='Connected';}catch(e){status.textContent='Join denied';window.events.push(String(e));}};
 document.querySelector('#publish').onclick=async()=>{try{const canvas=document.createElement('canvas');canvas.width=160;canvas.height=90;canvas.getContext('2d').fillRect(0,0,160,90);videoTrack=canvas.captureStream(5).getVideoTracks()[0];await room.localParticipant.publishTrack(videoTrack,{source:LivekitClient.Track.Source.Camera,videoEncoding:{maxBitrate:50000,maxFramerate:5},simulcast:false});ctx=new AudioContext();const src=ctx.createConstantSource();src.offset.value=0;const dst=ctx.createMediaStreamDestination();src.connect(dst);src.start();audioTrack=dst.stream.getAudioTracks()[0];await room.localParticipant.publishTrack(audioTrack,{source:LivekitClient.Track.Source.Microphone});status.textContent='Published';}catch(e){videoTrack?.stop();audioTrack?.stop();await ctx?.close();status.textContent='Publish denied';window.events.push(String(e));}};
 document.querySelector('#leave').onclick=async()=>{videoTrack?.stop();audioTrack?.stop();await ctx?.close().catch(()=>{});await room?.disconnect();status.textContent='Disconnected';};
 </script></html>`);
 });await new Promise(r=>fixture.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+fixture.address().port;
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1','--disable-features=WebRtcHideLocalIpsWithMdns']});
 async function participant(role){
  const identity=randomUUID(),token=await signAdmittedLiveJoin({roomId,participantId:identity,role,remainingSeconds:45},key,secret);
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  await context.route('**/*',r=>{let u=new URL(r.request().url());return u.hostname==='127.0.0.1'?r.continue():r.abort();});
  const page=await context.newPage();page.on('console',m=>{if(m.type()==='error')console.log('fixture browser error:',m.text().slice(0,200));});await page.goto(origin);
  await page.evaluate(({token,url})=>{window.fixtureToken=token;window.fixtureUrl=url;},{token,url:'ws://127.0.0.1:'+signal});
  await page.getByRole('button',{name:'Join fixture'}).click();await page.getByText('Connected',{exact:true}).waitFor({timeout:15_000});
  return {page,context,identity,token};
 }
 const host=await participant('host'),audience=await participant('audience'),guest=await participant('guest');
 const listed=await service.listParticipants(roomName);assert.equal(listed.length,3);
 assert.equal(listed.find(x=>x.identity===audience.identity).permission.canPublish,false);
 for(const who of [host,guest]){
  await who.page.getByRole('button',{name:'Publish synthetic fixture'}).click();await who.page.getByText('Published',{exact:true}).waitFor({timeout:15_000});
 }
 await audience.page.getByRole('button',{name:'Publish synthetic fixture'}).click();await audience.page.getByText('Publish denied',{exact:true}).waitFor({timeout:15_000});
 const members=await service.listParticipants(roomName);assert.equal(members.find(x=>x.identity===audience.identity).tracks.length,0);for(const who of [host,guest]) assert.equal(members.find(x=>x.identity===who.identity).tracks.length,2);
 await audience.page.waitForFunction(()=>window.events.filter(x=>x==='track').length>=4,{},{timeout:15_000});
 for(const p of [host,audience,guest])assert.equal(await p.page.evaluate(()=>window.captureCalls),0);
 // Actual OSS SFU control-order exercise. Cloud cutoff persistence is not
 // guaranteed by OSS; the delayed-provider mock covers the canonical fence.
 // All currently connected opaque identities must receive their explicit
 // removal before room deletion, and no normal close may rely on deletion
 // alone. No extra room, media, credentials or cloud contact.
 const cutoff=BigInt(Math.floor(Date.now()/1000)+10);
 for(const who of [audience,guest,host]){
  await service.removeParticipant(roomName,who.identity,{revokeTokenTs:cutoff});
  await who.page.getByText('Disconnected',{exact:true}).waitFor({timeout:10_000});
 }
 assert.deepEqual(await service.listParticipants(roomName),[]);
 await service.deleteRoom(roomName);
 for(const who of [host,audience,guest])await who.page.getByText('Disconnected',{exact:true}).waitFor({timeout:10_000});
 assert.deepEqual(await service.listRooms([roomName]),[]);
 // Room auto-creation is disabled and join grants have roomCreate=false.
 // Exercise exact old grants from every role, not just the viewer.
 for(const who of [host,guest,audience]){
  await who.page.getByRole('button',{name:'Join fixture'}).click();
  await who.page.getByText('Join denied',{exact:true}).waitFor({timeout:15_000});
 }
 assert.deepEqual(await service.listRooms([roomName]),[]);
 // Independent exact and unfiltered project lists, on the isolated SFU only.
 // Wait through the latest cutoff, then sample unfiltered/filtered emptiness
 // for at least 15s with no gap >5s; this is not a Cloud consistency SLA.
 let first=null,last=null,samples=0;
 while(Date.now()<Number(cutoff)*1000)await delay(250);
 const timeout=Date.now()+45_000;
 while(Date.now()<timeout){
  assert.deepEqual(await service.listRooms([roomName]),[]);
  assert.deepEqual(await service.listRooms(),[]);
  const at=Date.now();if(first===null||at-last>5000){first=at;samples=0;}last=at;samples++;
  if(last-first>=15000)break;await delay(2000);
 }
 assert.ok(first!==null&&last-first>=15000&&samples>=4,'15s stable project-wide and exact absence');
 console.log('PASS actual local LiveKit room: host and guest published synthetic canvas/silence; audience subscribed four tracks and was denied publishing; explicit opaque removals preceded DeleteRoom; all old grants denied after closure; stable 15s exact and project-wide empty observations; no auto recreation, cloud, or device capture. Not evidence of LiveKit Cloud token-revocation or worker crash recovery.');
}finally{await browser?.close();if(fixture)await new Promise(r=>fixture.close(r));if(server.exitCode===null){server.kill('SIGTERM');await Promise.race([new Promise(r=>server.once('exit',r)),delay(3000)]);if(server.exitCode===null)server.kill('SIGKILL');}}
