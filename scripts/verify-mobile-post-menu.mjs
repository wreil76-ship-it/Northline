// Production-build local fixture, no external requests or real member data.
// MENU_BASELINE=1 records old geometry; normal mode fails any clipped action.
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {mkdtemp,readdir,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {createRequire} from 'node:module';
const {chromium}=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH??'.','package.json'))('playwright');
const baseline=process.env.MENU_BASELINE==='1', dir=await mkdtemp(join(tmpdir(),'giver-mobile-menu-'));
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let browser,app,log='',cases=0,clipped=0,touchScrollCases=0;
const dbPath=join(dir,'db'), entries=[];
try {
 const db=new PGlite(dbPath);
 let owner,peer;
 try {
  await db.exec('create table schema_migrations(name text primary key)');
  for(const name of (await readdir('migrations')).filter(n=>n.endsWith('.sql')).sort()){
   await db.exec(await readFile(join('migrations',name),'utf8'));
   await db.query('insert into schema_migrations(name) values($1)',[name]);
  }
  async function user(handle){const id=randomUUID(),token=randomBytes(32).toString('base64url');
    await db.query("insert into users(id,handle,display_name,email,password_hash,visibility,created_at,age_band,age_declared_at) values($1,$2,$2,$3,'synthetic-only','public',now()-interval '48 hours','adult',now())",[id,handle,handle+'@fixture.invalid']);
    await db.query('insert into sessions(user_id,token_hash) values($1,$2)',[id,createHash('sha256').update(token).digest('hex')]);return{id,token};}
  owner=await user('fixtureowner');peer=await user('fixturepeer');
  await db.query("insert into cabin_members(cabin_id,user_id) values('hockey',$1)",[owner.id]);
  for(const [si,size] of [[320,568],[390,844],[320,360],[760,500],[1280,800]].entries()) for(const kind of ['home','thread','cabin']){
   const cabin=kind==='cabin'?['hockey','cooking','gaming','local-news','canadian-politics'][si]:null; if(cabin)await db.query('insert into cabin_members(cabin_id,user_id) values($1,$2) on conflict do nothing',[cabin,owner.id]);const id=randomUUID(),body='Synthetic disposable menu '+size.join('x')+' '+kind;
   await db.query("insert into posts(id,author_id,body,created_at,cabin_id) values($1,$2,$3,now()-interval '2 minutes',$4)",[id,owner.id,body,cabin]);
   entries.push({id,body,kind,size,cabin});
  }
  for(let i=0;i<8;i++)await db.query("insert into posts(author_id,body,created_at) values($1,$2,now()-($3*interval '1 minute'))",[peer.id,'Synthetic filler '+i,5+i]);
 } finally {await db.close();}
 const socket=createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));const base='http://127.0.0.1:'+port;
 const env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:'1',GIVER_ADULT_ELIGIBILITY:'1',GIVER_APNS_ENABLED:'0',PASSWORD_EMAIL_RECOVERY_ENABLED:'0'};
 for(const key of Object.keys(env))if(/^(DATABASE_URL|FLY_|CURSOR_APP_ID|RESEND_|GIVER_APNS_PRIVATE_KEY|GIPHY_|LIVEKIT_|FREE_NEWS_API|NEWS_API|PODCAST_|ADMIN_HANDLES)/.test(key))delete env[key];
 app=spawn(process.execPath,[resolve('node_modules/next/dist/bin/next'),'start','--port',String(port),'--hostname','127.0.0.1'],{env,stdio:['ignore','pipe','pipe']});
 app.stdout.on('data',x=>log+=x);app.stderr.on('data',x=>log+=x);
 let healthy=false;for(let i=0;i<120;i++){try{healthy=(await fetch(base+'/api/health')).ok;if(healthy)break;}catch{}if(app.exitCode!==null)break;await delay(250);}assert.ok(healthy,'isolated local server starts');
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1']});
 for(const {id,body,kind,cabin,size:[width,height]} of entries){
  const context=await browser.newContext({viewport:{width,height},isMobile:width<=760,hasTouch:width<=760,serviceWorkers:'block',deviceScaleFactor:1});
  try{
   let deletes=0;
   await context.route('**/*',r=>{const req=r.request(),url=new URL(req.url());if(url.origin!==base)return r.abort();if(req.method()==='DELETE'){deletes++;assert.equal(url.pathname,'/api/posts/'+id);}return r.continue();});
   await context.addCookies([{name:'nl_session',value:owner.token,url:base},{name:'nl_csrf',value:'synthetic-csrf',url:base}]);
   const page=await context.newPage();page.setDefaultTimeout(12000);await page.goto(base+(kind==='home'?'/':kind==='cabin'?'/cabins/'+cabin:'/p/'+id));
   const card=page.locator('article.post').filter({hasText:body}).first();await card.getByText(body,{exact:true}).waitFor();
   const more=card.getByRole('button',{name:'More post actions',exact:true}); const menu=card.getByRole('group',{name:'More post actions',exact:true});
   const deleteButton=menu.getByRole('button',{name:'Delete post',exact:true});
   // Test both top and bottom edge: select a reachable trigger between sticky
   // header and fixed bottom navigation. Use real touch/mouse, not click auto-scroll.
   const hit=async loc=>loc.evaluate(el=>{const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return{x,y,w:r.width,h:r.height,hit:el.contains(document.elementFromPoint(x,y)),fullHit:el.contains(document.elementFromPoint(x,r.top+2))&&el.contains(document.elementFromPoint(x,r.bottom-2))};});
   const tap=async (x,y)=>width<=760?page.touchscreen.tap(x,y):page.mouse.click(x,y);
   for(const fraction of [0.18,0.72]){
    await more.evaluate((el,fraction)=>{const h=window.visualViewport?.height??innerHeight;const r=el.getBoundingClientRect();window.scrollBy(0,r.top-h*fraction);},fraction);
    await delay(150);
    let m=await hit(more);
    if(!m.hit){await more.scrollIntoViewIfNeeded();m=await hit(more);}
    assert.ok(m.hit,'reachable trigger '+kind+' '+width+'x'+height);
    await tap(m.x,m.y);await menu.waitFor();
    await deleteButton.waitFor();
    // A real scrollable menu must expose its last action without moving the document.
    let geom=await menu.evaluate(el=>{const r=el.getBoundingClientRect(),inset=window.visualViewport?.offsetTop??0,vh=window.visualViewport?.height??innerHeight;return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,scrollHeight:el.scrollHeight,clientHeight:el.clientHeight,viewportTop:inset,viewportBottom:inset+vh,bodyScroll:scrollY,navTop:document.querySelector('.mobile-nav')?.getBoundingClientRect().top??null,clipParent:el.closest('.main')?.getBoundingClientRect().bottom??null};});
    if(!baseline&&width<=760&&geom.scrollHeight>geom.clientHeight+2){
      // Actual touch scroll (not clicking a target that auto-scrolls into
      // view). Browser-injected finger input exercises the scroll container
      // and confirms the user can reach the last action without body scroll.
      const cdp=await context.newCDPSession(page);
      try{
        const x=(geom.left+geom.right)/2,start=geom.bottom-12,end=geom.top+12;
        for(let swipe=0;swipe<5;swipe++){
          await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y:start}]});
          for(let step=1;step<=8;step++){
            await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:start+(end-start)*step/8}]});await delay(20);
          }
          await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await delay(180);
          if(await menu.evaluate(el=>el.scrollTop>=el.scrollHeight-el.clientHeight-1))break;
        }
        assert.ok(await menu.evaluate(el=>el.scrollTop>0&&el.scrollTop>=el.scrollHeight-el.clientHeight-1),'finger scroll reaches last action');
        touchScrollCases++;
      }finally{await cdp.detach();}
    }else await menu.evaluate(el=>{el.scrollTop=el.scrollHeight;});
    await delay(100);
    let d=await hit(deleteButton);
    const bodyAfter=await page.evaluate(()=>scrollY);
    const navClear=width>760||geom.navTop<=0||geom.bottom<=geom.navTop-3;
    const ok=navClear&&d.hit&&d.fullHit&&d.w>=43.9&&d.h>=43.9&&Math.abs(bodyAfter-geom.bodyScroll)<=1&&geom.left>=0&&geom.right<=width+1&&geom.top>=geom.viewportTop-1&&geom.bottom<=geom.viewportBottom+1;
    console.log((ok?'REACHABLE ':'CLIPPED_OR_OBSTRUCTED ')+JSON.stringify({kind,width,height,fraction,geom,navClear,delete:d}));
    if(!ok){clipped++;if(!baseline)assert.fail('Delete is visually clipped or not hit-testable');}
    await page.keyboard.press('Escape');assert.equal(await menu.isVisible(),false);assert.ok(await more.evaluate(el=>document.activeElement===el),'Escape restores trigger focus');
   }
   if(!baseline){
    await more.click();await menu.waitFor();await page.keyboard.press('End');
    assert.ok(await deleteButton.evaluate(el=>document.activeElement===el),'keyboard End reaches Delete');
    let d=await hit(deleteButton);assert.ok(d.hit,'Delete hit-test after End');
    let cancelled=0;page.once('dialog',async dlg=>{assert.match(dlg.message(),/Delete this post/);cancelled++;await dlg.dismiss();});
    await tap(d.x,d.y);await delay(120);assert.equal(cancelled,1);assert.equal(deletes,0,'cancel did not delete');assert.ok(await card.getByText(body,{exact:true}).isVisible(),'cancel keeps post');
    await more.click();await menu.waitFor();await menu.evaluate(el=>{el.scrollTop=el.scrollHeight;});await delay(100);
    d=await hit(deleteButton);assert.ok(d.hit,'Delete physically tappable before confirmation');
    page.once('dialog',async dlg=>{assert.match(dlg.message(),/Delete this post/);await dlg.accept();});
    const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/posts/'+id&&r.request().method()==='DELETE');
    await tap(d.x,d.y);assert.equal((await response).status(),200);assert.equal(deletes,1);
    let gone=await fetch(base+'/api/posts/'+id,{headers:{cookie:'nl_session='+peer.token}});assert.equal(gone.status,404,'synthetic deleted post unavailable to other member');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),'no horizontal overflow');
   }
   cases++;
  }finally{await context.close();}
 }
 assert.equal(cases,entries.length);
 if(baseline){assert.ok(clipped>0,'must reproduce obstructed/clipped menu on unchanged live baseline');console.log('BASELINE reproduced '+clipped+' clipped or nav-overlapping positions across '+cases+' actual entry points');}
 else{assert.equal(clipped,0);assert.ok(touchScrollCases>0,'actual overflowing mobile touch-scroll covered');console.log('PASS '+touchScrollCases+' actual mobile touch-scroll positions; '+cases+' actual mobile/desktop home/thread/cabin cases, cancellation, positive delete, keyboard focus, no page scroll during menu scroll');}
}catch(e){console.error(log);throw e;}
finally{await browser?.close();if(app&&app.exitCode===null){app.kill('SIGTERM');await Promise.race([new Promise(r=>app.once('exit',r)),delay(3000)]);if(app.exitCode===null)app.kill('SIGKILL');}await rm(dir,{recursive:true,force:true});}
