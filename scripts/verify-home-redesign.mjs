// Production Next.js entry point against isolated synthetic PGlite. No live/member data.
// HOME_LAYOUT_MODE=baseline records the exact pre-change layout for comparison.
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {mkdtemp,readdir,readFile,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {createRequire} from 'node:module';
const baseline=process.env.HOME_LAYOUT_MODE==='baseline';
const {chromium}=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH??'.','package.json'))('playwright');
const dir=await mkdtemp(join(tmpdir(),'giver-home-layout-'));
const name='Alex Maple',id=randomUUID(),token=randomBytes(32).toString('base64url'),author=randomUUID(),target=randomUUID();
const snapshotDir=process.env.HOME_LAYOUT_SCREENSHOTS;
if(snapshotDir)await mkdir(snapshotDir,{recursive:true});
let app,browser,log='';
const measurements=[];
const pause=ms=>new Promise(r=>setTimeout(r,ms));
try{
 const db=new PGlite(join(dir,'db'));
 try{
  await db.exec('create table schema_migrations(name text primary key)');
  for(const file of (await readdir('migrations')).filter(x=>x.endsWith('.sql')).sort()){
   await db.exec(await readFile(join('migrations',file),'utf8'));await db.query('insert into schema_migrations(name) values($1)',[file]);
  }
  for(const [uid,handle,display,role] of [[id,'alexmaple',name,'moderator'],[author,'jamieforest','Jamie Forest','user']]){
   await db.query("insert into users(id,handle,display_name,email,password_hash,province,role,age_band,age_declared_at,created_at) values($1,$2,$3,$4,'fixture-only','Belleville, ON',$5,'adult',now(),now()-interval '48 hours')",[uid,handle,display,handle+'@fixture.invalid',role]);
  }
  await db.query('insert into sessions(user_id,token_hash) values($1,$2)',[id,createHash('sha256').update(token).digest('hex')]);
  for(let i=0;i<9;i++)await db.query("insert into posts(id,author_id,body,province,created_at) values($1,$2,$3,'Belleville, ON',now()-($4::int * interval '1 minute'))",[i===0?target:randomUUID(),author,i===0?'What is everyone looking forward to this weekend? A crisp winter walk sounds perfect.':'A friendly synthetic conversation from the Canadian community. Nothing here is a real member post.',22+i]);
 }finally{await db.close();}
 const sock=createServer();await new Promise(r=>sock.listen(0,'127.0.0.1',r));const port=sock.address().port;await new Promise(r=>sock.close(r));
 const base='http://127.0.0.1:'+port,env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:'1',ADMIN_HANDLES:'alexmaple',GIVER_ADULT_ELIGIBILITY:'1',GIVER_APNS_ENABLED:'0',PASSWORD_EMAIL_RECOVERY_ENABLED:'0'};
 for(const key of Object.keys(env))if(/^(DATABASE_URL|FLY_|CURSOR_APP_ID|RESEND_|GIVER_APNS_PRIVATE_KEY|GIPHY_|LIVEKIT_|FREE_NEWS_API|NEWS_API|PODCAST_)/.test(key))delete env[key];
 app=spawn(process.execPath,[resolve('node_modules/next/dist/bin/next'),'start','--port',String(port),'--hostname','127.0.0.1'],{env,stdio:['ignore','pipe','pipe']});
 app.stdout.on('data',x=>log+=x);app.stderr.on('data',x=>log+=x);
 let healthy=false;for(let i=0;i<100;i++){try{healthy=(await fetch(base+'/api/health')).ok;if(healthy)break;}catch{}await pause(200);}assert.ok(healthy,'fixture server health');
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost']});
 for(const width of [320,390,1280])for(const theme of ['dark','light']){
  const context=await browser.newContext({viewport:{width,height:844},isMobile:width<500,hasTouch:width<500,deviceScaleFactor:1,serviceWorkers:'block',reducedMotion:'reduce'});
  try{
   await context.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
   await context.addCookies([{name:'nl_session',value:token,url:base}]);
   await context.addInitScript(({id,theme})=>{localStorage.setItem('nl-theme',theme);localStorage.setItem('giver-install-dismissed','1');localStorage.setItem('giver-aggregate-usage:'+id,'decline');},{id,theme});
   const page=await context.newPage();page.setDefaultTimeout(15000);await page.goto(base);
   const post=page.locator('article.post').first();await post.getByText('What is everyone looking forward to this weekend? A crisp winter walk sounds perfect.',{exact:true}).waitFor();
   await page.evaluate(()=>document.fonts.ready);await page.waitForFunction(t=>document.documentElement.dataset.theme===t,theme);
   const metric=await page.evaluate(()=>{const box=s=>{let e=document.querySelector(s);if(!e)return null;let b=e.getBoundingClientRect();return {top:Math.round(b.top),height:Math.round(b.height),bottom:Math.round(b.bottom),width:Math.round(b.width),scrollWidth:e.scrollWidth,clientWidth:e.clientWidth};};return {firstPost:box('article.post'),header:box('.mobile-top'),tabs:box('.topbar'),filters:box('.chips'),composer:box('.composer'),nav:box('.mobile-nav'),documentWidth:document.documentElement.scrollWidth,windowWidth:innerWidth};});
   const record={width,theme,mode:baseline?'baseline':'draft',...metric};measurements.push(record);
   console.log('HOME_METRIC '+JSON.stringify(record));
   assert.ok(metric.documentWidth<=metric.windowWidth+1,'no document horizontal overflow');
   if(snapshotDir)await page.screenshot({path:join(snapshotDir,`${baseline?'baseline':'draft'}-${width}-${theme}.png`),animations:'disabled'});
   if(baseline)continue;
   const composer=page.locator('.composer').first(),input=composer.getByRole('textbox',{name:'Write a post'});
   assert.equal(await composer.getAttribute('data-composer-expanded'),'false');
   assert.ok(metric.composer.height<=72,'compact composer is one line');
   assert.ok(metric.firstPost.top<300,'first post starts high on screen');
   const chips=page.locator('.chips').first();assert.equal(await chips.evaluate(e=>getComputedStyle(e).flexWrap),'nowrap');assert.equal(await chips.evaluate(e=>getComputedStyle(e).overflowX),'auto');
   assert.deepEqual(await chips.getByRole('button').allTextContents(),['Anywhere','🇨🇦 Canada only','🛖 Cabins','Trending News','Trending','Location']);
   await input.click();assert.equal(await composer.getAttribute('data-composer-expanded'),'true');
   await input.fill('My synthetic draft stays until I clear it.');
   const node=await input.elementHandle();
   await page.getByRole('button',{name:'Following',exact:true}).click();await page.getByRole('button',{name:'Latest',exact:true}).click();
   assert.equal(await input.inputValue(),'My synthetic draft stays until I clear it.');
   assert.ok(await input.evaluate((el,previous)=>el===previous,node),'composer textarea stays mounted while feed changes');
   const media=composer.getByRole('button',{name:'Add photo/video',exact:true}),gif=composer.getByRole('button',{name:'Add GIF',exact:true});
   assert.ok(await media.isVisible());assert.ok(await gif.isVisible());
   const mediaRow=composer.locator('[data-composer-media-controls]');
   assert.deepEqual((await mediaRow.getByRole('button').allTextContents()).map(x=>x.trim()),['Add photo/video','Add GIF']);
   const mediaBounds=await media.boundingBox(),gifBounds=await gif.boundingBox();
   assert.ok(mediaBounds&&gifBounds&&Math.abs(mediaBounds.y-gifBounds.y)<2,'attachment controls use one row');
   assert.ok(mediaBounds.height>=44&&gifBounds.height>=44,'media controls have safe touch targets');
   assert.equal(await composer.locator('input[type="file"]').isVisible(),false,'no permanent native file field');
   assert.equal(await composer.getByText(/File metadata is removed on upload/).count(),0,'no persistent metadata explanation');
   const mediaHint=composer.locator(`[id="${await media.getAttribute('aria-describedby')}"]`);
   assert.equal(await mediaHint.evaluate(el=>getComputedStyle(el).position),'absolute','accessible limits do not reserve layout');
   assert.ok((await mediaHint.boundingBox()).height<=1.5);
   if(snapshotDir&&width===390&&theme==='dark')await composer.screenshot({path:join(snapshotDir,'expanded-composer-390-dark.png'),animations:'disabled'});
   assert.ok(await composer.getByRole('button',{name:'Full Send',exact:true}).isVisible());
   await input.fill('');await composer.getByRole('button',{name:'Collapse',exact:true}).click();assert.equal(await composer.getAttribute('data-composer-expanded'),'false');
   await composer.getByRole('button',{name:'Expand post composer',exact:true}).click();
   assert.equal(await composer.getAttribute('data-composer-expanded'),'true');
   assert.ok(await input.evaluate(el=>document.activeElement===el),'keyboard accessible expand focuses existing textbox');
   await composer.getByRole('button',{name:'Collapse',exact:true}).click();
   await chips.getByRole('button',{name:'Location',exact:true}).click();
   const location=page.getByLabel('Filter by city, region or country (optional)');await location.fill('Belleville, ON');await page.getByRole('button',{name:'Apply location',exact:true}).click();
   await page.waitForURL(u=>u.searchParams.get('location')==='Belleville, ON');await post.waitFor();assert.equal(await location.isVisible(),false);
   await chips.getByRole('button',{name:'Anywhere',exact:true}).click();await page.waitForURL(u=>!u.searchParams.has('location'));
   if(width<500){
    const nav=page.locator('.mobile-nav');assert.deepEqual(await nav.getByRole('link').evaluateAll(es=>es.map(e=>[e.textContent.trim(),e.getAttribute('href')])),[['Home','/'],['Search','/search'],['Messages','/messages'],['Trending','/news'],['Saved','/bookmarks']]);
    const sizes=await nav.getByRole('link').evaluateAll(es=>es.map(e=>[e.getBoundingClientRect().width,e.getBoundingClientRect().height]));assert.ok(sizes.every(([w,h])=>w>=43.9&&h>=43.9),'44px bottom targets');assert.ok(Math.max(...sizes.map(x=>x[0]))-Math.min(...sizes.map(x=>x[0]))<2,'even tabs');
    await page.getByRole('link',{name:"Giv'er home",exact:true}).waitFor();
    const account=page.getByRole('button',{name:'Account menu for '+name,exact:true}).filter({visible:true});
    await account.focus();await account.press('Enter');
    const menu=page.getByRole('navigation',{name:'Account and community',exact:true});await menu.waitFor();
    for(const label of ['Privacy','Safety Center','Cabins','Moderator tools','Admin'])assert.ok(await menu.getByRole('link',{name:label,exact:true}).isVisible(),label);
    for(const label of [theme==='dark'?'Light':'Dark','Sign out'])assert.ok(await menu.getByRole('button',{name:label,exact:true}).isVisible(),label);
    await page.keyboard.press('Escape');assert.equal(await account.getAttribute('aria-expanded'),'false');assert.ok(await account.evaluate(el=>document.activeElement===el));
   }
   await page.evaluate(()=>document.documentElement.style.fontSize='150%');assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'zoom has no document horizontal overflow');
   console.log('PASS Home visual '+width+' '+theme+' compact composer, filters, menu and zoom');
  }finally{await context.close();}
 }
 if(process.env.HOME_LAYOUT_METRICS)await writeFile(process.env.HOME_LAYOUT_METRICS,JSON.stringify(measurements,null,2));
 console.log('PASS all six actual Home screenshots/measurements');
}catch(e){console.error(log.slice(-10000));throw e;}
finally{await browser?.close();if(app&&app.exitCode===null){app.kill('SIGTERM');await Promise.race([new Promise(r=>app.once('exit',r)),pause(3000)]);if(app.exitCode===null)app.kill('SIGKILL');}await rm(dir,{recursive:true,force:true});}
