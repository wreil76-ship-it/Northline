// Real Next/PGlite synthetic API regression; no production access or network.
// CABIN_REPLY_NOTIFY_MODE=baseline reproduces the pre-fix missing nested OP alert.
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {mkdtemp,readdir,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {createRequire} from 'node:module';
const mode=process.env.CABIN_REPLY_NOTIFY_MODE??'draft';assert.ok(['baseline','draft'].includes(mode));
const draft=mode==='draft',dir=await mkdtemp(join(tmpdir(),'giver-cabin-reply-alert-')),users={},seed={};
const cabinId='hockey',csrf=randomBytes(32).toString('base64url');let app,browser,log='';
const names=['owner','commenter','writer','later','deep','observer','normalowner','normalcommenter','normalwriter','seedowner','seedcommenter','seedleaf','suspended','ineligible'];
const delay=ms=>new Promise(r=>setTimeout(r,ms));
try{
 const db=new PGlite(join(dir,'db'));
 try{
  await db.exec('create table schema_migrations(name text primary key)');
  for(const name of (await readdir('migrations')).filter(n=>n.endsWith('.sql')).sort()){
   await db.exec(await readFile(join('migrations',name),'utf8'));
   await db.query('insert into schema_migrations(name) values($1)',[name]);
  }
  for(const name of names){const id=randomUUID(),token=randomBytes(32).toString('base64url'),handle='fixture'+name;users[name]={id,token,handle};
   await db.query("insert into users(id,handle,display_name,email,password_hash,visibility,suspended,created_at,age_band,age_declared_at,notifications_seen_at) values($1,$2,$2,$3,'fixture-only','public',$4,now()-interval '48 hours',$5,now()-interval '48 hours',now()-interval '1 day')",[id,handle,name+'@fixture.invalid',name==='suspended',name==='ineligible'?'ineligible':'adult']);
   await db.query('insert into sessions(user_id,token_hash) values($1,$2)',[id,createHash('sha256').update(token).digest('hex')]);
  }
  // Existing hidden/removed/suspended ancestry must not expose the leaf even if
  // its author is public. SQL fixture setup only; all live test actions use APIs.
  async function seeded(key,author,parent=null,hidden=false,removed=false){const id=randomUUID();seed[key]=id;await db.query("insert into posts(id,author_id,body,cabin_id,reply_to_id,hidden,removed) values($1,$2,$3,$4,$5,$6,$7)",[id,users[author].id,'Synthetic safety fixture '+key,cabinId,parent,hidden,removed]);return id;}
  const root=await seeded('root','seedowner');
  const safe=await seeded('safeComment','seedcommenter',root);await seeded('safeLeaf','seedleaf',safe);
  for(const status of ['suspended','ineligible','hidden','removed']){const author=['suspended','ineligible'].includes(status)?status:'seedcommenter';const parent=await seeded(status+'Ancestor',author,root,status==='hidden',status==='removed');await seeded(status+'Leaf','seedleaf',parent);}
  await seeded('suspendedActor','suspended',safe);await seeded('ineligibleActor','ineligible',safe);await seeded('hiddenActorPost','seedleaf',safe,true);await seeded('removedActorPost','seedleaf',safe,false,true);
 }finally{await db.close();}
 const socket=createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));const base='http://127.0.0.1:'+port;
 const env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:'1',GIVER_ADULT_ELIGIBILITY:'1',GIVER_APNS_ENABLED:'0',PASSWORD_EMAIL_RECOVERY_ENABLED:'0',GIVER_TRENDING_NEWS_ENABLED:'0'};
 for(const key of Object.keys(env))if(/^(DATABASE_URL|FLY_|CURSOR_APP_ID|RESEND_|GIVER_APNS_PRIVATE_KEY|GIPHY_|LIVEKIT_|FREE_NEWS_API|PODCAST_|ADMIN_HANDLES)/.test(key))delete env[key];
 app=spawn(process.execPath,[resolve('node_modules/next/dist/bin/next'),'start','--port',String(port),'--hostname','127.0.0.1'],{env,stdio:['ignore','pipe','pipe']});
 app.stdout.on('data',x=>log+=x);app.stderr.on('data',x=>log+=x);
 let healthy=false;for(let n=0;n<150;n++){try{healthy=(await fetch(base+'/api/health')).ok;if(healthy)break;}catch{}if(app.exitCode!==null)break;await delay(200);}assert.ok(healthy,'local app starts');
 async function req(actor,path,method='GET',body,expected=200){const headers={origin:base,'sec-fetch-site':'same-origin'};if(actor)headers.cookie=`nl_session=${users[actor].token}; nl_csrf=${csrf}`;if(method!=='GET')headers['x-csrf-token']=csrf;if(body!==undefined)headers['content-type']='application/json';const r=await fetch(base+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)});const data=await r.json();assert.equal(r.status,expected,`${actor} ${method} ${path}: ${JSON.stringify(data)}`);assert.match(r.headers.get('cache-control')??'',/no-store/);return data;}
 const inbox=who=>req(who,'/api/notifications'),unread=async who=>(await req(who,'/api/notifications?unread=1')).unread;
 const posts=async(who,body,extra={})=>(await req(who,'/api/posts','POST',{body,replyControl:'everyone',...extra},201)).post;
 const relate=(who,other,action)=>req(who,`/api/users/${users[other].handle}/relate`,'POST',{action});
 const thread=(who,id,expected=200)=>req(who,`/api/posts/${id}`,'GET',undefined,expected);
 const alertFor=async(who,id,kinds)=>{const items=(await inbox(who)).items.filter(n=>n.postId===id);assert.deepEqual(items.map(n=>n.kind),kinds,`${who} alert kinds for ${id}`);assert.equal(new Set(items.map(n=>n.id)).size,items.length);if(items.length)assert.equal(items[0].postId,id);return items[0];};
 await req(null,'/api/notifications','GET',undefined,401);
 for(const who of ['owner','commenter','writer','observer'])assert.equal((await inbox(who)).items.length,0);
 await req('owner','/api/cabins/'+cabinId,'POST');await req('observer','/api/cabins/'+cabinId,'POST');
 const root=await posts('owner','Synthetic Cabin discussion',{cabinId});assert.equal(root.cabinId,cabinId);
 const comment=await posts('commenter',`Direct comment to @${users.owner.handle}`,{replyToId:root.id});assert.equal(comment.cabinId,cabinId);
 const direct=await alertFor('owner',comment.id,['reply']);assert.equal(direct.handle,users.commenter.handle);assert.equal(direct.unread,true);assert.equal(await unread('owner'),1);if(draft)assert.equal(direct.cabinName,'Hockey');
 assert.equal((await thread('owner',comment.id)).parent.id,root.id);assert.equal((await thread('owner',root.id)).parent,null);
 const self=await posts('owner',`Self reply @${users.owner.handle}`,{replyToId:root.id});await alertFor('owner',self.id,[]);assert.equal(await unread('owner'),1);
 const before=await inbox('owner');assert.equal(before.items.length,1);assert.match(before.through,/\.\d{6}Z$/);
 await delay(20);
 const nested=await posts('writer','Nested reply with no mention',{replyToId:comment.id});assert.equal(nested.cabinId,cabinId);
 const immediate=await alertFor('commenter',nested.id,['reply']);assert.equal(immediate.handle,users.writer.handle);
 const rootNested=await alertFor('owner',nested.id,draft?['reply']:[]);if(draft){assert.equal(rootNested.cabinName,'Hockey');assert.equal(immediate.cabinName,'Hockey');}await alertFor('observer',nested.id,[]);await alertFor('writer',nested.id,[]);
 const nestedThread=await thread('owner',nested.id);assert.equal(nestedThread.post.id,nested.id);assert.equal(nestedThread.post.cabinId,cabinId);assert.equal(nestedThread.parent.id,comment.id);assert.equal(nestedThread.parent.cabinId,cabinId);
 console.log(`PASS ${mode}: direct Cabin comment gives exactly one reply; nested immediate commenter alerted; Cabin root owner ${draft?'receives exactly one reply alert':'missing (reproduced gap, not a pass of the desired behavior)'}`);
 const nestedMention=await posts('later',`Nested @${users.owner.handle} and @${users.commenter.handle} @${users.owner.handle}`,{replyToId:comment.id});
 const rootMention=await alertFor('owner',nestedMention.id,draft?['reply']:['mention']);if(draft)assert.equal(rootMention.cabinName,'Hockey');await alertFor('commenter',nestedMention.id,['reply']);await alertFor('observer',nestedMention.id,[]);
 assert.equal(await unread('owner'),draft?3:2);
 await req('owner','/api/notifications','POST',{through:before.through});assert.equal(await unread('owner'),draft?2:1);assert.deepEqual(new Set((await inbox('owner')).items.filter(n=>n.unread).map(n=>n.postId)),new Set(draft?[nested.id,nestedMention.id]:[nestedMention.id]));
 const after=await inbox('owner');await req('owner','/api/notifications','POST',{through:after.through});assert.equal(await unread('owner'),0);await req('owner','/api/notifications','POST',{through:before.through});assert.equal(await unread('owner'),0,'old read watermark cannot rewind');
 const deepest=await posts('deep','Nested one more level',{replyToId:nested.id});await alertFor('writer',deepest.id,['reply']);await alertFor('owner',deepest.id,draft?['reply']:[]);await alertFor('commenter',deepest.id,[]);
 const explicitThird=await posts('later',`Explicit mention for @${users.observer.handle}`,{replyToId:comment.id});const thirdAlert=await alertFor('observer',explicitThird.id,['mention']);assert.ok(thirdAlert.cabinName==null,'ordinary mention not labeled as Cabin reply');await alertFor('owner',explicitThird.id,draft?['reply']:[]);
 const bothRoles=await posts('deep',`Same root and immediate recipient @${users.owner.handle}`,{replyToId:self.id});await alertFor('owner',bothRoles.id,['reply']);
 const byOwner=await posts('owner','Root author replying to someone else',{replyToId:comment.id});await alertFor('commenter',byOwner.id,['reply']);await alertFor('owner',byOwner.id,[]);
 const normal=await posts('normalowner','Ordinary Home post'),normalComment=await posts('normalcommenter','Ordinary direct comment',{replyToId:normal.id}),normalNested=await posts('normalwriter','Ordinary nested comment',{replyToId:normalComment.id});
 const normalAlert=await alertFor('normalowner',normalComment.id,['reply']);assert.ok(normalAlert.cabinName==null,'no Cabin label on Home replies');await alertFor('normalcommenter',normalNested.id,['reply']);await alertFor('normalowner',normalNested.id,[]);
 const normalMention=await posts('normalwriter',`Normal nested @${users.normalowner.handle} @${users.normalcommenter.handle}`,{replyToId:normalComment.id});await alertFor('normalowner',normalMention.id,['mention']);await alertFor('normalcommenter',normalMention.id,['reply']);
 const home=(await req('observer','/api/feed?tab=latest')).posts;assert.ok(home.some(p=>p.id===normal.id));assert.ok(home.every(p=>p.cabinId==null));
 const cabin=(await req('observer','/api/cabins/'+cabinId)).posts;assert.ok(cabin.some(p=>p.id===root.id));assert.ok(!cabin.some(p=>[comment.id,nested.id,deepest.id,normal.id].includes(p.id)));assert.ok(!(await req('observer','/api/cabins/books')).posts.some(p=>p.id===root.id));
 // Dynamic policies: alerts are derived, not copied. Every visible ancestor
 // and player must satisfy existing privacy/block/mute rules at read time.
 await req('writer','/api/me','PATCH',{visibility:'approved'});await alertFor('owner',nested.id,[]);await alertFor('commenter',nested.id,[]);await alertFor('owner',deepest.id,[]);await thread('owner',nested.id,404);
 await relate('owner','writer','follow');await alertFor('owner',nested.id,[]);await relate('writer','owner','approve');await alertFor('owner',nested.id,draft?['reply']:[]);await alertFor('owner',deepest.id,draft?['reply']:[]);await alertFor('commenter',nested.id,[]);
 await req('writer','/api/me','PATCH',{visibility:'public'});await alertFor('commenter',nested.id,['reply']);
 await req('commenter','/api/me','PATCH',{visibility:'approved'});await alertFor('owner',comment.id,[]);await alertFor('owner',nested.id,[]);await alertFor('owner',deepest.id,[]);assert.equal((await thread('owner',nested.id)).parent,null);
 await relate('owner','commenter','follow');await relate('commenter','owner','approve');await alertFor('owner',nested.id,draft?['reply']:[]);await req('commenter','/api/me','PATCH',{visibility:'public'});
 await relate('owner','writer','mute');await alertFor('owner',nested.id,[]);await alertFor('owner',deepest.id,[]);await alertFor('commenter',nested.id,['reply']);await relate('owner','writer','unmute');
 await relate('writer','owner','block');await alertFor('owner',nested.id,[]);await alertFor('owner',deepest.id,[]);await alertFor('commenter',nested.id,['reply']);await relate('writer','owner','unblock');
 await relate('owner','commenter','mute');await alertFor('owner',nested.id,[]);await alertFor('owner',deepest.id,[]);assert.equal((await thread('owner',nested.id)).parent,null);await relate('owner','commenter','unmute');
 await relate('commenter','owner','block');await alertFor('owner',nested.id,[]);await alertFor('owner',deepest.id,[]);await relate('commenter','owner','unblock');
 await alertFor('owner',nested.id,draft?['reply']:[]);
 await req('owner','/api/keywords','POST',{phrase:'direct comment'});await alertFor('owner',comment.id,[]);await alertFor('owner',nested.id,[]);await alertFor('owner',deepest.id,[]);const keywords=(await req('owner','/api/keywords')).keywords;await req('owner','/api/keywords?id='+keywords.find(k=>k.phrase==='direct comment').id,'DELETE');await alertFor('owner',nested.id,draft?['reply']:[]);
 // Static safety snapshots include suspended/ineligible authors, hidden and
 // removed ancestors, plus directly hidden/removed event posts.
 await alertFor('seedowner',seed.safeLeaf,draft?['reply']:[]);await alertFor('seedcommenter',seed.safeLeaf,['reply']);
 for(const key of ['suspendedLeaf','ineligibleLeaf','hiddenLeaf','removedLeaf','suspendedActor','ineligibleActor','hiddenActorPost','removedActorPost']){await alertFor('seedowner',seed[key],[]);await alertFor('seedcommenter',seed[key],[]);}
 await req('later','/api/posts/'+nestedMention.id,'DELETE');await alertFor('owner',nestedMention.id,[]);await alertFor('commenter',nestedMention.id,[]);
 await req('commenter','/api/posts/'+comment.id,'DELETE');await alertFor('owner',nested.id,[]);await alertFor('owner',deepest.id,[]);await alertFor('commenter',nested.id,[]);assert.equal((await thread('owner',nested.id)).parent,null);
 await req('owner','/api/posts/'+root.id,'DELETE');await alertFor('owner',self.id,[]);
 const final=await inbox('owner');assert.equal(await unread('owner'),final.items.filter(n=>n.unread).length,'unread endpoint matches visible inbox');
 console.log(`PASS ${mode}: nested and deep targeting, mention dedupe, self/unrelated isolation, normal Home unchanged, watermark, actual notification post/parent APIs, Cabin/Home separation, private actors and ancestors, block/mute/suspended/ineligible/hidden/removed filtering.`);
 // Optional hosted browser only; no retry if local executable is unavailable.
 if(process.env.PLAYWRIGHT_DRIVER_PATH){
  const {chromium}=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH,'package.json'))('playwright');
  browser=await chromium.launch({headless:true,args:['--no-sandbox'],...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{})});
  const freshRoot=await posts('owner','Synthetic browser Cabin discussion',{cabinId});
  async function browserContext(who){const ctx=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,serviceWorkers:'block'});await ctx.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());await ctx.addCookies([{name:'nl_session',value:users[who].token,url:base},{name:'nl_csrf',value:csrf,url:base}]);return ctx;}
  if(draft){
   // Keep an actual owner Notifications page open before three independent
   // events. No page reload/Refresh or synthetic timers for the first three.
   const initial=await inbox('owner');await req('owner','/api/notifications','POST',{through:initial.through});const initialUnread=await unread('owner');assert.equal(initialUnread,0);
   const context=await browserContext('owner'),page=await context.newPage();let markCalls=0;
   page.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname==='/api/notifications')markCalls++;});
   const badgePoll=page.waitForResponse(r=>{const u=new URL(r.url());return u.pathname==='/api/notifications'&&u.searchParams.get('unread')==='1'&&r.ok();});
   const firstInbox=page.waitForResponse(r=>{const u=new URL(r.url());return u.pathname==='/api/notifications'&&u.searchParams.get('unread')!=='1'&&r.request().method()==='GET'&&r.ok();});
   await page.goto(base+'/notifications');await Promise.all([badgePoll,firstInbox]);await page.getByRole('heading',{name:'Notifications',exact:true}).waitFor();await page.getByRole('button',{name:'Refresh',exact:true}).waitFor();await page.waitForFunction(()=>!document.hidden);
   // Real second synthetic user posts a direct comment using the Cabin card's
   // inline composer; only local authenticated requests are permitted.
   const commenterContext=await browserContext('commenter'),commenterPage=await commenterContext.newPage();
   let freshComment;
   try{await commenterPage.goto(base+'/cabins/'+cabinId);const card=commenterPage.locator('article.post').filter({hasText:'Synthetic browser Cabin discussion'}).first();await card.getByText('Synthetic browser Cabin discussion',{exact:true}).waitFor();await card.getByRole('button',{name:'Reply 0',exact:true}).click();const composer=card.getByRole('region',{name:`Reply to @${users.owner.handle}`,exact:true});await composer.getByPlaceholder('Write a reply').fill('Synthetic browser Cabin parent');
    const sent=commenterPage.waitForResponse(r=>new URL(r.url()).pathname==='/api/posts'&&r.request().method()==='POST'&&r.status()===201);await composer.getByRole('button',{name:'Reply',exact:true}).click();freshComment=(await (await sent).json()).post;assert.equal(freshComment.replyToId,freshRoot.id);assert.equal(freshComment.cabinId,cabinId);
   }finally{await commenterContext.close();}
   await page.bringToFront();
   async function visibleNew(post,expected){const link=page.locator(`a[href="/p/${post.id}"]`).first();await link.waitFor({timeout:25000});assert.match(await link.innerText(),/Hockey Cabin/i);assert.equal(await link.locator('xpath=ancestor::li[1]').getAttribute('data-unread'),'true');assert.equal(await unread('owner'),expected);assert.equal(markCalls,0,'open inbox never auto-marks read');assert.equal(page.url(),base+'/notifications');return link;}
   await visibleNew(freshComment,1);
   const freshNested=await posts('writer','Synthetic browser nested reply',{replyToId:freshComment.id});await visibleNew(freshNested,2);
   const freshDeep=await posts('later','Synthetic browser deeper reply',{replyToId:freshNested.id});await visibleNew(freshDeep,3);
   // Manual refresh still available; it must not mark read or lose the new rows.
   const refreshResponse=page.waitForResponse(r=>{const u=new URL(r.url());return u.pathname==='/api/notifications'&&u.searchParams.get('unread')!=='1'&&r.request().method()==='GET'&&r.ok();});await page.getByRole('button',{name:'Refresh',exact:true}).click();await refreshResponse;await visibleNew(freshDeep,3);
   const link=await visibleNew(freshNested,3);
   const selected=(await inbox('owner')).items.find(item=>item.postId===freshNested.id);assert.ok(selected?.unread);assert.match(selected.readToken,/^[0-9a-f]{64}$/);
   const marked=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/notifications'&&r.request().method()==='POST'&&r.ok());
   await link.click();const markResponse=await marked;assert.deepEqual(markResponse.request().postDataJSON(),{readToken:selected.readToken});assert.equal((await markResponse.json()).unread,2);
   await page.waitForURL(base+'/p/'+freshNested.id);const nestedCard=page.locator('article.post').filter({hasText:'Synthetic browser nested reply'}).first(),parentCard=page.locator('article.post').filter({hasText:'Synthetic browser Cabin parent'}).first();await nestedCard.getByText('Synthetic browser nested reply',{exact:true}).waitFor();await parentCard.getByText('Synthetic browser Cabin parent',{exact:true}).waitFor();await nestedCard.locator(`a[href="/cabins/${cabinId}"]`).waitFor();await parentCard.locator(`a[href="/cabins/${cabinId}"]`).waitFor();
   assert.equal(markCalls,1,'opening one notification intentionally marks exactly that row');assert.equal(await unread('owner'),2);assert.deepEqual(new Set((await inbox('owner')).items.filter(n=>n.unread).map(n=>n.postId)),new Set([freshComment.id,freshDeep.id]));
   await nestedCard.locator(`a[href="/cabins/${cabinId}"]`).click();await page.waitForURL(base+'/cabins/'+cabinId);await page.getByText('Synthetic browser Cabin discussion',{exact:true}).waitFor();
   await page.goto(base+'/notifications');
   async function verifyRemaining(){for(const [post,expected] of [[freshComment,true],[freshNested,false],[freshDeep,true]]){const row=page.locator(`a[href="/p/${post.id}"]`).first().locator('xpath=ancestor::li[1]');await row.waitFor();assert.equal(await row.getAttribute('data-unread'),String(expected));}assert.equal(await unread('owner'),2);assert.equal(markCalls,1,'load and refresh never mark other rows');}
   await verifyRemaining();const refreshed=page.waitForResponse(r=>{const u=new URL(r.url());return u.pathname==='/api/notifications'&&u.searchParams.get('unread')!=='1'&&r.request().method()==='GET'&&r.ok();});await page.getByRole('button',{name:'Refresh',exact:true}).click();await refreshed;await verifyRemaining();
   await context.close();console.log('PASS optional mobile Cabin Composer -> live unread polling refresh (three successive events, no auto-read) -> manual refresh -> selected notification read only, two other rows remain unread -> exact nested thread and parent Cabin breadcrumb -> reload and refresh preserve remaining unread');
  }else{
   const freshComment=await posts('commenter','Synthetic browser Cabin parent',{replyToId:freshRoot.id}),freshNested=await posts('writer','Synthetic browser nested reply',{replyToId:freshComment.id});const context=await browserContext('commenter'),page=await context.newPage();
   await page.goto(base+'/notifications');const link=page.locator(`a[href="/p/${freshNested.id}"]`).first();await link.waitFor();await link.click();await page.waitForURL(base+'/p/'+freshNested.id);await page.getByText('Synthetic browser nested reply',{exact:true}).waitFor();await page.getByText('Synthetic browser Cabin parent',{exact:true}).waitFor();await page.goto(base+'/cabins/'+cabinId);await page.getByText('Synthetic browser Cabin discussion',{exact:true}).waitFor();await context.close();console.log('PASS optional pre-fix immediate recipient browser Alerts -> nested thread -> Cabin');
  }
 }
}catch(e){console.error(log);throw e;}
finally{await browser?.close();if(app&&app.exitCode===null){app.kill('SIGTERM');await Promise.race([new Promise(r=>app.once('exit',r)),delay(3000)]);if(app.exitCode===null)app.kill('SIGKILL');}await rm(dir,{recursive:true,force:true});}
