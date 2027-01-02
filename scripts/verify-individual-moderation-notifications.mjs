// Production-built local Next app with isolated synthetic PGlite; never uses
// existing databases, accounts, secrets, APNS, or external browser endpoints.
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import sharp from 'sharp';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {mkdtemp,readdir,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {createRequire} from 'node:module';
const dir=await mkdtemp(join(tmpdir(),'giver-notification-fixture-'));
const users={}, csrf=randomBytes(32).toString('hex'), endpoint='/api/notifications';
const flags='?followers=1&radar=1&moderation=1';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
let app,browser,log='',base;
const originHeaders=(who,withCsrf=true)=>({origin:base,'sec-fetch-site':'same-origin',...(who?{cookie:'nl_session='+users[who].token+'; nl_csrf='+csrf,...(withCsrf?{'x-csrf-token':csrf}:{})}:{})});
async function request(who,path,method='GET',body,expected=200,withCsrf=true) {
 const res=await fetch(base+path,{method,headers:{...originHeaders(who,withCsrf),...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
 let data;try{data=await res.json()}catch{throw Error(method+' '+path+' returned non-JSON '+res.status);}
 assert.equal(res.status,expected,method+' '+path+' '+JSON.stringify(data).slice(0,250));return data;
}
const inbox=(who,query=flags)=>request(who,endpoint+query);
const count=async(who,query=flags)=>(await request(who,endpoint+query+'&unread=1')).unread;
const post=async(who,body,more={})=>(await request(who,'/api/posts','POST',{body,...more},201)).post;
const read=(who,token,status=200,query=flags)=>request(who,endpoint+query,'POST',{readToken:token},status);
const note=async(who,postId,body='The public source provides useful additional context.')=>request(who,'/api/context-notes','POST',{postId,body,sourceUrl:'https://example.org/evidence'},201);
const staff=(who,items)=>items.filter(x=>x.kind==='review_needed');
const approveRows=(items)=>items.filter(x=>x.kind==='approval');
const reviewNote=(who,id,action='publish',expected=200)=>request(who,'/api/context-notes/review','POST',{id,action},expected);
const reviewAsset=(who,id,kind='gif',action='approve',expected=200)=>request(who,'/api/moderation/community-gifs','POST',{id,kind,action,confirm:true,note:action==='reject'?'Synthetic reason':''},expected);
const gif=()=>{
 const p=[Buffer.from("GIF89a"),Buffer.from([1,0,1,0,0x80,0,0,0,0,0,255,255,255])];
 for(let i=0;i<2;i++){const ctl=Buffer.from([0x21,0xf9,4,0,10,0,0,0]);p.push(ctl,Buffer.from([0x2c,0,0,0,0,1,0,1,0,0,2,2,i%2?0x4c:0x44,1,0]));}p.push(Buffer.from([0x3b]));return Buffer.concat(p);
};
async function upload(who,kind,listed,color='red'){
 const raw=kind==='gif'?gif():await sharp({create:{width:100,height:80,channels:3,background:color}}).png().toBuffer();
 const form=new FormData();form.set('kind',kind);form.set('file',new Blob([raw],{type:kind==='gif'?'image/gif':'image/png'}),'fixture');
 form.set('rights','true');form.set('contribute',String(listed));form.set('credit','false');form.set('title',listed?'Synthetic private marker':'');form.set('tags','[]');
 const res=await fetch(base+'/api/community-gifs',{method:'POST',headers:originHeaders(who),body:form});
 const data=await res.json();assert.equal(res.status,201,JSON.stringify(data));return data.id;
}
function safeSystem(item) {
 assert.equal(item.actorProfile,null);assert.equal(item.postId,null);assert.equal(item.handle,'');assert.equal(item.displayName,'Giv’er');assert.equal(item.reaction,null);
 assert.match(item.readToken,/^[0-9a-f]{64}$/);assert.equal(item.id,item.readToken);
 assert.ok(!JSON.stringify(item).includes('Synthetic private marker'));
}
async function closeApp() {if(app?.exitCode===null&&app?.signalCode===null){app.kill('SIGTERM');await Promise.race([new Promise(r=>app.once('exit',r)),delay(5000)]);if(app.exitCode===null&&app.signalCode===null)app.kill('SIGKILL');}}
try{
 const db=new PGlite(join(dir,'db'));
 try {
  await db.exec('create table schema_migrations(name text primary key)');
  for(const f of (await readdir('migrations')).filter(n=>n.endsWith('.sql')).sort()){await db.exec(await readFile(join('migrations',f),'utf8'));await db.query('insert into schema_migrations values($1)',[f]);}
  for(const name of ['owner','moda','modb','reader','peer','outer','draft','attach','browser','conflict','held']){
   const id=randomUUID(),token=randomBytes(32).toString('base64url'),handle='fx'+name;
   users[name]={id,token,handle};
   await db.query("insert into users(id,handle,display_name,email,password_hash,visibility,role,age_band,age_declared_at,created_at) values($1,$2,$2,$3,'synthetic-only','public',$4,'adult',now(),now()-interval '2 days')",[id,handle,handle+'@fixture.invalid',['moda','modb','conflict'].includes(name)?'moderator':'user']);
   await db.query('insert into sessions(user_id,token_hash) values($1,$2)',[id,createHash('sha256').update(token).digest('hex')]);
  }
 }finally{await db.close();}
 const socket=createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));base='http://127.0.0.1:'+port;
 const env={PATH:process.env.PATH,HOME:dir,NODE_ENV:'production',DATA_DIR:dir,NEXT_TELEMETRY_DISABLED:'1',ADMIN_HANDLES:users.owner.handle,GIVER_ADULT_ELIGIBILITY:'1',GIVER_COMMUNITY_GIFS_ENABLED:'1',GIVER_APNS_ENABLED:'0',PASSWORD_EMAIL_RECOVERY_ENABLED:'0'};
 app=spawn(process.execPath,[resolve('node_modules/next/dist/bin/next'),'start','--port',String(port),'--hostname','127.0.0.1'],{env,stdio:['ignore','pipe','pipe']});app.stdout.on('data',x=>log+=x);app.stderr.on('data',x=>log+=x);
 let ready=false;for(let i=0;i<150;i++){try{if((await fetch(base+'/api/health')).ok){ready=true;break}}catch{}await delay(200)}assert.ok(ready,'isolated app starts');
 const first=await post('reader','Synthetic notification target');
 const reply=await post('peer','A synthetic reply',{replyToId:first.id});
 await post('outer','Hello @'+users.reader.handle);
 let entries=(await inbox('reader')).items;
 assert.equal(entries.length,2);assert.equal(await count('reader'),2);assert(entries.every(x=>x.unread));
 const chosen=entries.find(i=>i.postId===reply.id),other=entries.find(i=>i.postId!==reply.id);
 await read('outer',chosen.readToken,404);await request('reader',endpoint+flags,'POST',{readToken:chosen.readToken},403,false);
 await request(null,endpoint+flags,'GET',undefined,401);
 const result=await read('reader',chosen.readToken);assert.equal(result.unread,1);
 await Promise.all([read('reader',chosen.readToken),read('reader',chosen.readToken)]);
 entries=(await inbox('reader')).items;assert.equal(entries.find(x=>x.id===chosen.id).unread,false);assert.equal(entries.find(x=>x.id===other.id).unread,true);
 assert.equal(await count('reader'),1);
 const savedThrough=(await inbox('reader')).through;
 const newReply=await post('outer','A newer synthetic reply',{replyToId:first.id});
 await request('reader',endpoint+flags,'POST',{through:savedThrough});
 assert.deepEqual((await inbox('reader')).items.filter(x=>x.unread).map(x=>x.postId),[newReply.id]);
 console.log('PASS individual ownership, CSRF, duplicate, exact read boundary and no GET mutation');
 // Real mobile notification tap and regular member Context Note form.
 const playwrightPath=process.env.PLAYWRIGHT_DRIVER_PATH??'.';
 const {chromium}=createRequire(resolve(playwrightPath,'package.json'))('playwright');
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1']});
 async function pageFor(who,width=390){
  const context=await browser.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  await context.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await context.addCookies([{name:'nl_session',value:users[who].token,url:base},{name:'nl_csrf',value:csrf,url:base}]);
  const page=await context.newPage();page.setDefaultTimeout(15000);return{context,page};
 }
 const added=await post('peer','Another new reply',{replyToId:first.id});
 const mobile=await pageFor('reader');
 let writes=0;
 mobile.page.on('request',r=>{if(new URL(r.url()).pathname===endpoint&&r.method()==='POST')writes++});
 await mobile.page.goto(base+'/notifications');
 await mobile.page.getByRole('link',{name:'Notifications, 2 unread'}).first().waitFor();
 await mobile.page.getByRole('button',{name:'Refresh',exact:true}).click();
 await mobile.page.locator('li[data-unread="true"]').first().waitFor();
 assert.equal(writes,0);
 let row=mobile.page.locator('li[data-unread="true"]').filter({has:mobile.page.locator('a[href="/p/'+added.id+'"]')});
 await row.getByRole('link',{name:'Open conversation: replied to your post'}).tap();
 await mobile.page.waitForURL(base+'/p/'+added.id);
 await mobile.page.getByRole('link',{name:'Notifications, 1 unread'}).first().waitFor();
 assert.equal(writes,1);
 await mobile.page.goto(base+'/notifications');
 await mobile.page.locator('li[data-unread="true"]').filter({has:mobile.page.locator('a[href="/p/'+newReply.id+'"]')}).waitFor();
 assert.equal(await mobile.page.locator('li[data-unread="true"]').count(),1);
 await mobile.context.close();
 console.log('PASS mobile browser Alerts tap updates badge, leaves another unread, no automatic write');
 const noteTarget=await post('peer','Synthetic claim for regular member context note');
 const notePage=await pageFor('browser',320);await notePage.page.goto(base+'/p/'+noteTarget.id);
 const card=notePage.page.locator('article.post').filter({hasText:'Synthetic claim for regular member context note'}).first();
 await card.getByRole('button',{name:'More post actions',exact:true}).tap();
 await card.getByRole('button',{name:'Suggest a Context Note',exact:true}).tap();
 await notePage.page.getByLabel('Your note').fill('The public source provides useful additional context.');
 await notePage.page.getByLabel('Source link').fill('https://example.org/evidence');
 const noteResp=notePage.page.waitForResponse(r=>new URL(r.url()).pathname==='/api/context-notes'&&r.request().method()==='POST');
 await notePage.page.getByRole('button',{name:'Send for review',exact:true}).tap();
 const response=await noteResp;assert.equal(response.status(),201);const noteId=(await response.json()).id;
 // The composer may collapse in latest compact layout after immediate successful send.
 await notePage.page.goto(base+'/safety');await notePage.page.getByText('Awaiting review',{exact:true}).waitFor();
 await notePage.context.close();
 assert.equal((await request('outer','/api/posts/'+noteTarget.id)).post.contextNote,null);
 assert.equal(staff('outer',(await inbox('outer')).items).length,0);
 let modA=staff('moda',(await inbox('moda')).items),modB=staff('modb',(await inbox('modb')).items);
 assert.equal(modA.length,1);assert.equal(modB.length,1);safeSystem(modA[0]);safeSystem(modB[0]);
 await read('moda',modA[0].readToken);assert.equal(await count('moda'),0);assert.equal(await count('modb'),1);
 await read('outer',modB[0].readToken,404);
 // A legacy client cannot see or consume moderator alerts.
 assert.equal(staff('modb',(await inbox('modb','?followers=1&radar=1')).items).length,0);
 const old=(await inbox('modb','?followers=1&radar=1')).through;
 await request('modb',endpoint+'?followers=1&radar=1','POST',{through:old});assert.equal(await count('modb'),1);
 await reviewNote('browser',noteId,'publish',403);
 await reviewNote('moda',noteId);
 await reviewNote('modb',noteId,'publish',409);
 assert.equal(staff('modb',(await inbox('modb')).items).length,0);
 let approvals=approveRows((await inbox('browser')).items);assert.equal(approvals.length,1);safeSystem(approvals[0]);
 assert.equal(approveRows((await inbox('peer')).items).length,0);
 const ownerAlertPage=await pageFor('browser');
 await ownerAlertPage.page.goto(base+'/notifications');
 await ownerAlertPage.page.getByRole('link',{name:'Your Context Note was approved'}).tap();
 await ownerAlertPage.page.waitForURL(base+'/safety');
 await ownerAlertPage.page.getByText('Approved',{exact:true}).waitFor();
 assert.equal(approveRows((await inbox('browser')).items)[0].unread,false);
 await ownerAlertPage.context.close();
 // Reviewer is the author or parent owner: no review-needed alert.
 const modPost=await post('conflict','Synthetic moderator claim');
 const modNote=(await note('moda',modPost.id)).id;
 assert.equal(staff('conflict',(await inbox('conflict')).items).length,0);
 assert.equal(staff('moda',(await inbox('moda')).items).length,0);
 assert.equal(staff('modb',(await inbox('modb')).items).length,1);
 await reviewNote('modb',modNote,'decline');
 assert.equal(approveRows((await inbox('moda')).items).length,0);
 // GIF and meme submission/approval and private drafts.
 const gifID=await upload('reader','gif',true);
 const memeID=await upload('reader','meme',true);
 let pending=staff('modb',(await inbox('modb')).items);
 assert.deepEqual(pending.map(x=>x.moderationType).sort(),['gif','meme']);pending.forEach(safeSystem);
 const draft=await upload('draft','meme',false);
 assert.equal(staff('modb',(await inbox('modb')).items).length,2);
 await request('draft','/api/community-gifs/'+draft,'POST',{kind:'meme',title:'Synthetic private marker',tags:[],credit:false,rights:true,contribute:true});
 assert.equal(staff('modb',(await inbox('modb')).items).length,3);
 const attachment=await upload('attach','meme',false,'blue');
 assert.equal(staff('modb',(await inbox('modb')).items).length,3);
 await post('attach','Private draft first valid attachment',{communityMemeId:attachment});
 await post('attach','Private draft second attachment',{communityMemeId:attachment});
 assert.equal(staff('modb',(await inbox('modb')).items).length,4);
 const modPage=await pageFor('moda');await modPage.page.goto(base+'/notifications');
 await modPage.page.getByRole('link',{name:'A meme needs review'}).first().tap();
 await modPage.page.waitForURL(base+'/moderation/community-gifs?kind=meme');
 await modPage.page.getByRole('heading',{name:'Community meme review'}).waitFor();
 assert.equal(await modPage.page.getByRole('button',{name:'Memes',exact:true}).getAttribute('aria-pressed'),'true');
 // Queue previews must still require deliberate moderator action.
 assert.equal(await modPage.page.getByRole('img',{name:'meme awaiting review'}).count(),0);
 await modPage.context.close();
 await reviewAsset('moda',gifID,'gif');await reviewAsset('modb',gifID,'gif','approve',404);
 await reviewAsset('modb',memeID,'meme');
 const rejected=await reviewAsset('moda',draft,'meme','reject');assert.equal(rejected.ok,true);
 assert.equal(approveRows((await inbox('draft')).items).length,0);
 approvals=approveRows((await inbox('reader')).items);
 assert.deepEqual(approvals.map(x=>x.moderationType).sort(),['gif','meme']);approvals.forEach(safeSystem);
 assert.equal(approveRows((await inbox('outer')).items).length,0);
 await read('reader',approvals[0].readToken);
 approvals=approveRows((await inbox('reader')).items);assert.equal(approvals.filter(x=>x.unread).length,1);
 // A previously authorized role can no longer read a staff alert after demotion.
 pending=staff('modb',(await inbox('modb')).items);assert.equal(pending.length,1);
 await request('owner','/api/admin/moderator','POST',{handle:users.modb.handle,role:'user'});
 assert.equal(staff('modb',(await inbox('modb')).items).length,0);await read('modb',pending[0].readToken,404);
 // Holding an asset removes pending alerts, without exposing its content.
 const held=await upload('held','meme',true,'green');
 await request('owner','/api/reports','POST',{targetType:'community_gif',gifId:held,kind:'meme',category:'child_safety'},201);
 assert.equal(staff('moda',(await inbox('moda')).items).filter(x=>x.moderationType==='meme').length,1);
 console.log('PASS context note form, staff conflicts, legacy isolation, approval alerts, private drafts, attachment dedup, demotion and safety suppression');
 await closeApp();
 const verify=new PGlite(join(dir,'db'));
 try{
  const {rows}=await verify.query("select item_type,event_kind,count(*)::int as n from moderation_notification_events group by 1,2 order by 1,2");
  assert.deepEqual(rows.filter(x=>x.event_kind==='approval').map(x=>[x.item_type,x.n]),[['context_note',1],['gif',1],['meme',1]]);
  assert.equal((await verify.query("select count(*)::int as n from context_notes where id=$1 and status='published'",[noteId])).rows[0].n,1);
  assert.equal((await verify.query("select count(*)::int as n from notification_read_receipts where user_id=$1 and event_key=$2",[users.reader.id,chosen.readToken])).rows[0].n,1);
 }finally{await verify.close();}
 console.log('PASS persisted database event/receipt uniqueness and approval transitions');
}catch(error){console.error(log.slice(-12000));throw error}
finally{await browser?.close();await closeApp();await rm(dir,{recursive:true,force:true})}
