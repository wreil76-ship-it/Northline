import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
const DRIVER=process.env.PLAYWRIGHT_DRIVER_PATH;
assert(DRIVER,"isolated browser driver location required");
const {chromium}=createRequire(join(DRIVER,"package.json"))("playwright");
const BASE=process.env.BASE_URL ?? "http://127.0.0.1:3118";
assert.equal(new URL(BASE).hostname,"127.0.0.1");
const password=randomBytes(12).toString("base64url")+"A1";
const dob=(years)=>{const d=new Date();return new Date(Date.UTC(d.getUTCFullYear()-years,d.getUTCMonth(),Math.min(d.getUTCDate(),28))).toISOString().slice(0,10)};
const headers={origin:BASE,"sec-fetch-site":"same-origin"};
const browser=await chromium.launch({headless:true});
const mobile={viewport:{width:390,height:844},isMobile:true,hasTouch:true};
async function account(handle,existing=false){
  const context=await browser.newContext(mobile);
  const response=existing
    ? await context.request.post(BASE+"/api/auth/login",{headers,data:{login:handle,password:"Local-isolated-owner-1A!"}})
    : await context.request.post(BASE+"/api/auth/signup",{headers,data:{handle,displayName:handle,email:handle+"@example.invalid",password,birthDate:dob(35)}});
  assert.equal(response.status(),200);
  const me=await context.request.get(BASE+"/api/me",{headers});
  const user=await me.json();
  const account={context,csrf:user.csrf};
  if(existing) { assert.equal(user.user.agePolicy.access,"declare");await write(account,"/api/age/declaration",{birthDate:dob(35)}); }
  else assert.equal(user.user.agePolicy.access,"normal");
  return account;
}
async function write(account,path,data){
  const res=await account.context.request.post(BASE+path,{headers:{...headers,"x-csrf-token":account.csrf},data});
  assert(res.ok(),path+" failed: "+res.status());
  return res.json();
}
try{
  const owner=await account("uiowner",true),reviewer=await account("uistaff");
  await write(owner,"/api/admin/moderator",{handle:"uistaff",role:"moderator"});
  const reviewedText="Thank you to our community volunteers for helping neighbours.";
  await write(owner,"/api/posts",{body:reviewedText});
  const staffPage=await reviewer.context.newPage();
  await staffPage.goto(BASE+"/youth-review");
  await staffPage.getByRole("heading",{name:"Youth feed review"}).waitFor();
  const card=staffPage.locator("article").filter({hasText:reviewedText});
  await card.getByRole("checkbox").check();
  await card.getByRole("button",{name:"Approve for youth feed"}).click();
  await card.getByRole("button",{name:"Remove from youth feed"}).waitFor();
  const teenContext=await browser.newContext(mobile);
  const page=await teenContext.newPage();
  await page.goto(BASE);
  await page.getByRole("button",{name:"Need an account? Sign up"}).click();
  await page.getByLabel("Birth date").fill(dob(11));
  await page.getByPlaceholder("Display name",{exact:true}).fill("Synthetic Teen");
  await page.getByPlaceholder("Handle",{exact:true}).fill("uiteen");
  await page.getByPlaceholder("Email",{exact:true}).fill("uiteen@example.invalid");
  await page.getByPlaceholder("Password, 10+ characters with a letter and number").fill(password);
  await page.getByRole("button",{name:"Sign up",exact:true}).click();
  await page.getByText("You are not eligible to create an account.",{exact:true}).waitFor();
  await page.getByLabel("Birth date").fill(dob(15));
  await page.getByRole("button",{name:"Sign up",exact:true}).click();
  await page.getByRole("button",{name:"I saved these codes"}).click();
  await page.getByRole("heading",{name:"Reviewed Campfire"}).waitFor();
  await page.getByText(reviewedText,{exact:true}).waitFor();
  for(const name of ["Messages","Search","Notifications","Latest","Following","Campfire"]){
    assert.equal(await page.getByRole("link",{name,exact:true}).count(),0,name+" link should not be rendered for teen");
  }
  assert.equal(await page.getByText("@uiowner",{exact:true}).count(),0,"author identity must not be rendered");
  assert.equal(await page.getByRole("link",{name:"Download my data"}).count(),1);
  assert.equal(await page.getByRole("link",{name:"Account recovery"}).count(),1);
  // Restricted human route redirects to reviewed home even when typed directly.
  await page.goto(BASE+"/messages");
  await page.getByRole("heading",{name:"Reviewed Campfire"}).waitFor();
  const post=page.locator("article").filter({hasText:reviewedText});
  await post.getByRole("button",{name:"Report",exact:true}).click();
  await post.getByLabel("Reason").selectOption("spam");
  await post.getByRole("button",{name:"Send private report"}).click();
  await page.getByText("Report received. The post has been removed from this feed for review.",{exact:true}).waitFor();
  assert.equal(await page.getByText(reviewedText,{exact:true}).count(),0);
  const feed=await teenContext.request.get(BASE+"/api/feed",{headers});assert.equal(feed.status(),403);
  const ownExport=await teenContext.request.get(BASE+"/api/export",{headers});assert.equal(ownExport.status(),200);
  assert(!JSON.stringify(await ownExport.json()).includes(dob(15)),"exact birth date must not appear in export");
  console.log("Youth browser checks passed: independent staff review UI, under-13 signup rejection, teen signup and private UI, absent adult tabs/author, direct-route restriction, reporting and account controls.");
}finally{await browser.close();}
