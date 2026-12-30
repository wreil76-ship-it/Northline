// Real production-build Home and thread entry points; synthetic isolated PGlite only.
// COMPACT_ACTIONS_MODE=baseline captures old layout metrics without draft assertions.
// PLAYWRIGHT_DRIVER_PATH=/path/to/playwright-install CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {randomUUID,randomBytes,createHash,scryptSync} from 'node:crypto';
import {mkdtemp,readdir,readFile,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {createRequire} from 'node:module';
const mode=process.env.COMPACT_ACTIONS_MODE??'draft';assert.ok(['baseline','draft'].includes(mode));
const manual=process.env.COMPACT_ACTIONS_MANUAL==='1',baseline=mode==='baseline',driver=process.env.PLAYWRIGHT_DRIVER_PATH??'.';
const {chromium}=createRequire(resolve(driver,'package.json'))('playwright');
const dir=await mkdtemp(join(tmpdir(),'giver-compact-actions-'));
const dbPath=join(dir,'db'),target=randomUUID(),fixtureText='Fixture target for compact post actions';
const labels=['Like','Love','Laugh','Wow','Sad','Cheer','Angry','Skull'];
const categories=['child_safety','doxxing','harassment','threats','hate','sexual_content','nonconsensual_intimate_imagery','graphic_violence','impersonation','spam'];
const results=[];let app,browser,log='';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
try{
 const db=new PGlite(dbPath);
 const readers=[];
 try{
  await db.exec('create table schema_migrations(name text primary key)');
  for(const name of (await readdir('migrations')).filter(n=>n.endsWith('.sql')).sort()){
   await db.exec(await readFile(join('migrations',name),'utf8'));
   await db.query('insert into schema_migrations(name) values($1)',[name]);
  }
  async function user(name){const id=randomUUID(),token=randomBytes(32).toString('base64url');
   await db.query("insert into users(id,handle,display_name,email,password_hash,visibility,created_at,age_band,age_declared_at) values($1,$2,$2,$3,'synthetic-only','public',now()-interval '48 hours','adult',now())",[id,'fixture'+name,name+'@fixture.invalid']);
   if(manual&&name==='reader0'){const salt=randomBytes(16),key=scryptSync('Synthetic-Only-49!',salt,64,{N:16384,r:8,p:1});await db.query('update users set password_hash=$2 where id=$1',[id,`scrypt$16384$8$1$${salt.toString('base64')}$${key.toString('base64')}`]);}
   await db.query('insert into sessions(user_id,token_hash) values($1,$2)',[id,createHash('sha256').update(token).digest('hex')]);return{id,token};}
  for(let n=0;n<6;n++)readers.push(await user('reader'+n));const author=await user('author');
  for(let i=0;i<12;i++)await db.query("insert into posts(id,author_id,body,created_at) values($1,$2,$3,now()-($4 * interval '1 minute'))",[i===6?target:randomUUID(),author.id,i===6?fixtureText:`Synthetic filler post ${i}. A compact action row should not disturb the next post.`,i+10]);
  for(let i=0;i<labels.length;i++){
   const reactor=await user('reactor'+i);
   await db.query('insert into likes(user_id,post_id,reaction) values($1,$2,$3)',[reactor.id,target,labels[i].toLowerCase()]);
   await db.query('insert into post_views(post_id,viewer_id) values($1,$2)',[target,reactor.id]);
   if(i===0)await db.query("insert into boosts(user_id,post_id,created_at) values($1,$2,now()-interval '16 minutes')",[reactor.id,target]);
   if(i<2)await db.query('insert into posts(author_id,body,reply_to_id) values($1,$2,$3)',[reactor.id,'Synthetic reply '+i,target]);
  }
 }finally{await db.close();}
 const sock=createServer();await new Promise(r=>sock.listen(0,'127.0.0.1',r));const port=sock.address().port;await new Promise(r=>sock.close(r));
 const base='http://127.0.0.1:'+port;
 const env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:'1',GIVER_ADULT_ELIGIBILITY:'1',GIVER_APNS_ENABLED:'0',PASSWORD_EMAIL_RECOVERY_ENABLED:'0'};
 for(const key of Object.keys(env))if(/^(DATABASE_URL|FLY_|CURSOR_APP_ID|RESEND_|GIVER_APNS_PRIVATE_KEY|GIPHY_|LIVEKIT_|FREE_NEWS_API|NEWS_API|PODCAST_|ADMIN_HANDLES)/.test(key))delete env[key];
 app=spawn(process.execPath,[resolve('node_modules/next/dist/bin/next'),'start','--port',String(port),'--hostname','127.0.0.1'],{env,stdio:['ignore','pipe','pipe']});
 app.stdout.on('data',x=>log+=x);app.stderr.on('data',x=>log+=x);
 let healthy=false;for(let n=0;n<100;n++){try{healthy=(await fetch(base+'/api/health')).ok;if(healthy)break;}catch{}if(app.exitCode!==null)break;await pause(250);}assert.ok(healthy,'local fixture starts');
 // Confirm actual fixture API semantics before attempting graphical checks.
 assert.equal((await fetch(base+'/api/posts/'+target)).status,401,'copied conversation still requires sign-in');
 const fixtureResponse=await fetch(base+'/api/posts/'+target,{headers:{cookie:'nl_session='+readers[0].token}});assert.equal(fixtureResponse.status,200);const fixturePost=(await fixtureResponse.json()).post;
 assert.equal(fixturePost.likeCount,8);assert.equal(fixturePost.boostCount,1);assert.equal(fixturePost.replyCount,2);assert.ok(fixturePost.canSuggestNote);assert.equal(fixturePost.bookmarked,false);assert.deepEqual(fixturePost.reactionCounts,Object.fromEntries(labels.map(k=>[k.toLowerCase(),1])));
 const feedResponse=await fetch(base+'/api/feed?tab=latest',{headers:{cookie:'nl_session='+readers[0].token}});assert.equal(feedResponse.status,200);assert.ok((await feedResponse.json()).posts.some(post=>post.id===target));console.log('PASS actual isolated API fixture: counts, context eligibility and home visibility');
 if(manual){
  console.log(`MANUAL FIXTURE ${base} | home ${base}/ | thread ${base}/p/${target} | synthetic login fixturereader0 / Synthetic-Only-49! | CTRL-C to tear down`);
  await new Promise(r=>{process.once('SIGINT',r);process.once('SIGTERM',r);});
 }else if(process.env.COMPACT_ACTIONS_API_ONLY!=='1'){
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1']});
 if(process.env.COMPACT_ACTIONS_SCREENSHOTS)await mkdir(process.env.COMPACT_ACTIONS_SCREENSHOTS,{recursive:true});
 async function reachable(page,el,viewport,label){const rect=await el.boundingBox();assert.ok(rect,`${label} visible`);assert.ok(rect.x>=-1&&rect.x+rect.width<=viewport+1,`${label} horizontally fits ${JSON.stringify(rect)}`);return rect;}
 async function target44(page,el,viewport,label){const rect=await reachable(page,el,viewport,label);assert.ok(rect.width>=43.9&&rect.height>=43.9,`${label} 44px target ${JSON.stringify(rect)}`);return rect;}
 async function still(page,card,before){const after=await card.evaluate(el=>({scroll:window.scrollY,top:el.getBoundingClientRect().top}));assert.ok(Math.abs(after.scroll-before.scroll)<=3&&Math.abs(after.top-before.top)<=3,`scroll anchor changed ${JSON.stringify({before,after})}`);}
 for(const width of [320,390,1280])for(const path of ['/','/p/'+target]){
  const label=path==='/'?'home':'thread',reader=readers[results.length],context=await browser.newContext({viewport:{width,height:width<500?844:900},isMobile:width<500,hasTouch:width<500,serviceWorkers:'block'});
  try{
   let externalWrites=0,forbiddenWrites=0;
   await context.route('**/*',r=>{const req=r.request(),url=new URL(req.url());if(url.origin!==base){if(!['GET','HEAD'].includes(req.method()))externalWrites++;return r.abort();}if(req.method()==='POST'&&['/api/reports','/api/context-notes','/api/posts'].includes(url.pathname)){forbiddenWrites++;return r.abort();}return r.continue();});
   await context.addCookies([{name:'nl_session',value:reader.token,url:base}]);
   const page=await context.newPage();page.setDefaultTimeout(12000);await page.goto(base+path);
   const card=page.locator('article.post').filter({hasText:fixtureText}).first();await card.getByText(fixtureText,{exact:true}).waitFor();
   const actions=card.locator('.actions'),more=card.getByRole('button',{name:'More post actions',exact:true});
   const redesigned=await more.count()>0,menuAction=async(el)=>{if(redesigned)await more.click();await el.click();};
   const suggest=card.getByRole('button',{name:'Suggest a Context Note',exact:true,includeHidden:redesigned});
   const counts=card.getByRole('button',{name:'Like, 8 total reactions',exact:true});await counts.waitFor();
   const boost=card.getByRole('button',{name: redesigned?'Repost 1':'Boost 1',exact:true}),reply=card.getByRole('button',{name:'Reply 2',exact:true}),quote=card.getByRole('button',{name:'Quote',exact:true,includeHidden:redesigned}),choose=card.getByRole('button',{name:'Choose a reaction',exact:true}),bookmark=card.getByRole('button',{name:'Bookmark',exact:true}),report=card.getByRole('button',{name:'Report',exact:true,includeHidden:redesigned});
   const view=card.locator('.post-view-count');await view.waitFor();
   assert.match(await view.innerText(),/^\d+ views$/);await card.getByRole('link',{name:/^Open(?: post thread)?$/}).evaluate(el=>el.scrollIntoView({block:'center'}));await pause(1600);await actions.evaluate(el=>el.scrollIntoView({block:'center'}));await pause(150);
   // Include the actual context-note control even when outside old .actions.
   const ar=await actions.boundingBox(),sr=redesigned?ar:await suggest.boundingBox();assert.ok(ar&&sr);
   const dimensions=await page.evaluate(()=>({viewport:document.documentElement.clientWidth,scrollWidth:document.documentElement.scrollWidth}));
   const measurements={mode,width,entry:label,actionHeight:Math.round(Math.max(ar.y+ar.height,sr.y+sr.height)-Math.min(ar.y,sr.y)),actionWidth:Math.round(Math.max(ar.x+ar.width,sr.x+sr.width)-Math.min(ar.x,sr.x)),...dimensions,controls:{}};
   const visibleControls=redesigned?{counts,boost,reply,choose,bookmark,more}:{counts,boost,reply,quote,choose,bookmark,report,suggest};
   for(const [name,el] of Object.entries(visibleControls)){const r=await el.boundingBox();assert.ok(r,`${name} visible`);measurements.controls[name]=[Math.round(r.width),Math.round(r.height)];}
   results.push(measurements);console.log('METRIC '+JSON.stringify(measurements));
   if(process.env.COMPACT_ACTIONS_SCREENSHOTS)await page.screenshot({path:join(process.env.COMPACT_ACTIONS_SCREENSHOTS,`${mode}-${label}-${width}.png`)});
   if(baseline)continue;
   assert.equal(await card.locator('.post-action-primary').count(),1);assert.equal(await card.locator('.post-action-secondary').count(),redesigned?0:1);assert.equal(await card.locator('.post-action-controls').count(),1);
   assert.ok(dimensions.scrollWidth<=dimensions.viewport+1,'no page horizontal overflow');
   for(const [name,el] of Object.entries(visibleControls))await target44(page,el,width,name);
   if(redesigned){
    assert.equal(await quote.isVisible(),false);assert.equal(await report.isVisible(),false);assert.equal(await suggest.isVisible(),false);
    const timestamp=card.getByRole('link',{name:'Open post thread',exact:true});
    await target44(page,timestamp,width,'timestamp');assert.match(await timestamp.innerText(),/^\d+[mhd]$/);
    await more.click();const menu=card.getByRole('group',{name:'More post actions',exact:true});await menu.waitFor();
    const copy=menu.getByRole('button',{name:'Copy Link',exact:true});
    assert.equal(await menu.getByRole('button',{name:/^Copy (?:post|text)$/i}).count(),0,'no duplicate text-copy menu action');
    for(const [name,el] of Object.entries({quote,report,suggest,copy}))await target44(page,el,width,name);
    assert.ok(await menu.evaluate(el=>el.contains(document.activeElement)),'focus enters more actions');
    await page.keyboard.press('ArrowDown');assert.ok(await copy.evaluate(el=>document.activeElement===el),'arrow moves focus');
    await page.keyboard.press('Escape');assert.equal(await menu.isVisible(),false);assert.ok(await more.evaluate(el=>document.activeElement===el),'Escape restores more actions focus');
    await more.click();const beforeUrl=page.url();
    // The menu intentionally overlays the body on a narrow phone. Tap the
    // exposed card gutter instead, and prove the actual point hits the card,
    // not a menu action or another covering element.
    const gutter=await card.evaluate(el=>{const r=el.getBoundingClientRect();
      const x=r.left+4,y=(r.top+r.bottom)/2,hit=document.elementFromPoint(x,y);
      return {x,y,exposed:hit===el};});
    assert.ok(gutter.exposed,'actual outside-overlay gutter hits the post itself');
    await page.mouse.click(gutter.x,gutter.y);
    assert.equal(await menu.isVisible(),false);assert.equal(page.url(),beforeUrl,'outside click dismisses without navigating');
    assert.equal(await report.getAttribute('aria-expanded'),'false','outside click did not activate the Report form');
    // A noncollapsed text selection must not trigger card navigation.
    const body=card.getByText(fixtureText,{exact:true});
    await body.evaluate(el=>{const selection=window.getSelection(),range=document.createRange();range.selectNodeContents(el);selection.removeAllRanges();selection.addRange(range);});
    await body.dispatchEvent('click',{button:0,detail:1});assert.equal(page.url(),beforeUrl,'selection does not navigate');
    assert.equal(await page.evaluate(()=>window.getSelection().toString()),fixtureText,'normal text selection remains intact');
    await page.evaluate(()=>window.getSelection().removeAllRanges());
    // Real browser clipboard: copy the canonical Giv'er conversation even
    // from the synthetic local origin, not post text or an embedded URL.
    await context.grantPermissions(['clipboard-read','clipboard-write'],{origin:base});
    await more.click();await copy.scrollIntoViewIfNeeded();
    const copyAnchor=await card.evaluate(el=>({scroll:window.scrollY,top:el.getBoundingClientRect().top}));
    await copy.click();await card.getByText('Post link copied.',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'https://joingiver.ca/p/'+target);
    assert.equal(page.url(),beforeUrl);assert.equal(await menu.isVisible(),false);assert.ok(await more.evaluate(el=>document.activeElement===el),'Copy Link restores menu focus');
    await still(page,card,copyAnchor);
    if(width===390&&label==='home'){
      // Simulate a denied clipboard write after genuine success; keep the
      // original clipboard and present a discoverable manual alternative.
      await page.evaluate(()=>{Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:()=>Promise.reject(new DOMException('Clipboard denied','NotAllowedError'))});});
      try{
        await more.click();await copy.click();await card.getByText('Couldn’t copy the post link. Press and hold or right-click the time beside the name to copy its link.',{exact:true}).waitFor();
        assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'https://joingiver.ca/p/'+target);
        assert.equal(page.url(),beforeUrl);assert.equal(await menu.isVisible(),false);
        assert.equal(await timestamp.getAttribute('href'),'/p/'+target);
      }finally{await page.evaluate(()=>{delete navigator.clipboard.writeText;});}
      await more.click();await copy.click();await card.getByText('Post link copied.',{exact:true}).waitFor();
    }
   }
   const anchor=await card.evaluate(el=>({scroll:window.scrollY,top:el.getBoundingClientRect().top}));
   const viewCount=await view.innerText();
   await choose.click();const picker=card.getByRole('group',{name:'Post reactions'});await picker.waitFor();assert.equal(await picker.getByRole('button').count(),8);await reachable(page,picker,width,'picker');
   for(const name of labels){const option=picker.getByRole('button',{name:`${name}, 1 reactions`,exact:true});await target44(page,option,width,name);assert.equal(await option.getAttribute('aria-pressed'),'false');}
   assert.ok(await picker.evaluate(el=>el.contains(document.activeElement)),'focus enters picker');await page.keyboard.press('Escape');assert.equal(await picker.isVisible(),false);assert.ok(await choose.evaluate(el=>document.activeElement===el),'Escape restores toggle focus');
   await still(page,card,anchor);await choose.click();await picker.getByRole('button',{name:'Skull, 1 reactions',exact:true}).click();
   const skull=card.getByRole('button',{name:'Skull, 9 total reactions',exact:true});await skull.waitFor();await still(page,card,anchor);
   await choose.click();assert.equal(await picker.getByRole('button',{name:'Skull, 2 reactions',exact:true}).getAttribute('aria-pressed'),'true');await picker.getByRole('button',{name:'Skull, 2 reactions',exact:true}).click();await counts.waitFor();await still(page,card,anchor);
   // Real local bookmark toggle (no write to live service).
   for(const desired of [true,false]){const response=page.waitForResponse(r=>new URL(r.url()).pathname===`/api/posts/${target}/react`&&r.request().method()==='POST');await bookmark.click();const result=await response;assert.ok(result.ok());const body=await result.json();assert.equal(body.post.bookmarked,desired);await pause(120);await still(page,card,anchor);}
   await menuAction(report);const select=card.locator('select:has(option[value="doxxing"])');await select.waitFor();assert.deepEqual(await select.locator('option').evaluateAll(es=>es.map(e=>e.value)),categories);
   await select.selectOption('child_safety');await card.getByText(/Do not quote, download, attach, save or forward/).waitFor();await select.selectOption('doxxing');await card.getByPlaceholder('Optional details').waitFor();await card.getByRole('button',{name:'Submit report',exact:true}).waitFor();await menuAction(report);assert.equal(await select.isVisible(),false);
   await menuAction(suggest);await card.getByLabel('Your note').waitFor();await card.getByLabel('Source link').waitFor();await card.getByRole('button',{name:'Send for review',exact:true}).waitFor();await menuAction(suggest);assert.equal(await card.getByLabel('Your note').isVisible(),false);
   for(const [trigger,composerName,placeholder] of [[reply,'Reply to @fixtureauthor','Write a reply'],[quote,'Quote @fixtureauthor','Add your comment']]){
    if(redesigned&&trigger===quote)await menuAction(trigger);else await trigger.click();const composer=card.getByRole('region',{name:composerName,exact:true});await composer.waitFor();const input=composer.getByPlaceholder(placeholder);await input.waitFor();assert.equal(await trigger.getAttribute('aria-expanded'),'true');assert.ok(await input.evaluate(el=>document.activeElement===el),'composer gets focus');await composer.getByRole('button',{name:'Cancel',exact:true}).click();assert.equal(await composer.isVisible(),false);assert.equal(await trigger.getAttribute('aria-expanded'),'false');await page.waitForFunction(el=>document.activeElement===el,await (redesigned&&trigger===quote?more:trigger).elementHandle());
   }
   await counts.waitFor();await boost.waitFor();await reply.waitFor();assert.equal(await view.innerText(),viewCount,'view count unchanged after actions');
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),'no horizontal overflow after opening controls');assert.equal(externalWrites,0);assert.equal(forbiddenWrites,0,'report/context/reply/quote submissions were not performed');
   console.log(`PASS ${label} ${width}: counts, 44px controls/picker, Escape and focus, real local reaction/bookmark toggle, anchor preserved, all report options, context and inline composers.`);
  }finally{await context.close();}
 }
 assert.equal(results.length,6);console.log(`PASS ${mode} six actual entry-point measurements; ${results.length} cases.`);
 }else console.log('API-only fixture check; no browser/layout claim.');
}catch(e){console.error(log);throw e;}
finally{await browser?.close();if(app&&app.exitCode===null){app.kill('SIGTERM');await Promise.race([new Promise(r=>app.once('exit',r)),pause(3000)]);if(app.exitCode===null)app.kill('SIGKILL');}await rm(dir,{recursive:true,force:true});}
