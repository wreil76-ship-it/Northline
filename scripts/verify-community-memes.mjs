// Original synthetic image fixtures and isolated application only; no real
// member accounts, media downloads, provider requests or public uploads.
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
const dir=await mkdtemp(join(tmpdir(),'giver-community-memes-')),dbPath=join(dir,'db'),members={};
const csrf=randomBytes(32).toString('base64url'),pause=ms=>new Promise(r=>setTimeout(r,ms)),endpoint='/api/community-gifs';
let app,browser,log='';
const svg=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="960" height="640"><rect width="960" height="640" fill="#ffefca"/><rect width="960" height="140" fill="#123256"/><text x="60" y="95" font-size="62" fill="white">SYNTHETIC MEME</text><circle cx="480" cy="360" r="160" fill="#bb3355"/></svg>');
const png=await sharp(svg).withMetadata({exif:{IFD0:{ImageDescription:'PRIVATE_SYNTHETIC_MARKER'}}}).png().toBuffer();
const pngTwo=await sharp(svg).flop().png().toBuffer(),jpeg=await sharp(svg).flip().jpeg().toBuffer();
function gif(delay=12){
 const p=[Buffer.from("GIF89a"),Buffer.from([1,0,1,0,0x80,0,0,0,0,0,255,255,255])];for(let i=0;i<2;i++){const ctl=Buffer.from([0x21,0xf9,4,0,0,0,0,0]);ctl.writeUInt16LE(delay,4);p.push(ctl,Buffer.from([0x2c,0,0,0,0,1,0,1,0,0,2,2,i%2?0x4c:0x44,1,0]));}p.push(Buffer.from([0x3b]));return Buffer.concat(p);
}
async function stop(){if(app&&app.exitCode===null){app.kill('SIGTERM');await Promise.race([new Promise(r=>app.once('exit',r)),pause(5000)]);if(app.exitCode===null&&app.signalCode===null){app.kill('SIGKILL');await new Promise(r=>app.once('exit',r));}}}
try{
 const db=new PGlite(dbPath);
 try{
  await db.exec('create table schema_migrations(name text primary key)');
  for(const f of(await readdir('migrations')).filter(n=>n.endsWith('.sql')).sort()){
   await db.exec(await readFile(join('migrations',f),'utf8'));await db.query('insert into schema_migrations values($1)',[f]);
  }
  const names=['owner','moderator','author','viewer','browserauthor','browserreader','private','ineligible','blocked','muted','keyword','invalid','limit','ratelimit','global','global2','bytes','bytes2','seed0','seed1','seed2','seed3','seed4','seed5','seed6','seed7'];
  for(const name of names){
   const id=randomUUID(),token=randomBytes(32).toString('base64url'),handle='meme'+name;members[name]={id,token,handle};
   await db.query(`insert into users(id,handle,display_name,email,password_hash,visibility,role,age_band,age_declared_at,province,created_at)
   values($1,$2,$2,$3,'synthetic-only',$4,$5,$6,now(),'Ontario, Canada',now()-interval '2 days')`,[id,handle,handle+'@fixture.invalid',name==='private'?'approved':'public',['owner','moderator'].includes(name)?'moderator':'user',name==='ineligible'?'ineligible':'adult']);
   await db.query('insert into sessions(user_id,token_hash) values($1,$2)',[id,createHash('sha256').update(token).digest('hex')]);
  }
  await db.query('insert into blocks(blocker_id,blocked_id) values($1,$2)',[members.blocked.id,members.author.id]);
  await db.query('insert into mutes(muter_id,muted_id) values($1,$2)',[members.muted.id,members.author.id]);
  await db.query("insert into muted_keywords(user_id,phrase) values($1,'Synthetic meme')",[members.keyword.id]);
  // Kind constraints must not let a GIF use a single frame or larger dimensions,
  // and the static discriminator must agree across both tables.
  const sample=await sharp(svg).resize({width:640}).webp().toBuffer(),m=randomUUID();
  await assert.rejects(db.query("insert into media(id,owner_id,mime,bytes,width,height,metadata_stripped,community_gif,community_kind) values($1,$2,'image/webp',$3,640,400,true,true,'gif')",[m,members.invalid.id,sample]));
  await db.query("insert into media(id,owner_id,mime,bytes,width,height,metadata_stripped,community_gif,community_kind) values($1,$2,'image/webp',$3,640,400,true,true,'meme')",[m,members.invalid.id,sample]);
  await assert.rejects(db.query("insert into community_gifs(media_id,sha256,frames,duration_ms,kind) values($1,$2,2,100,'gif')",[m,'a'.repeat(64)]));
  await assert.rejects(db.query("insert into community_gifs(media_id,sha256,frames,duration_ms,kind) values($1,$2,2,100,'meme')",[m,'a'.repeat(64)]));
  await db.query('delete from media where id=$1',[m]);
 }finally{await db.close();}
 const socket=createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));
 const base='http://127.0.0.1:'+port;
 const env={PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:'production',DATA_DIR:dir,NEXT_TELEMETRY_DISABLED:'1',ADMIN_HANDLES:members.owner.handle,GIVER_ADULT_ELIGIBILITY:'1',GIVER_COMMUNITY_GIFS_ENABLED:'1',GIVER_APNS_ENABLED:'0',PASSWORD_EMAIL_RECOVERY_ENABLED:'0'};
 async function start(){
  app=spawn(process.execPath,[resolve('node_modules/next/dist/bin/next'),'start','--port',String(port),'--hostname','127.0.0.1'],{env,stdio:['ignore','pipe','pipe']});app.stdout.on('data',x=>log+=x);app.stderr.on('data',x=>log+=x);
  let ready=false;for(let n=0;n<150;n++){try{ready=(await fetch(base+'/api/health')).ok;if(ready)break}catch{}await pause(200)}assert.ok(ready);
 }
 function headers(who){return {origin:base,'sec-fetch-site':'same-origin',...(who?{cookie:'nl_session='+members[who].token+'; nl_csrf='+csrf,'x-csrf-token':csrf}:{})};}
 async function req(who,path,status=200,method='GET',body){
  const r=await fetch(base+path,{method,headers:{...headers(who),...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  assert.equal(r.status,status,method+' '+path);assert.match(r.headers.get('cache-control')??'',/no-store/);return r.json();
 }
 async function upload(who,{input=png,kind='meme',listed=false,rights=true,status=201,title='Synthetic meme',type='image/png'}={}){
  const form=new FormData();if(kind!==null)form.set('kind',kind);
  form.set('file',new Blob([input],{type}),'fixture');form.set('rights',String(rights));form.set('contribute',String(listed));form.set('credit','true');form.set('title',title);form.set('tags','["synthetic"]');
  const r=await fetch(base+endpoint,{method:'POST',headers:headers(who),body:form});assert.equal(r.status,status,'upload kind '+kind+' status');assert.match(r.headers.get('cache-control')??'',/no-store/);return r.json();
 }
 async function bytes(who,id,params='',status=200,method='GET',legacy=false){
  const r=await fetch(base+(legacy?'/api/media':endpoint)+'/'+id+params,{method,headers:headers(who)});assert.equal(r.status,status,'authorized asset bytes');assert.match(r.headers.get('cache-control')??'',/no-store/);
  if(status===200){assert.equal(r.headers.get('content-type'),'image/webp');const b=Buffer.from(await r.arrayBuffer());if(method==='GET'){assert.ok(b.length<=262144&&b.length>0);return b;}assert.equal(b.length,0);}
 }
 const search=(who,kind='meme',q='')=>req(who,endpoint,200,'POST',{q,...(kind?{kind}:{})});
 const review=(who,id,kind='meme',status=200)=>req(who,'/api/moderation/community-gifs',status,'POST',{id,action:'approve',confirm:true,note:'',...(kind?{kind}:{})});
 await start();
 await req(null,endpoint+'?kind=meme',401);await req('ineligible',endpoint+'?kind=meme',403);
 await upload('invalid',{rights:false,status:400});await upload('invalid',{kind:null,status:400});await upload('invalid',{input:gif(),status:400});
 await upload('private',{listed:true,status:403});const privateId=(await upload('private',{input:jpeg})).id;
 await bytes('private',privateId,'?kind=meme');await bytes('private',privateId,'?kind=meme&browse=1',404);await bytes('viewer',privateId,'?kind=meme',404);
 const id=(await upload('author')).id;
 assert.equal((await req('author',endpoint)).items.length,0);
 assert.equal((await req('author',endpoint+'?kind=meme')).items[0].kind,'meme');
 await bytes('author',id,'',404);await bytes('viewer',id,'?kind=meme',404);await bytes('author',id,'?kind=meme',404,'GET',true);
 const b=await bytes('author',id,'?kind=meme'),meta=await sharp(b,{animated:true}).metadata();
 assert.ok(!b.includes(Buffer.from('PRIVATE_SYNTHETIC_MARKER')));assert.equal(meta.pages??1,1);assert.equal(meta.width,640);assert.ok(!meta.exif&&!meta.xmp&&!meta.icc);
 assert.deepEqual((await req('moderator','/api/moderation/community-gifs?kind=meme')).items,[]);await review('moderator',id,'meme',404);
 await req('author',endpoint+'/'+id,404,'POST',{title:'Synthetic meme',tags:['synthetic'],rights:true,contribute:true,credit:true});
 // The prior wrong-kind submit consumes the original shared upload allowance.
 await req('author',endpoint+'/'+id,200,'POST',{kind:'meme',title:'Synthetic meme',tags:['synthetic'],rights:true,contribute:true,credit:true});
 assert.deepEqual((await req('moderator','/api/moderation/community-gifs')).items,[]);assert.equal((await req('moderator','/api/moderation/community-gifs?kind=meme')).items[0].id,id);
 await bytes('moderator',id,'?review=1',404);await bytes('moderator',id,'?review=1&kind=meme');await bytes('viewer',id,'?review=1&kind=meme',403);await review('author',id,'meme',403);
 const own=(await req('author','/api/posts',201,'POST',{body:'Synthetic meme root',communityMemeId:id})).post;
 assert.equal(own.communityGif,null);assert.equal(own.communityMeme.status,'pending');
 await req('viewer','/api/posts',400,'POST',{communityMemeId:id});
 await review('moderator',id,null,404);await review('moderator',id,'meme');
 assert.equal((await search('viewer')).items[0].id,id);assert.deepEqual((await search('viewer',null)).items,[]);
 await bytes('viewer',id,'?kind=meme');await bytes('viewer',id,'?kind=meme&browse=1');await bytes('viewer',id,'?kind=meme&browse=1&still=1',404);await bytes('viewer',id,'?browse=1',404);await bytes('viewer',id,'',404);await bytes('viewer',id,'?kind=meme',200,'HEAD');
 await req('viewer','/api/posts',400,'POST',{communityGifId:id});await req('viewer','/api/posts',400,'POST',{communityGifId:id,communityMemeId:id});await req('viewer','/api/posts',400,'POST',{mediaId:id});
 const reused=(await req('viewer','/api/posts',201,'POST',{body:'Synthetic reused meme',communityMemeId:id})).post;
 const quote=(await req('viewer','/api/posts',201,'POST',{body:'Synthetic quoted meme',quoteOfId:own.id,communityMemeId:id})).post;
 const reply=(await req('viewer','/api/posts',201,'POST',{replyToId:own.id,communityMemeId:id})).post;
 for(const p of [reused,quote,reply]){assert.equal(p.communityGif,null);assert.equal(p.communityMeme.id,id);}
 assert.equal(quote.quote.communityGif,null);assert.equal(quote.quote.communityMeme.id,id);
 await bytes('viewer',id,'?post='+reply.id+'&kind=meme');
 const thread=await req('viewer','/api/posts/'+own.id);assert.equal(thread.post.communityMeme.id,id);assert.ok(thread.replies.some(p=>p.id===reply.id&&p.communityMeme.id===id));
 assert.ok((await req('viewer','/api/feed?tab=latest')).posts.some(p=>p.id===reused.id&&p.communityMeme.id===id));
 assert.ok((await req('viewer','/api/users/'+members.viewer.handle)).posts.some(p=>p.id===reused.id&&p.communityMeme.id===id));
 await req('viewer','/api/posts/'+own.id+'/react',200,'POST',{action:'bookmark'});await req('viewer','/api/posts/'+own.id+'/react',200,'POST',{action:'boost'});
 assert.ok((await req('viewer','/api/bookmarks')).posts.some(p=>p.id===own.id&&p.communityMeme.id===id));
 assert.deepEqual((await search('blocked')).items,[]);assert.deepEqual((await search('muted')).items,[]);assert.deepEqual((await search('keyword')).items,[]);
 await bytes('blocked',id,'?kind=meme',404);await bytes('muted',id,'?kind=meme',404);await bytes('keyword',id,'?kind=meme',404);
 assert.equal((await req('blocked','/api/posts/'+reused.id)).post.communityMeme??null,null);
 // A real browser on the hosted runner exercises the page, picker and review.
 if(process.env.MEME_API_ONLY!=='1'){
  const {chromium}=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH,'package.json'))('playwright');
  browser=await chromium.launch({headless:true,args:['--no-sandbox'],executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE??process.env.CHROMIUM_EXECUTABLE_PATH});
  async function context(who){
   const c=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',acceptDownloads:false});
   await c.addCookies([{name:'nl_session',value:members[who].token,url:base},{name:'nl_csrf',value:csrf,url:base}]);
   await c.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());return c;
  }
  const maker=await context('browserauthor'),page=await maker.newPage();await page.goto(base+'/community-gifs');
  await page.getByRole('button',{name:'Memes',exact:true}).click();
  await page.getByText('Upload your own meme',{exact:true}).click();
  await page.getByLabel('Choose meme',{exact:true}).setInputFiles({name:'original.png',mimeType:'image/png',buffer:pngTwo});
  await page.getByLabel('I made this meme',{exact:false}).check();
  await page.getByLabel('Contribute to the searchable Giv’er',{exact:false}).check();
  await page.getByLabel('Title',{exact:true}).fill('Original synthetic picture');
  await page.getByRole('button',{name:'Submit Meme for review',exact:true}).click();
  await page.getByText('Submitted for review. Not searchable until approved.',{exact:true}).waitFor();
  await maker.close();
  const pending=(await req('moderator','/api/moderation/community-gifs?kind=meme')).items.find(x=>x.title==='Original synthetic picture');assert.ok(pending);
  const mod=await context('moderator'),mp=await mod.newPage();mp.on('dialog',d=>d.accept());await mp.goto(base+'/moderation/community-gifs');
  await mp.getByRole('button',{name:'Memes',exact:true}).click();
  const reviewCard=mp.locator('.panel.stack').filter({hasText:'Original synthetic picture'}).last();
  await reviewCard.getByRole('button',{name:'Show Meme',exact:true}).click();
  await mp.getByAltText('Meme awaiting review').waitFor();
  await mp.getByLabel('I inspected the complete image (including visible text) and metadata.',{exact:true}).check();
  await mp.getByRole('button',{name:'Approve Meme',exact:true}).click();
  await mp.getByText('Original synthetic picture',{exact:false}).waitFor({state:'detached'});await mod.close();
  const reader=await context('browserreader'),rp=await reader.newPage();
  await rp.emulateMedia({reducedMotion:'reduce'});await rp.goto(base+'/community-gifs');
  await rp.getByRole('button',{name:'Memes',exact:true}).click();
  await rp.getByText('Original synthetic picture',{exact:true}).first().waitFor();
  const gridMeme=rp.locator('.gif-grid .panel').filter({hasText:'Original synthetic picture'}).first();
  await gridMeme.scrollIntoViewIfNeeded();await gridMeme.getByRole('img',{name:'Original synthetic picture'}).waitFor();
  await rp.waitForFunction(()=>Array.from(document.querySelectorAll('.gif-grid img')).some(img=>img.alt==='Original synthetic picture'&&img.complete&&img.naturalWidth>0&&img.getAttribute('src')?.includes('browse=1&kind=meme')));
  assert.equal(await gridMeme.getByRole('button',{name:'Preview Original synthetic picture',exact:true}).count(),0);
  await gridMeme.getByRole('button',{name:'Report this Meme',exact:true}).waitFor();
  await rp.goto(base);
  await rp.getByRole('textbox',{name:'Write a post',exact:true}).click();await rp.getByRole('button',{name:'Add GIF',exact:true}).first().click();
  const picker=rp.getByRole('dialog',{name:'GIF picker'});await picker.getByRole('button',{name:'Memes',exact:true}).click();
  const choice=picker.locator('.gif-grid .panel').filter({hasText:'Original synthetic picture'}).first();
  await choice.scrollIntoViewIfNeeded();
  await rp.waitForFunction(()=>Array.from(document.querySelectorAll('[role=dialog] .gif-grid img')).some(img=>img.alt==='Original synthetic picture'&&img.complete&&img.naturalWidth>0&&img.getAttribute('src')?.includes('browse=1&kind=meme')));
  assert.equal(await choice.getByRole('button',{name:'Preview Original synthetic picture',exact:true}).count(),0);
  await choice.getByRole('button',{name:'Report this Meme',exact:true}).waitFor();
  await picker.getByRole('button',{name:'Attach Original synthetic picture',exact:true}).click();
  await rp.getByRole('textbox',{name:'Write a post',exact:true}).fill('Synthetic posted from meme picker');
  await rp.getByRole('button',{name:'Full Send',exact:true}).click();
  const posted=rp.locator('article.post').filter({hasText:'Synthetic posted from meme picker'});await posted.getByRole('button',{name:'Report this Meme',exact:true}).waitFor();
  await posted.locator('[aria-label="Community Meme"]').scrollIntoViewIfNeeded();await posted.getByAltText('Original synthetic picture').waitFor();
  assert.equal(await posted.getByRole('button',{name:/Stop animation|Play GIF/}).count(),0);
  const browserRoot=(await req('browserreader','/api/users/'+members.browserreader.handle)).posts.find(p=>p.body==='Synthetic posted from meme picker');assert.equal(browserRoot.communityMeme.id,pending.id);
  await posted.getByRole('button',{name:/^Reply [0-9]+$/}).click();
  await posted.getByRole('textbox',{name:'Write a reply',exact:true}).fill('Synthetic meme reply from picker');
  await posted.getByRole('button',{name:'Add GIF',exact:true}).click();
  await picker.getByRole('button',{name:'Memes',exact:true}).click();
  const replyChoice=picker.locator('.gif-grid .panel').filter({hasText:'Original synthetic picture'}).first();
  await replyChoice.scrollIntoViewIfNeeded();
  await rp.waitForFunction(()=>Array.from(document.querySelectorAll('[role=dialog] .gif-grid img')).some(img=>img.alt==='Original synthetic picture'&&img.complete&&img.naturalWidth>0&&img.getAttribute('src')?.includes('browse=1&kind=meme')));
  assert.equal(await replyChoice.getByRole('button',{name:'Preview Original synthetic picture',exact:true}).count(),0);
  await replyChoice.getByRole('button',{name:'Report this Meme',exact:true}).waitFor();
  await picker.getByRole('button',{name:'Attach Original synthetic picture',exact:true}).click();
  const replyResponse=rp.waitForResponse(res=>res.url().endsWith('/api/posts')&&res.request().method()==='POST'&&res.status()===201);
  await posted.getByRole('button',{name:'Reply',exact:true}).click();await replyResponse;
  assert.ok((await req('browserreader','/api/posts/'+browserRoot.id)).replies.some(p=>p.body==='Synthetic meme reply from picker'&&p.communityMeme.id===pending.id));
  await reader.close();
  console.log('Actual 390px browser: meme upload, independent still-image review, searchable composer and reply picker automatic still display without Preview, explicit Attach, and static post without GIF playback controls.');
 }
 // Normal and child-safety reports are still exact asset referrals.
 await req('viewer','/api/reports',404,'POST',{targetType:'community_gif',gifId:id,category:'spam'});
 await req('viewer','/api/reports',201,'POST',{targetType:'community_gif',gifId:id,kind:'meme',postId:reused.id,category:'spam'});
 const reported=(await req('moderator','/api/moderation?category=spam')).reports[0];assert.equal(reported.community_gif_id,null);assert.equal(reported.community_meme_id,id);
 await bytes('moderator',id,'?report='+reported.id+'&kind=meme');await bytes('moderator',id,'?report='+reported.id,404);
 await req('author',endpoint+'/'+id+'?unlist=1&kind=meme',200,'DELETE');
 assert.equal((await search('viewer')).items.some(x=>x.id===id),false);await bytes('viewer',id,'?kind=meme',404);await bytes('author',id,'?kind=meme&browse=1',404);
 assert.equal((await req('viewer','/api/posts/'+reused.id)).post.communityMeme??null,null);
 assert.equal((await req('viewer','/api/posts/'+own.id)).post.communityMeme.id,id);await bytes('viewer',id,'?post='+own.id+'&kind=meme');
 await req('author',endpoint+'/'+id+'?kind=meme',200,'DELETE');await bytes('viewer',id,'?post='+own.id+'&kind=meme',404);
 const child=(await upload('browserreader',{input:jpeg,listed:true,title:'Synthetic referral'})).id;await review('owner',child);
 await req('viewer','/api/reports',201,'POST',{targetType:'community_gif',gifId:child,kind:'meme',category:'child_safety',details:'Discard synthetic detail'});
 await bytes('browserreader',child,'?kind=meme',404);await bytes('owner',child,'?review=1&kind=meme',404);
 const childReport=(await req('owner','/api/moderation?category=child_safety')).reports[0];assert.equal(childReport.community_meme_id,null);assert.equal(childReport.community_gif_id,null);assert.equal(childReport.details,'');
 const candidate=await req('owner','/api/admin/child-safety-holds?report='+childReport.id);assert.deepEqual(candidate.attachments.map(x=>x.id),[child]);
 const now=Date.now(),held=await req('owner','/api/admin/child-safety-holds',201,'POST',{action:'create',reportId:childReport.id,mediaIds:[child],authority:'Synthetic authority',rationale:'Synthetic held image',lawfulUntil:new Date(now+3*86400000).toISOString().slice(0,10),reviewOn:new Date(now+86400000).toISOString().slice(0,10),confirmed:true});
 await bytes('owner',child,'?kind=meme',404);
 await req('owner','/api/admin/child-safety-holds',200,'POST',{action:'dispose',caseId:held.caseId,authority:'Synthetic authority',rationale:'Synthetic lawful decision',earlyReleaseBasis:'Synthetic permission',confirmed:true});
 await bytes('owner',child,'?kind=meme',404);
 // Same per-minute upload allowance: requests across both types count together.
 const quotaGif=(await upload('ratelimit',{input:gif(14),kind:null,type:'image/gif'})).id;const quotaMeme=(await upload('ratelimit',{input:png})).id;
 await upload('ratelimit',{input:gif(16),kind:null,type:'image/gif'});await upload('ratelimit',{input:pngTwo,status:429});
 await stop();
 // Synthetic capacity seeding only. Use actual normalized small WebP assets.
 const seedDb=new PGlite(dbPath);
 const tinyGif=await sharp(gif(),{animated:true}).webp({quality:65,loop:0,delay:[120,120]}).toBuffer();
 const tinyMeme=await sharp({create:{width:8,height:8,channels:3,background:'#333333'}}).webp().toBuffer();
 const seeded=[];
 async function seed(db,owner,kind,buffer=kind==='meme'?tinyMeme:tinyGif,width=kind==='meme'?8:1,height=kind==='meme'?8:1){
  const mid=randomUUID();seeded.push(mid);
  await db.query("insert into media(id,owner_id,mime,bytes,width,height,metadata_stripped,review_status,community_gif,community_kind) values($1,$2,'image/webp',$3,$4,$5,true,'pending',true,$6)",[mid,members[owner].id,buffer,width,height,kind]);
  await db.query("insert into community_gifs(media_id,sha256,frames,duration_ms,kind) values($1,$2,$3,$4,$5)",[mid,randomBytes(32).toString('hex'),kind==='meme'?1:2,kind==='meme'?0:240,kind]);
 }
 try{for(let n=0;n<24;n++)await seed(seedDb,'limit',n%2?'meme':'gif');
  await seedDb.query("insert into rate_events(bucket,created_at) select $1,now() from generate_series(1,100)",['community-gif-personal-daily:'+members.ratelimit.id]);
 }finally{await seedDb.close();}
 await start();await bytes('ratelimit',quotaGif,'',429);await bytes('ratelimit',quotaMeme,'?kind=meme',429);await bytes('ratelimit',quotaMeme,'?kind=meme',200,'HEAD');await upload('limit',{input:png,status:201});await upload('limit',{input:gif(21),kind:null,type:'image/gif',status:201});await upload('limit',{input:pngTwo,status:201});
 assert.equal((await req('limit',endpoint)).items.length,13);assert.equal((await req('limit',endpoint+'?kind=meme')).items.length,14);
 await stop();const countDb=new PGlite(dbPath);
 try{
  const {rows:[usage]}=await countDb.query("select count(*)::int as n from media where community_gif");
  for(let n=0;n<200-usage.n;n++)await seed(countDb,'seed'+Math.floor(n/25),n%2?'meme':'gif');
  assert.equal((await countDb.query("select count(*)::int as n from media where community_gif")).rows[0].n,200);
 }finally{await countDb.close();}
 await start();await upload('global',{status:507});await upload('global2',{input:gif(22),kind:null,type:'image/gif',status:507});
 await stop();const byteDb=new PGlite(dbPath);
 try{
  await byteDb.query('delete from media where id=any($1::uuid[])',[seeded]);
  // Real normalized still payload with detail, not a fabricated byte count.
  const raw=Buffer.alloc(400*400*3);let random=123456789;for(let i=0;i<raw.length;i++){random^=random<<13;random^=random>>>17;random^=random<<5;raw[i]=random&255;}
  const source=await sharp(raw,{raw:{width:400,height:400,channels:3}}).png().toBuffer();
  const packed=await sharp(source).rotate().resize({width:640,height:640,fit:"inside",withoutEnlargement:true}).webp({quality:82,effort:2}).toBuffer();assert.ok(packed.length>145000&&packed.length<=262144);
  const {rows:[usage]}=await byteDb.query("select count(*)::int as n,coalesce(sum(octet_length(bytes)),0)::int as bytes from media where community_gif");
  const fill=Math.floor((25*1024*1024-usage.bytes)/packed.length);assert.ok(fill+usage.n<200);
  for(let n=0;n<fill;n++)await seed(byteDb,'seed'+Math.floor(n/25),'meme',packed,400,400);
  const {rows:[after]}=await byteDb.query("select count(*)::int as n,coalesce(sum(octet_length(bytes)),0)::int as bytes from media where community_gif");
  assert.ok(after.n<200&&after.bytes<=25*1024*1024&&after.bytes+packed.length>25*1024*1024);
  await byteDb.close();await start();await upload('bytes',{input:source,status:507});
 }finally{await byteDb.close().catch(()=>{});}
 console.log('Community memes passed: genuine static processing, metadata/rights, separate legacy contracts, pending review, reuse and quote/reply/thread/profile/saved, block/mute, withdrawal/deletion, report and metadata-only child hold, mixed upload rate, >25 combined uploads, complete owner lists, and global count/byte caps.');
}catch(error){console.error(log.slice(-5000));throw error;}
finally{if(browser)await browser.close();await stop();await rm(dir,{recursive:true,force:true});}
