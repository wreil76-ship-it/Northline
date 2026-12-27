// Synthetic content only. All external requests are intercepted; no real provider media is loaded.
import assert from "node:assert/strict";
import {parseSocialVideo,firstSocialVideo} from "../src/lib/social-video.ts";
import {detectPii,effectivePublicPiiFlags} from "../src/lib/pii.ts";
import {stripTypeScriptTypes} from "node:module";
import {pathToFileURL} from "node:url";
import {PGlite} from "@electric-sql/pglite";
import {randomUUID,randomBytes,createHash} from "node:crypto";
import {mkdtemp,readdir,readFile,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {spawn} from "node:child_process";
import {createServer} from "node:net";
import {createRequire} from "node:module";

const fb="https://www.facebook.com/synthetic/videos/123456789012345/?tracking=synthetic-only";
const ig="https://www.instagram.com/reel/Synthetic123/?igsh=synthetic-only";
const tt="https://www.tiktok.com/@synthetic.video/video/1234567890123456789";
const ttShort="https://vm.tiktok.com/SyntheticTt123/?tracking=synthetic-only";
const ttUnavailable="https://vt.tiktok.com/UnavailableTt123/";
const ttId="1234567890123456789";
for(const url of [fb,"https://www.facebook.com/reel/123456789012345","https://m.facebook.com/watch/?v=123456789012345",ig,"https://instagram.com/p/Synthetic123"]){
  const v=parseSocialVideo(url);assert.ok(v,url);assert.ok(!v.frame.includes("synthetic-only"));
  assert.equal(new URL(v.frame).hostname,v.provider==="Facebook"?"www.facebook.com":"www.instagram.com");
}
for(const url of ["http://facebook.com/reel/123","https://facebook.com.evil.invalid/reel/123","https://facebook.com@evil.invalid/reel/123","https://evil@facebook.com/reel/123","https://facebook.com:8080/reel/123","https://www.facebook.com/groups/123/videos/456","https://fb.watch/abc","https://facebook.com/share/p/abcdef","https://instagram.com/direct/inbox","https://instagram.com/reel/hello%2Fworld","https://facebook.com/watch?v=123&v=456","https://www.instagram.com/p/abc/embed/","https://example.invalid/?next="+ig])assert.equal(parseSocialVideo(url),null,url);
assert.equal(firstSocialVideo("Nested https://evil.invalid/?next="+ig),null);
assert.equal(firstSocialVideo("A post ("+ig+").").provider,"Instagram");
assert.equal(firstSocialVideo(ig+" "+fb).provider,"Instagram");
// Reproduce Facebook mobile Share links redirecting to a story.php permalink.
const short="https://www.facebook.com/share/v/SyntheticShare123/?tracking=not-forwarded";
const canonical="https://www.facebook.com/story.php?story_fbid=123456789012345&id=456789012345";
const mobileShort="https://www.facebook.com/share/v/MobileRedirect123/";
const mobileCanonical="https://www.facebook.com/story.php?story_fbid=123456789012346&id=456789012345";
const blankVideo="https://www.facebook.com/reel/987654321012345/";
assert.equal(parseSocialVideo(short).short,true);
assert.ok(parseSocialVideo("https://fb.watch/SyntheticShare123/").short);
assert.equal(parseSocialVideo(canonical+"&rdid=tracking").url,canonical);
assert.equal(new URL(parseSocialVideo(canonical).frame).searchParams.get("width"),"552");
assert.equal(new URL(parseSocialVideo(canonical).frame).searchParams.get("height"),"500");
const source=await readFile("src/lib/facebook-share.ts","utf8");
const moduleText=stripTypeScriptTypes(source,{mode:"strip"})
  .replace('"./social-video"',JSON.stringify(pathToFileURL(resolve("src/lib/social-video.ts")).href));
const {resolveFacebookShare}=await import("data:text/javascript;base64,"+Buffer.from(moduleText).toString("base64"));
const calls=[];
const fake=async(url,opts)=>{
  calls.push([url,opts]);assert.equal(opts.redirect,"manual");assert.equal(opts.credentials,"omit");
  if(opts.method==="HEAD")return new Response(null,{status:302,headers:{location:canonical+"&rdid=not-forwarded"}});
  assert.equal(new URL(url).hostname,"graph.facebook.com");assert.equal(new URL(url).pathname,"/v27.0/oembed_post");
  assert.equal(new URL(url).searchParams.get("url"),canonical);
  return Response.json({provider_name:"Facebook",html:'<iframe src="https://www.facebook.com/plugins/post.php?width=552&amp;height=500&amp;href='+encodeURIComponent(canonical)+'"></iframe>'});
};
const resolved=await resolveFacebookShare(short,fake);assert.equal(resolved.url,canonical);assert.equal(resolved.post,true);assert.equal(calls.length,2);
assert.equal(calls[0][0],"https://www.facebook.com/share/v/SyntheticShare123/");
for(const location of ["https://127.0.0.1/reel/123","https://evil.invalid/reel/123","https://www.facebook.com/login.php","https://www.facebook.com/share/v/SyntheticShare123/"]){
  let n=0;assert.equal(await resolveFacebookShare(short,async()=>{n++;return new Response(null,{status:302,headers:{location}});}),null);assert.equal(n,1);
}
assert.equal(await resolveFacebookShare(short,async(_url,opts)=>opts.method==="HEAD"
  ?new Response(null,{status:302,headers:{location:canonical}})
  :Response.json({provider_name:"Facebook",html:'<iframe src="https://evil.invalid/"></iframe>'})),null);
assert.equal(await resolveFacebookShare(short,async(_url,opts)=>opts.method==="HEAD"
  ?new Response(null,{status:302,headers:{location:canonical}})
  :Response.json({error:{message:"not public"}},{status:400})),null);

const reelShort="https://www.facebook.com/share/r/ReelFallback123/?mibextid=ignored";
const reelCanonical="https://www.facebook.com/reel/123456789012346/";
// Facebook Reel regression: oembed_video returns a generic HTTP 500 (OAuth
// code 1), but oembed_post provides an official post iframe for the same reel.
const genericError={error:{type:"OAuthException",code:1,message:"An unknown error has occurred."}};
const reelMeta=(kind="post",href=reelCanonical,host="www.facebook.com")=>({provider_name:"Facebook",type:"rich",html:'<iframe src="https://'+host+'/plugins/'+kind+'.php?width=552&amp;height=500&amp;href='+encodeURIComponent(href)+'"></iframe>'});
const reelCalls=[];
const reelResult=await resolveFacebookShare(reelShort,async(u,o)=>{
  reelCalls.push(u);assert.equal(o.redirect,"manual");assert.equal(o.credentials,"omit");assert.equal(o.referrerPolicy,"no-referrer");
  if(o.method==="HEAD"){assert.equal(u,"https://www.facebook.com/share/r/ReelFallback123/");return new Response(null,{status:302,headers:{location:reelCanonical+"?rdid=strip-me"}});}
  const parsed=new URL(u);assert.equal(parsed.origin,"https://graph.facebook.com");assert.equal(parsed.searchParams.get("url"),reelCanonical);
  assert.equal(parsed.searchParams.get("omitscript"),"true");assert.equal(parsed.searchParams.get("useiframe"),"true");
  if(parsed.pathname==="/v27.0/oembed_video")return Response.json(genericError,{status:500});
  assert.equal(parsed.pathname,"/v27.0/oembed_post");return Response.json(reelMeta());
});
assert.equal(reelCalls.length,3);assert.equal(reelResult.url,reelCanonical);
assert.equal(new URL(reelResult.frame).pathname,"/plugins/video.php");
assert.equal(new URL(reelResult.frame).searchParams.get("href"),reelCanonical);
assert.equal(new URL(reelResult.frame).searchParams.get("autoplay"),"false");
assert.ok(!reelResult.post&&!reelResult.short,"the canonical URL-only native/web contract is unchanged");
// A normal official video result remains preferred and does not trigger a second metadata request.
let normalCalls=0;
const normalReel=await resolveFacebookShare(reelShort,async(_u,o)=>{normalCalls++;return o.method==="HEAD"?new Response(null,{status:302,headers:{location:reelCanonical}}):Response.json(reelMeta("video"));});
assert.equal(normalCalls,2);assert.equal(normalReel.url,reelCanonical);
// Never try another endpoint after explicit content/auth/rate-limit responses,
// invalid video metadata, non-generic 500, or non-reel URLs.
for(const [status,payload] of [
  [400,genericError],[401,genericError],[403,genericError],[404,genericError],[410,genericError],[429,genericError],[503,genericError],
  [500,{error:{type:"OAuthException",code:1,message:"Access denied"}}],
  [500,{error:{type:"OAuthException",code:100,message:"Invalid permissions"}}],
  [500,{error:{...genericError.error,error_subcode:33}}],[500,{error:{...genericError.error,error_user_msg:"This content is restricted"}}],
  [500,null],[500,{error:{type:"OAuthException",code:1,message:"x".repeat(66000)}}],
  [200,reelMeta("video","https://www.facebook.com/reel/1/")]
]){
  let count=0;assert.equal(await resolveFacebookShare(reelShort,async(_u,o)=>{count++;return o.method==="HEAD"?new Response(null,{status:302,headers:{location:reelCanonical}}):Response.json(payload,{status});}),null);
  assert.equal(count,2,"no alternate endpoint after explicit denial/invalid metadata");
}
let nonReelCalls=0;assert.equal(await resolveFacebookShare(short,async(_u,o)=>{nonReelCalls++;return o.method==="HEAD"?new Response(null,{status:302,headers:{location:"https://www.facebook.com/video.php?v=123"}}):Response.json(genericError,{status:500});}),null);assert.equal(nonReelCalls,2);
// Alternate metadata still has to point to the exact verified canonical reel on the official Facebook post plugin.
for(const bad of [reelMeta("post","https://www.facebook.com/reel/1/"),reelMeta("post",reelCanonical,"facebook.com.evil.invalid"),reelMeta("video"),{...reelMeta(),provider_name:"Other"},{...reelMeta(),type:"photo"},{provider_name:"Facebook",html:"x".repeat(66000)},null]){
  let count=0;const value=await resolveFacebookShare(reelShort,async(u,o)=>{count++;if(o.method==="HEAD")return new Response(null,{status:302,headers:{location:reelCanonical}});return new URL(u).pathname==="/v27.0/oembed_video"?Response.json(genericError,{status:500}):Response.json(bad);});
  assert.equal(value,null);assert.equal(count,3);
}
let deniedAlternate=0;assert.equal(await resolveFacebookShare(reelShort,async(u,o)=>{deniedAlternate++;if(o.method==="HEAD")return new Response(null,{status:302,headers:{location:reelCanonical}});return new URL(u).pathname==="/v27.0/oembed_video"?Response.json(genericError,{status:500}):Response.json({error:{message:"not public"}},{status:403});}),null);assert.equal(deniedAlternate,3);

// TikTok's documented /player/v1/{post_id} URL, consent-independent parsing only.
for(const u of [tt,tt+"?playlist=not-forwarded&tracking=synthetic-only",tt.replace("www.","")+"/"]){
  const v=parseSocialVideo(u);assert.equal(v.provider,"TikTok");assert.equal(v.url,tt);
  const f=new URL(v.frame);assert.equal(f.origin,"https://www.tiktok.com");assert.equal(f.pathname,"/player/v1/"+ttId);
  assert.equal(f.searchParams.get("autoplay"),"0");assert.equal(f.searchParams.get("controls"),"1");
  assert.ok(!f.searchParams.has("playlist")&&!v.frame.includes("synthetic-only"));
}
for(const u of [ttShort,ttUnavailable,"https://www.tiktok.com/t/SyntheticTt123/?tracking=strip","https://tiktok.com/t/SyntheticTt123/"]){
  const v=parseSocialVideo(u);assert.equal(v.provider,"TikTok");assert.ok(v.short);assert.equal(v.frame,"");assert.ok(!v.url.includes("?"));
}
for(const u of ["http://vm.tiktok.com/SyntheticTt123/","https://vm.tiktok.com.evil.invalid/SyntheticTt123/","https://evil@vm.tiktok.com/SyntheticTt123/","https://www.tiktok.com:8443/@foo/video/123","https://www.tiktok.com/@foo/photo/123","https://www.tiktok.com/@foo/live","https://www.tiktok.com/player/v1/123","https://www.tiktok.com/@foo/video/1%2F2","https://vt.tiktok.com/redirect/abc","https://www.tiktok.com/@foo/video/123/photo","https://www.tiktok.com/@foo/video/abc","https://vm.tiktok.com/abc","https://m.tiktok.com/@foo/video/123","https://example.invalid/?u="+tt])assert.equal(parseSocialVideo(u),null,u);
assert.equal(firstSocialVideo("Nested https://evil.invalid/?next="+tt),null);
assert.equal(firstSocialVideo("A post ("+tt+").").provider,"TikTok");
const ttSource=await readFile("src/lib/tiktok-share.ts","utf8");
const ttModule=stripTypeScriptTypes(ttSource,{mode:"strip"}).replace('"./social-video"',JSON.stringify(pathToFileURL(resolve("src/lib/social-video.ts")).href));
const {resolveTikTokShare}=await import("data:text/javascript;base64,"+Buffer.from(ttModule).toString("base64"));
const ttMetadata={provider_name:"TikTok",type:"video",embed_product_id:ttId,html:'<iframe src="https://www.tiktok.com/player/v1/'+ttId+'?autoplay=1&amp;muted=1"></iframe>'};
const ttCalls=[];
const ttResolved=await resolveTikTokShare(ttShort,async(url,opts)=>{
  ttCalls.push(url);assert.equal(opts.redirect,"manual");assert.equal(opts.credentials,"omit");assert.equal(opts.referrerPolicy,"no-referrer");
  if(opts.method==="HEAD")return new Response(null,{status:302,headers:{location:url.includes("vm.tiktok.com")?"https://www.tiktok.com/t/Intermediate123/?tracking=strip":tt+"?tracking=strip"}});
  assert.equal(new URL(url).origin,"https://www.tiktok.com");assert.equal(new URL(url).pathname,"/oembed");
  assert.equal(new URL(url).searchParams.get("url"),tt);return Response.json(ttMetadata);
});
assert.equal(ttResolved.url,tt);assert.equal(new URL(ttResolved.frame).searchParams.get("autoplay"),"0");
assert.deepEqual(ttCalls.slice(0,2),["https://vm.tiktok.com/SyntheticTt123/","https://www.tiktok.com/t/Intermediate123/"]);
for(const location of ["https://127.0.0.1/@x/video/12","https://evil.invalid/@x/video/12","https://www.tiktok.com/login","https://www.tiktok.com/@foo/photo/123","https://www.facebook.com/reel/123","https://vm.tiktok.com/SyntheticTt123/","https://www.tiktok.com:8443/@foo/video/123"]){
  let n=0;assert.equal(await resolveTikTokShare(ttShort,async()=>{n++;return new Response(null,{status:302,headers:{location}});}),null);assert.equal(n,1);
}
for(const meta of [null,{...ttMetadata,type:"photo"},{...ttMetadata,embed_product_id:"1"},{...ttMetadata,html:'<iframe src="https://evil.invalid/player/v1/'+ttId+'"></iframe>'},{...ttMetadata,html:'<iframe src="https://www.tiktok.com/player/v1/1"></iframe>'}]){
  assert.equal(await resolveTikTokShare(ttShort,async(_u,o)=>o.method==="HEAD"?new Response(null,{status:302,headers:{location:tt}}):Response.json(meta)),null);
}
// Official legacy oEmbed blockquote is validated as metadata only, never rendered.
const oldTT=await resolveTikTokShare(ttShort,async(_u,o)=>o.method==="HEAD"?new Response(null,{status:302,headers:{location:tt}}):Response.json({provider_name:"TikTok",type:"video",html:'<blockquote class="tiktok-embed" cite="'+tt+'" data-video-id="'+ttId+'"></blockquote><script src="https://www.tiktok.com/embed.js"></script>'}));
assert.equal(oldTT.url,tt);assert.ok(!oldTT.frame.includes("embed.js"));
assert.equal(await resolveTikTokShare(ttShort,async(_u,o)=>o.method==="HEAD"?new Response(null,{status:302,headers:{location:tt}}):Response.json({...ttMetadata,html:"x".repeat(66000)})),null);


// Local-only public share privacy checks: never contact a linked service.
const privacySource=await readFile("src/lib/public-link-privacy.ts","utf8");
const privacyModule=stripTypeScriptTypes(privacySource,{mode:"strip"}).replace('"./social-video"',JSON.stringify(pathToFileURL(resolve("src/lib/social-video.ts")).href));
const {protectPublicLinks,PUBLIC_LINK_PLACEHOLDER,PUBLIC_LINK_WARNING}=await import("data:text/javascript;base64,"+Buffer.from(privacyModule).toString("base64"));
for(const raw of [
  "https://www.facebook.com/share/r/PrivateShareToken123/?mibextid=abc",
  "[video](HTTPS://WWW.FACEBOOK.COM/SHARE/V/PrivateShareToken123/)",
  "facebook.com/share/p/PrivateShareToken123/",
  "//m.facebook.com/Share/R/PrivateShareToken123/",
  "https://www.facebook.com/%73hare%2Fr%2FPrivateShareToken123%2F",
  "https://fb.watch/PrivateShareToken123/",
  "https://www.instagram.com/share/reel/PrivateShareToken123/",
  "https://instagram.com/s/PrivateShareToken123/",
  "https://vm.tiktok.com/PrivateShareToken123/",
  "https://vt.tiktok.com/PrivateShareToken123/",
  "https://www.tiktok.com/t/PrivateShareToken123/",
  "https://example.invalid/wrapper?next=https%3A%2F%2Ffacebook.com%2Fshare%2Fr%2FPrivateShareToken123",
  "https://example.invalid/file?access_token=PrivateShareToken123",
  "https://example.invalid/path?email=PrivateShareToken123%40example.invalid",
  "https://example.invalid/path?signature=PrivateShareToken123&utm_source=share",
  "https://alice:PrivateShareToken123@example.invalid/path"
]){
  const cleaned=protectPublicLinks(raw);assert.equal(cleaned.blocked,true,raw);
  assert.ok(cleaned.text.includes(PUBLIC_LINK_PLACEHOLDER));assert.ok(!cleaned.text.includes("PrivateShareToken123"),raw);
}
for(const [raw,expected] of [
  ["https://www.facebook.com/reel/123456789012345/?rdid=private&share_url=https%3A%2F%2Ffacebook.com%2Fshare%2Fr%2Fprivate","https://www.facebook.com/reel/123456789012345/"],
  ["https://www.facebook.com/story.php?story_fbid=123456789012345&id=456789012345&mibextid=private","https://www.facebook.com/story.php?story_fbid=123456789012345&id=456789012345"],
  ["https://facebook.com/some-page/posts/public?rdid=private&id=42","https://facebook.com/some-page/posts/public?id=42"],
  ["https://www.instagram.com/p/Synthetic123/?igsh=private","https://www.instagram.com/p/Synthetic123/"],
  [tt+"?_t=private&sender_web_id=123",tt],
  ["https://youtu.be/abcdefghijk?si=private&t=30","https://youtu.be/abcdefghijk?t=30"],
  ["https://www.youtube.com/watch?v=abcdefghijk&list=PLabc&si=private","https://www.youtube.com/watch?v=abcdefghijk&list=PLabc"],
  ["https://example.invalid/product?id=123&utm_source=private&color=red","https://example.invalid/product?id=123&color=red"],
  ["https://facebook.com.evil.invalid/share/r/not-facebook","https://facebook.com.evil.invalid/share/r/not-facebook"],
  ["https://example.invalid/resource?id=123&signature=keep","https://example.invalid/resource?id=123&signature=keep"]
]){
  assert.deepEqual(protectPublicLinks(raw),{blocked:false,text:expected},raw);
}

// Numeric content IDs cause objective false positives with the old phone/SIN
// heuristics. Only canonical provider content fields are exempt, not actual
// phones/SIN/address, arbitrary URLs, query values or creator identifiers.
for(const url of [
  "https://www.facebook.com/reel/123456789/",
  "https://www.facebook.com/reel/6135550123/",
  "https://www.facebook.com/reel/123456789012345/",
  "https://www.facebook.com/video.php?v=123456789012345",
  "https://www.facebook.com/story.php?story_fbid=123456789012345&id=1234",
  "https://www.tiktok.com/@synthetic/video/1234567890123456789"
]){
  assert.deepEqual(detectPii(url),[],url);
  assert.deepEqual(detectPii("See ("+url+"). Call 613-555-0123"),["phone"],url);
  assert.ok(detectPii(url+" 123 456 789").includes("sin"));
  assert.ok(detectPii(url+" 123 Main Street").includes("address"));
}
for(const url of [
  "https://evil.invalid/reel/6135550123/",
  "https://www.facebook.com.evil.invalid/reel/6135550123/",
  "https://www.facebook.com/reel/6135550123/extra",
  "https://www.facebook.com/reel/6135550123/?phone=6135550123",
  "https://www.facebook.com/reel/6135550123/#6135550123",
  "https://www.facebook.com/video.php?v=6135550123&phone=6135550123",
  "https://evil.invalid/wrap?next=https://www.facebook.com/reel/6135550123/",
  "https://www.facebook.com/story.php?story_fbid=123456789012345&id=6135550123",
  "https://www.tiktok.com/@6135550123/video/1234567890123456789",
  "https://www.facebook.com/share/r/6135550123/",
  "6135550123"
])assert.ok(detectPii(url).includes("phone"),url);
assert.deepEqual(effectivePublicPiiFlags(["phone","unknown"],"https://www.facebook.com/reel/6135550123/"),["unknown"]);
assert.deepEqual(effectivePublicPiiFlags(["phone","sin"],"https://www.facebook.com/reel/6135550123/"),["sin"],"do not remove unexplained flag");
assert.deepEqual(effectivePublicPiiFlags(["phone"],"https://www.facebook.com/reel/6135550123/ 613-555-0123"),["phone"]);
assert.deepEqual(effectivePublicPiiFlags(["phone"],"No phone here"),["phone"]);
const dir=await mkdtemp(join(tmpdir(),"giver-embed-test-"));
const db=new PGlite(join(dir,"db"));const users={},tokens={},posts={};
try{
  await db.exec("create table schema_migrations(name text primary key)");
  for(const file of (await readdir("migrations")).filter(x=>x.endsWith(".sql")).sort()){
    await db.exec(await readFile(join("migrations",file),"utf8"));
    await db.query("insert into schema_migrations values($1)",[file]);
  }
  for(const h of ["author","reader","privateauthor","blockedauthor","modreviewer"]){
    users[h]=randomUUID();tokens[h]=randomBytes(32).toString("base64url");
    await db.query("insert into users(id,handle,display_name,email,password_hash,created_at,age_band,age_declared_at) values($1,$2,$2,$3,'fixture-only',now()-interval '2 days','adult',now())",[users[h],h,h+"@fixture.invalid"]);
    await db.query("insert into sessions(user_id,token_hash) values($1,$2)",[users[h],createHash("sha256").update(tokens[h]).digest("hex")]);
  }
  for(const [kind,body,hidden,removed] of [
    ["fb",fb,false,false],["ig",ig,false,false],["tt",tt,false,false],["ttShort",ttShort,false,false],["ttUnavailable",ttUnavailable,false,false],["ttHidden",tt,true,false],["ttRemoved",tt,false,true],["ttImpostor","https://tiktok.com.evil.invalid/@foo/video/123",false,false],["short",short,false,false],["mobileRedirect",mobileCanonical,false,false],["blank",blankVideo,false,false],["failedShort","https://www.facebook.com/share/v/Unavailable123/",false,false],["unsupported","https://facebook.com/share/p/Unknown123/",false,false],["igShared","https://www.instagram.com/share/reel/LegacyIgToken123/",false,false],["mixedShared","A public message [reel](HTTPS://WWW.FACEBOOK.COM/SHARE/R/LegacyMixedToken123/) stays.",false,false],
    ["impostor","https://facebook.com.evil.invalid/reel/123456789012345",false,false],
    ["hidden",fb,true,false],["removed",ig,false,true],["two",fb+" "+ig,false,false]
  ])posts[kind]=(await db.query("insert into posts(author_id,body,hidden,removed) values($1,$2,$3,$4) returning id",[users.author,body,hidden,removed])).rows[0].id;
  const repairRaw="https://www.facebook.com/share/r/RepairFixture123/?mibextid=strip";
  posts.repair=(await db.query("insert into posts(author_id,body,created_at) values($1,$2,now()-interval '2 days') returning id",[users.author,"Before #kept "+repairRaw+" after https://www.facebook.com/share/p/RepairOtherToken123/ tail."])).rows[0].id;
  posts.repairReply=(await db.query("insert into posts(author_id,body,reply_to_id,created_at) values($1,$2,$3,now()-interval '2 days') returning id",[users.author,"Reply "+repairRaw,posts.repair])).rows[0].id;
  posts.repairDenied=(await db.query("insert into posts(author_id,body,created_at) values($1,$2,now()-interval '2 days') returning id",[users.author,"https://www.facebook.com/share/r/Unavailable123/"])).rows[0].id;
  posts.repairHidden=(await db.query("insert into posts(author_id,body,hidden) values($1,$2,true) returning id",[users.author,repairRaw])).rows[0].id;
  posts.repairRemoved=(await db.query("insert into posts(author_id,body,removed) values($1,$2,true) returning id",[users.author,repairRaw])).rows[0].id;
  posts.repairPrivate=(await db.query("insert into posts(author_id,body) values($1,$2) returning id",[users.privateauthor,repairRaw])).rows[0].id;
  await db.query("insert into likes(user_id,post_id,reaction) values($1,$2,'like')",[users.reader,posts.repair]);
  await db.query("insert into reports(reporter_id,target_post_id,target_user_id,target_type,category,details) values($1,$2,$3,'post','doxxing','Synthetic repair report')",[users.reader,posts.repair,users.author]);
  posts.piiCanonical=(await db.query("insert into posts(author_id,body,pii_flags) values($1,$2,array['phone']) returning id",[users.author,"https://www.facebook.com/reel/123456789012345/"])).rows[0].id;
  posts.piiReal=(await db.query("insert into posts(author_id,body,pii_flags) values($1,$2,array['phone','address']) returning id",[users.author,"https://www.facebook.com/reel/123456789012345/ 613-555-0123 123 Main Street"])).rows[0].id;
  await db.query("insert into reports(reporter_id,target_post_id,target_user_id,target_type,category,details) values($1,$2,$3,'post','doxxing','Synthetic retained PII evidence')",[users.reader,posts.piiCanonical,users.author]);
  posts.piiOwner=(await db.query("insert into posts(author_id,body,pii_flags) values($1,$2,array['phone']) returning id",[users.author,"https://www.facebook.com/story.php?story_fbid=123456789012345&id=6135550123"])).rows[0].id;
  await db.query("update users set visibility='approved' where id=$1",[users.privateauthor]);
  await db.query("update users set role='moderator' where id=$1",[users.modreviewer]);
  await db.query("insert into blocks(blocker_id,blocked_id) values($1,$2)",[users.blockedauthor,users.reader]);
  posts.privateShared=(await db.query("insert into posts(author_id,body) values($1,$2) returning id",[users.privateauthor,"https://www.facebook.com/share/r/PrivateOnlyToken123/"])).rows[0].id;
  posts.blockedShared=(await db.query("insert into posts(author_id,body) values($1,$2) returning id",[users.blockedauthor,"https://www.facebook.com/share/r/BlockedOnlyToken123/"])).rows[0].id;
  posts.legacyReply=(await db.query("insert into posts(author_id,body,reply_to_id) values($1,$2,$3) returning id",[users.author,"Reply https://www.facebook.com/share/r/LegacyReplyToken123/",posts.short])).rows[0].id;
  posts.legacyQuote=(await db.query("insert into posts(author_id,body,quote_of_id) values($1,$2,$3) returning id",[users.author,"Quoting https://www.facebook.com/share/r/LegacyQuoteToken123/",posts.short])).rows[0].id;
  await db.query("insert into reports(reporter_id,target_post_id,target_user_id,target_type,category,details) values($1,$2,$3,'post','doxxing','Synthetic report')",[users.reader,posts.short,users.author]);
  await db.query("insert into context_notes(post_id,author_id,body,source_url,status) values($1,$2,$3,$4,'published')",[posts.short,users.reader,"A public contextual note with a sensitive link https://www.facebook.com/share/r/LegacyNoteToken123/","https://www.facebook.com/share/p/LegacySourceToken123/"]);
}finally{await db.close();}
const socket=createServer();await new Promise(done=>socket.listen(0,"127.0.0.1",done));
const port=socket.address().port;await new Promise(done=>socket.close(done));
const base="http://127.0.0.1:"+port;
const env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:"1",GIVER_APNS_ENABLED:"0",GIVER_ADULT_ELIGIBILITY:"0",PASSWORD_EMAIL_RECOVERY_ENABLED:"0"};
for(const key of ["DATABASE_URL","FLY_APP_NAME","CURSOR_APP_ID","GIVER_APNS_PRIVATE_KEY","RESEND_API_KEY","GIPHY_WEB_KEY"])delete env[key];
// Test-only preloader: intercept every server-side provider request and deny
// unexpected remote requests. No real content, provider media or credentials.
const fixturePath=join(dir,"provider-fixture.mjs"), countPath=join(dir,"provider-count");
await writeFile(countPath,"");
await writeFile(fixturePath,`
import {appendFileSync} from "node:fs";
const original=globalThis.fetch;
globalThis.fetch=async(input,init)=>{
 const u=new URL(typeof input==="string"?input:input.url??input.href);
 if(u.hostname==="127.0.0.1"||u.hostname==="localhost")return original(input,init);
 appendFileSync(${JSON.stringify(countPath)},"1");
 const opts=init??{};
 if(opts.credentials!=="omit"||opts.redirect!=="manual"||opts.referrerPolicy!=="no-referrer")throw new Error("unsafe synthetic request");
 const canonical=${JSON.stringify(reelCanonical)},tt=${JSON.stringify(tt)};
 if(u.origin==="https://www.facebook.com"&&["/share/r/ComposerFixture123/","/share/r/RepairFixture123/"].includes(u.pathname)&&!u.search&&opts.method==="HEAD")return new Response(null,{status:302,headers:{location:canonical+"?rdid=not-forwarded"}});
 if(u.origin==="https://graph.facebook.com"&&u.searchParams.get("url")===canonical&&opts.method==="GET"){
   if(u.pathname==="/v27.0/oembed_video")return Response.json({error:{type:"OAuthException",code:1,message:"An unknown error has occurred."}},{status:500});
   if(u.pathname==="/v27.0/oembed_post")return Response.json({provider_name:"Facebook",type:"rich",html:'<iframe src="https://www.facebook.com/plugins/post.php?href='+encodeURIComponent(canonical)+'"></iframe>'});
 }
 if(u.origin==="https://vm.tiktok.com"&&u.pathname==="/ComposerTt123/"&&!u.search&&opts.method==="HEAD")return new Response(null,{status:302,headers:{location:tt+"?tracking=strip"}});
 if(u.origin==="https://www.tiktok.com"&&u.pathname==="/oembed"&&u.searchParams.get("url")===tt&&opts.method==="GET")return Response.json({provider_name:"TikTok",type:"video",html:'<iframe src="https://www.tiktok.com/player/v1/${ttId}"></iframe>'});
 return new Response(null,{status:403});
};`);
const providerCount=async()=> (await readFile(countPath,"utf8")).length;
const app=spawn(process.execPath,["--import",fixturePath,resolve("node_modules/next/dist/bin/next"),"start","--port",String(port),"--hostname","127.0.0.1"],{env,stdio:["ignore","pipe","pipe"]});
let log="",browser;app.stdout.on("data",x=>log+=x);app.stderr.on("data",x=>log+=x);
try{
  let healthy=false;for(let n=0;n<150;n++){try{healthy=(await fetch(base+"/api/health")).ok;if(healthy)break;}catch{}await new Promise(r=>setTimeout(r,200));}assert.ok(healthy);
  const driver=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH??".","package.json"));const {chromium}=driver("playwright");
  browser=await chromium.launch({headless:true,args:["--no-sandbox","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost"]});
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
  await context.addCookies([{name:"nl_session",value:tokens.reader,url:base}]);
  const external=[];const resolves=[];const ttResolves=[];
  await context.route("**/*",async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin===base){if(url.pathname==="/api/tiktok/resolve-share"){ttResolves.push(request.postDataJSON());return route.fulfill({json:{url:ttResolves.at(-1).url.includes("UnavailableTt")?null:tt}});}if(url.pathname==="/api/facebook/resolve-share"){resolves.push(request.postDataJSON());return route.fulfill({json:{url:resolves.at(-1).url.includes("Unavailable123")?null:resolves.at(-1).url.includes("MobileRedirect123")?mobileCanonical:canonical}});}return route.continue();}
    external.push({url:request.url(),headers:await request.allHeaders()});
    if(url.hostname==="www.facebook.com"&&url.pathname==="/plugins/post.php"&&url.searchParams.get("href")===mobileCanonical){
      // Reproduce Meta's real mobile redirect: official /post.php -> mobile /video.php.
      const destination="https://m.facebook.com/plugins/video.php?"+new URLSearchParams({href:"https://www.facebook.com/reel/123456789012345/",show_text:"1"});
      // Playwright routing does not intercept each hop of an HTTP redirect. Use
      // an explicit in-frame navigation to the same destination instead, and
      // disable DNS for any non-local request not covered by the fixture routes.
      return route.fulfill({status:200,contentType:"text/html",body:"<!doctype html><meta http-equiv=\"refresh\" content=\"0;url="+destination.replaceAll("&","&amp;")+"\">"});
    }
    if(url.hostname==="www.facebook.com"&&url.searchParams.get("href")===blankVideo)return route.fulfill({status:200,contentType:"text/html",body:"<!doctype html><html><body></body></html>"});
    if(url.hostname==="m.facebook.com"&&url.pathname==="/plugins/video.php")return route.fulfill({status:200,contentType:"text/html",body:"<!doctype html><html><body>Mobile redirect succeeded (no remote video)</body></html>"});
    if(url.hostname==="www.tiktok.com"&&url.pathname==="/player/v1/"+ttId)return route.fulfill({status:200,contentType:"text/html",body:`<!doctype html><html><body>TikTok synthetic player (no remote video)<button onclick="parent.postMessage({type:\u0027onPlayerError\u0027,\u0027x-tiktok-player\u0027:true},\u0027*\u0027)">Simulate provider error</button></body></html>`});
    if(["www.facebook.com","www.instagram.com"].includes(url.hostname))return route.fulfill({status:200,contentType:"text/html",body:"<!doctype html><html><body>Synthetic embed fixture (no remote video)</body></html>"});
    return route.abort();
  });
  const page=await context.newPage();
  async function open(kind){return page.goto(base+"/p/"+posts[kind]);}
  for(const [kind,provider] of [["fb","Facebook"],["ig","Instagram"]]){
    const res=await open(kind),csp=res.headers()["content-security-policy"];
    assert.match(csp,/frame-src 'self' https:\/\/www\.facebook\.com\/plugins\/video\.php https:\/\/www\.facebook\.com\/plugins\/post\.php https:\/\/m\.facebook\.com\/plugins\/video\.php https:\/\/www\.instagram\.com\/p\/ https:\/\/www\.instagram\.com\/reel\/ https:\/\/www\.tiktok\.com\/player\/v1\//);
    assert.ok(!/script-src[^;]*(facebook|instagram|tiktok)|connect-src[^;]*(facebook|instagram|tiktok)/.test(csp));
    const card=page.getByRole("region",{name:provider+" shared content"});await card.waitFor();
    const btn=card.getByRole("button",{name:"Load "+provider+" "+(provider==="Facebook"?"video":"post")});await btn.waitFor();
    assert.equal(await card.locator("iframe").count(),0);assert.equal(external.length,kind==="fb"?0:1);
    const before=external.length;await btn.tap();
    const iframe=card.locator("iframe");await iframe.waitFor();
    await card.getByRole("button",{name:"Close player"}).waitFor();
    await page.frameLocator("iframe[title='"+provider+" embedded content']").getByText("Synthetic embed fixture (no remote video)").waitFor();
    assert.equal(external.length,before+1);
    assert.equal(iframe&&await iframe.getAttribute("referrerpolicy"),"no-referrer");
    const sandbox=await iframe.getAttribute("sandbox");assert.ok(!sandbox.includes("allow-top-navigation")&&!sandbox.includes("allow-popups"));
    assert.ok(!external[before].url.includes("synthetic-only"));
    assert.ok(!external[before].headers.referer);
    assert.ok(!external[before].headers.cookie?.includes("nl_session"));
    const rect=await iframe.boundingBox();assert.ok(rect.width<=390&&rect.width>100);
    assert.ok(await card.getByRole("link",{name:"Open original",exact:false}).isVisible());
    await card.getByRole("button",{name:"Close player"}).tap();assert.equal(await card.locator("iframe").count(),0);
  }
  for(const kind of ["unsupported","impostor","hidden","removed","ttHidden","ttRemoved","ttImpostor"]){
    await open(kind);await page.waitForTimeout(300);
    assert.equal(await page.locator(".social-video-card").count(),0,kind);
  }
  await open("two");await page.getByRole("button",{name:"Load Facebook video"}).waitFor();
  assert.equal(await page.locator(".social-video-card").count(),1);
  assert.equal(external.length,2,"no third-party requests for unsupported, hidden or unopened content");
  const token=(await context.cookies(base)).find(c=>c.name==="nl_csrf")?.value;assert.ok(token);
  assert.equal((await context.request.post(base+"/api/facebook/resolve-share",{headers:{origin:base,"x-csrf-token":decodeURIComponent(token)},data:{url:"https://evil.invalid/share/v/Bad123"}})).status(),400);
  assert.equal((await context.request.post(base+"/api/facebook/resolve-share",{headers:{origin:base},data:{url:short}})).status(),403);
  for(const invalid of [tt,"https://evil.invalid/Synthetic123/",short])assert.equal((await context.request.post(base+"/api/tiktok/resolve-share",{headers:{origin:base,"x-csrf-token":decodeURIComponent(token)},data:{url:invalid}})).status(),400);
  assert.equal((await context.request.post(base+"/api/tiktok/resolve-share",{headers:{origin:base},data:{url:ttShort}})).status(),403);
  // Old app request contract fails closed and never resolves an opaque link.
  for(const [provider,raw] of [["facebook",short],["tiktok",ttShort]]){
    const paused=await context.request.post(base+"/api/"+provider+"/resolve-share",{headers:{origin:base,"x-csrf-token":decodeURIComponent(token)},data:{url:raw}});
    assert.equal(paused.status(),200);assert.deepEqual(await paused.json(),{url:null});
  }
  for(const [kind,secret] of [["short","SyntheticShare123"],["failedShort","Unavailable123"],["unsupported","Unknown123"],["igShared","LegacyIgToken123"],["mixedShared","LegacyMixedToken123"],["ttShort","SyntheticTt123"],["ttUnavailable","UnavailableTt123"]]){
    const before=external.length;await open(kind);
    await page.getByText(PUBLIC_LINK_PLACEHOLDER,{exact:false}).first().waitFor();
    assert.equal(await page.locator(".social-video-card").count(),0,kind);
    assert.equal(await page.locator("iframe").count(),0,kind);
    assert.ok(!(await page.locator("body").innerText()).includes(secret),kind);
    assert.equal(await page.locator('a[href*="'+secret+'"]').count(),0,kind);
    const detail=await context.request.get(base+"/api/posts/"+posts[kind]);assert.equal(detail.status(),200);
    assert.ok(!(await detail.text()).includes(secret),kind+" native/API body");
    assert.equal(external.length,before);assert.equal(resolves.length,0);assert.equal(ttResolves.length,0);
  }
  const headers={origin:base,"x-csrf-token":decodeURIComponent(token)};
  for(const raw of ["[reel](HTTPS://WWW.FACEBOOK.COM/SHARE/R/NewPrivateToken123/)","https://www.facebook.com/share/p/NewPageToken123/","https://www.instagram.com/share/reel/NewIgToken123/","https://vt.tiktok.com/NewTtToken123/","https://example.invalid/download?access_token=NewAccessToken123"]){
    const bad=await context.request.post(base+"/api/posts",{headers,data:{body:raw}});
    assert.equal(bad.status(),422,raw);assert.equal((await bad.json()).error,PUBLIC_LINK_WARNING);
  }
  const badReply=await context.request.post(base+"/api/posts",{headers,data:{body:reelShortForTest(),replyToId:posts.short}});
  assert.equal(badReply.status(),422);
  function reelShortForTest(){return "https://www.facebook.com/share/r/NewReplyToken123/";}
  const created=await context.request.post(base+"/api/posts",{headers,data:{body:"https://www.facebook.com/reel/123456789012345/?rdid=NewTrackToken123&mibextid=share&share_url=https%3A%2F%2Ffacebook.com%2Fshare%2Fr%2FNewTrackToken123"}});
  assert.equal(created.status(),201,await created.text());const directPost=(await created.json()).post;assert.equal(directPost.body,"https://www.facebook.com/reel/123456789012345/");assert.deepEqual(directPost.piiFlags,[]);
  const realPii=await context.request.post(base+"/api/posts",{headers,data:{body:"https://www.facebook.com/reel/123456789012345/ Call 613-555-0123"}});assert.equal(realPii.status(),409);assert.ok((await realPii.json()).piiFlags.includes("phone"));
  for(const [kind,flags] of [["piiCanonical",[]],["piiReal",["phone","address"]],["piiOwner",["phone"]]]){
    const result=await context.request.get(base+"/api/posts/"+posts[kind]);assert.equal(result.status(),200);assert.deepEqual((await result.json()).post.piiFlags,flags);
    await open(kind);await page.getByRole("region",{name:"Facebook shared content"}).waitFor();
    assert.equal(await page.getByText("Personal-info safeguard flagged this post",{exact:true}).count(),flags.length?1:0);
  }
  const editBad=await context.request.patch(base+"/api/posts/"+directPost.id,{headers,data:{body:reelShortForTest(),expectedEditedAt:null}});
  assert.equal(editBad.status(),422);
  const editGood=await context.request.patch(base+"/api/posts/"+directPost.id,{headers,data:{body:"https://youtu.be/abcdefghijk?si=NewTrackToken123&t=30",expectedEditedAt:null}});
  assert.equal(editGood.status(),200);const editedGood=(await editGood.json()).post;assert.equal(editedGood.body,"https://youtu.be/abcdefghijk?t=30");
  const numericEdit=await context.request.patch(base+"/api/posts/"+directPost.id,{headers,data:{body:tt,expectedEditedAt:editedGood.editedAt}});assert.equal(numericEdit.status(),200,await numericEdit.text());assert.deepEqual((await numericEdit.json()).post.piiFlags,[]);
  const quote=await context.request.post(base+"/api/posts",{headers,data:{body:"A normal quote",quoteOfId:posts.short}});
  assert.equal(quote.status(),201);assert.ok(!(await quote.text()).includes("SyntheticShare123"));
  const detail=await context.request.get(base+"/api/posts/"+posts.short);const detailText=await detail.text();
  for(const secret of ["SyntheticShare123","LegacyReplyToken123","LegacyNoteToken123","LegacySourceToken123"])assert.ok(!detailText.includes(secret),secret);
  const oldQuote=await context.request.get(base+"/api/posts/"+posts.legacyQuote);assert.equal(oldQuote.status(),200);const quoteText=await oldQuote.text();assert.ok(!quoteText.includes("LegacyQuoteToken123")&&!quoteText.includes("SyntheticShare123"));
  for(const path of ["/api/feed","/api/users/author","/api/reports"]){
    const res=await context.request.get(base+path);assert.equal(res.status(),200,path);const txt=await res.text();
    for(const secret of ["SyntheticShare123","LegacyReplyToken123","LegacyQuoteToken123","LegacyNoteToken123","LegacySourceToken123","PrivateOnlyToken123","BlockedOnlyToken123"])assert.ok(!txt.includes(secret),path+" "+secret);
  }
  for(const query of ["SyntheticShare123","LegacyMixedToken123"]){const res=await context.request.get(base+"/api/search?q="+query);assert.deepEqual((await res.json()).posts,[],"legacy token association is not searchable");}
  for(const kind of ["privateShared","blockedShared"]){const res=await context.request.get(base+"/api/posts/"+posts[kind]);assert.equal(res.status(),404,kind);}
  // New notes must not publish opaque source links; authorized review evidence
  // and the author's own data export retain stored material for recovery.
  const note=await context.request.post(base+"/api/context-notes",{headers,data:{postId:posts.fb,body:"A reasonable synthetic contextual note for this public post.",sourceUrl:"https://www.facebook.com/share/p/NewNoteToken123/"}});
  assert.equal(note.status(),422);
  const ordinaryMod=await context.request.get(base+"/api/moderation");assert.equal(ordinaryMod.status(),403);
  const staff=await browser.newContext();await staff.addCookies([{name:"nl_session",value:tokens.modreviewer,url:base}]);
  const staffEvidence=await staff.request.get(base+"/api/moderation");assert.equal(staffEvidence.status(),200);const staffJson=await staffEvidence.json();assert.ok(JSON.stringify(staffJson).includes("SyntheticShare123"));assert.deepEqual(staffJson.reports.find(r=>r.post_id===posts.piiCanonical).pii_flags,["phone"],"stored moderation evidence stays intact");await staff.close();
  const owner=await browser.newContext();await owner.addCookies([{name:"nl_session",value:tokens.author,url:base}]);
  const exported=await owner.request.get(base+"/api/export");assert.equal(exported.status(),200);assert.ok((await exported.text()).includes("SyntheticShare123"));await owner.close();
  // Compose-time flow: no consent before explicit click, no raw token persisted,
  // unsupported/private links fail closed, exact canonical provider metadata only.
  const conversionEndpoint=base+"/api/share/convert";
  const requestConversion=(data,extraHeaders=headers)=>context.request.post(conversionEndpoint,{headers:extraHeaders,data});
  const composeRaw="https://www.facebook.com/share/r/ComposerFixture123/?mibextid=do-not-forward";
  assert.equal(await providerCount(),0,"no server provider requests before conversion consent");
  // Exercise the mobile Home composer, not only the thread/reply entry.
  // The test token is synthetic, matching the reported opaque link shape;
  // neither this token nor any draft is sent to a real provider.
  await page.goto(base);
  const homeComposer=page.locator(".composer").first();
  const homeDraft=homeComposer.getByRole("textbox",{name:"Write a post"});
  await homeDraft.waitFor();
  for(const raw of [
    "https://www.facebook.com/share/r/Synth12345/?mibextid=synthetic",
    "www.facebook.com/share/r/Synth12345/?mibextid=synthetic",
    "facebook.com/share/r/Synth12345/",
    "//m.facebook.com/share/r/Synth12345/",
    "https://www.facebook.com/share/r/Synth12345/?mibextid=synthetic\n"
  ]){
    await homeDraft.fill(raw);
    await homeComposer.getByRole("button",{name:"Convert Facebook link privately"}).waitFor();
    assert.ok(await homeComposer.getByRole("button",{name:"Full Send",exact:true}).isDisabled());
    assert.equal(await providerCount(),0,"typing/pasting cannot resolve a short link");
  }
  for(const raw of ["https://www.facebook.com/share/p/Synth12345/","https://evil.invalid/?next=https://www.facebook.com/share/r/Synth12345/","http://www.facebook.com/share/r/Synth12345/"]){
    await homeDraft.fill(raw);
    await homeComposer.getByRole("button",{name:"Convert Facebook link privately"}).waitFor({state:"detached"});
    assert.ok(await homeComposer.getByRole("button",{name:"Full Send",exact:true}).isDisabled());
  }
  await homeDraft.fill("Normal post");assert.ok(await homeComposer.getByRole("button",{name:"Full Send",exact:true}).isEnabled());
  await homeDraft.fill("");
  assert.equal(await providerCount(),0);
  for(const data of [{url:composeRaw},{consent:false,url:composeRaw},{consent:true,url:"https://evil.invalid/share/r/ComposerFixture123/"},{consent:true,url:"https://www.facebook.com/share/p/ComposerFixture123/"},{consent:true,url:"https://www.instagram.com/share/reel/ComposerFixture123/"},{consent:true,url:"www.facebook.com/share/r/ComposerFixture123/"},{consent:true,url:"//www.facebook.com/share/r/ComposerFixture123/"}]){
    const res=await requestConversion(data);assert.equal(res.status(),400);assert.ok(!(await res.text()).includes("ComposerFixture123"));
  }
  assert.equal((await requestConversion({consent:true,url:composeRaw},{origin:base})).status(),403);
  assert.equal(await providerCount(),0);
  await open("unsupported");
  const replyInput=page.getByRole("textbox",{name:"Write a reply"});
  await replyInput.waitFor();
  await replyInput.fill("Synthetic reply "+composeRaw.replace("https://www.","www."));
  const convertButton=page.getByRole("button",{name:"Convert Facebook link privately"});
  await convertButton.waitFor();
  assert.equal(await providerCount(),0);
  assert.ok(await page.getByRole("button",{name:"Reply",exact:true}).last().isDisabled());
  await convertButton.click();
  await page.getByText("Direct public link ready. Review it before posting.").waitFor();
  assert.equal(await replyInput.inputValue(),"Synthetic reply "+reelCanonical);
  assert.equal(await providerCount(),3);
  assert.ok(!(await page.locator("body").innerText()).includes("ComposerFixture123"));
  // API result returns canonical URL alone and makes no persistent cache.
  const success=await requestConversion({consent:true,url:composeRaw});assert.equal(success.status(),200);
  assert.deepEqual(await success.json(),{url:reelCanonical});assert.equal(await providerCount(),6);
  const tick=await requestConversion({consent:true,url:"https://vm.tiktok.com/ComposerTt123/?_t=ignored"});
  assert.deepEqual(await tick.json(),{url:tt});assert.equal(await providerCount(),8);
  const refused=await requestConversion({consent:true,url:"https://www.facebook.com/share/r/Unavailable123/"});
  assert.deepEqual(await refused.json(),{url:null});assert.equal(await providerCount(),9);
  // Posting the clean draft is allowed; the original raw token cannot be written.
  const cleanReply=await context.request.post(base+"/api/posts",{headers,data:{body:await replyInput.inputValue(),replyToId:posts.unsupported}});
  assert.equal(cleanReply.status(),201,await cleanReply.text());assert.ok(!(await cleanReply.text()).includes("ComposerFixture123"));
  for(let n=0;n<4;n++)assert.deepEqual(await (await requestConversion({consent:true,url:"https://www.facebook.com/share/r/Unavailable123/"})).json(),{url:null});
  const limited=await requestConversion({consent:true,url:composeRaw});assert.equal(limited.status(),429);assert.ok(limited.headers()["retry-after"]);assert.equal(await providerCount(),13);
  // Author-only old public post/reply repair. No raw token in the browser/API,
  // two explicit steps, no provider access on confirm, no unrestricted edit.
  const repairBase=base+"/api/posts/"+posts.repair+"/repair-link";
  const beforeRepairCalls=await providerCount();
  const readerRepair=await context.request.post(repairBase,{headers,data:{action:"preview",consent:true}});
  assert.equal(readerRepair.status(),404);assert.equal(await providerCount(),beforeRepairCalls);
  const repairOwner=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  await repairOwner.addCookies([{name:"nl_session",value:tokens.author,url:base}]);
  await repairOwner.route("**/*",r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  const repairPage=await repairOwner.newPage();
  await repairPage.goto(base+"/p/"+posts.repair);
  const repairButton=repairPage.getByRole("button",{name:"Repair hidden link privately"}).first();
  await repairButton.waitFor();
  const ownerToken=(await repairOwner.cookies(base)).find(c=>c.name==="nl_csrf")?.value;assert.ok(ownerToken);
  const ownerHeaders={origin:base,"x-csrf-token":decodeURIComponent(ownerToken)};
  const ownerRepair=(id,data,h=ownerHeaders)=>repairOwner.request.post(base+"/api/posts/"+id+"/repair-link",{headers:h,data});
  const before=(await (await repairOwner.request.get(base+"/api/posts/"+posts.repair)).json()).post;
  assert.ok(before.body.includes(PUBLIC_LINK_PLACEHOLDER)&&!before.body.includes("RepairFixture123")&&before.likeCount===1&&before.replyCount===1);
  assert.equal((await ownerRepair(posts.repair,{action:"preview",consent:false})).status(),400);
  assert.equal((await ownerRepair(posts.repair,{action:"preview",consent:true,url:"https://www.facebook.com/share/r/RepairFixture123/"})).status(),400);
  assert.equal((await ownerRepair(posts.repair,{action:"preview",consent:true},{origin:base})).status(),403);
  for(const id of [posts.repairHidden,posts.repairRemoved,posts.repairPrivate])assert.equal((await ownerRepair(id,{action:"preview",consent:true})).status(),404);
  assert.equal(await providerCount(),beforeRepairCalls,"mere view and invalid requests make no provider calls");
  const staleResponse=await ownerRepair(posts.repair,{action:"preview",consent:true});assert.equal(staleResponse.status(),200,await staleResponse.text());
  const stale=await staleResponse.json();assert.deepEqual(Object.keys(stale).sort(),["ticket","url"]);assert.equal(stale.url,reelCanonical);assert.ok(!JSON.stringify(stale).includes("RepairFixture123"));
  assert.equal(await providerCount(),beforeRepairCalls+3);
  await repairButton.click();
  const confirm=repairPage.getByRole("button",{name:"Confirm link repair"}).first();
  await confirm.waitFor();
  assert.equal(await providerCount(),beforeRepairCalls+6);
  assert.ok(!(await repairPage.locator("body").innerText()).includes("RepairFixture123"));
  const noWrite=(await (await repairOwner.request.get(base+"/api/posts/"+posts.repair)).json()).post;
  assert.equal(noWrite.body,before.body,"preview does not mutate original");
  const stolen=await context.request.post(repairBase,{headers,data:{action:"confirm",ticket:stale.ticket}});assert.equal(stolen.status(),409);
  await confirm.click();
  await repairPage.getByText("Hidden link repaired. Your original post is preserved.").first().waitFor();
  assert.equal(await providerCount(),beforeRepairCalls+6,"confirmation does not contact provider");
  const after=(await (await repairOwner.request.get(base+"/api/posts/"+posts.repair)).json()).post;
  assert.equal(after.id,before.id);assert.equal(after.createdAt,before.createdAt);assert.equal(after.likeCount,before.likeCount);assert.equal(after.replyCount,before.replyCount);
  assert.equal(after.body,"Before #kept "+reelCanonical+" after "+PUBLIC_LINK_PLACEHOLDER+" tail.");
  const staleConfirm=await ownerRepair(posts.repair,{action:"confirm",ticket:stale.ticket});assert.equal(staleConfirm.status(),409);
  assert.equal((await ownerRepair(posts.repair,{action:"confirm",ticket:stale.ticket})).status(),409);
  assert.equal((await ownerRepair(posts.repair,{action:"preview",consent:true})).status(),422,"remaining unsupported link stays hidden");
  assert.equal(await providerCount(),beforeRepairCalls+6);
  const editOld=await repairOwner.request.patch(base+"/api/posts/"+posts.repair,{headers:ownerHeaders,data:{body:"Unrelated edit",confirmPii:true}});
  assert.equal(editOld.status(),409,"normal edit window still closed");
  const replyPreview=await ownerRepair(posts.repairReply,{action:"preview",consent:true});assert.equal(replyPreview.status(),200);
  const replyTicket=(await replyPreview.json()).ticket;
  const replyConfirmation=await ownerRepair(posts.repairReply,{action:"confirm",ticket:replyTicket});assert.equal(replyConfirmation.status(),200);
  assert.equal((await replyConfirmation.json()).post.body,"Reply "+reelCanonical);
  const denied=await ownerRepair(posts.repairDenied,{action:"preview",consent:true});assert.equal(denied.status(),422);assert.ok(!(await denied.text()).includes("Unavailable123"));
  assert.equal(await providerCount(),beforeRepairCalls+10);
  const repairExport=await repairOwner.request.get(base+"/api/export");assert.ok((await repairExport.text()).includes("RepairFixture123"),"author's existing edit history preserves original");
  const repairStaff=await browser.newContext();await repairStaff.addCookies([{name:"nl_session",value:tokens.modreviewer,url:base}]);
  const repairEvidence=await repairStaff.request.get(base+"/api/moderation");assert.ok((await repairEvidence.text()).includes("RepairFixture123"),"moderator evidence preserves original");
  await repairStaff.close();await repairOwner.close();
  await open("mobileRedirect");
  const redirected=page.getByRole("region",{name:"Facebook shared content"});await redirected.getByRole("button",{name:"Load Facebook video"}).tap();
  await page.frameLocator("iframe[title='Facebook embedded content']").getByText("Mobile redirect succeeded (no remote video)").waitFor();
  assert.ok(external.some(x=>new URL(x.url).hostname==="m.facebook.com"&&new URL(x.url).pathname==="/plugins/video.php"));
  const storyRect=await redirected.locator("iframe").boundingBox(),storyRetry=await redirected.getByRole("button",{name:"Retry player"}).boundingBox();
  assert.ok(storyRect.height<=440&&storyRect.height>100&&storyRetry.y<storyRect.y,"bounded story and recovery controls above player");
  await open("blank");
  const blankCard=page.getByRole("region",{name:"Facebook shared content"});await blankCard.getByRole("button",{name:"Load Facebook video"}).tap();
  await blankCard.getByText("If playback fails, use Retry player or Open original.").waitFor();
  const blankRect=await blankCard.locator("iframe").boundingBox(),retryRect=await blankCard.getByRole("button",{name:"Retry player"}).boundingBox();
  assert.ok(blankRect.height<=480&&retryRect.y<blankRect.y,"blank cross-origin frame stays bounded, fallback visible above");
  const blankCount=external.filter(x=>new URL(x.url).searchParams.get("href")===blankVideo).length;
  await blankCard.getByRole("button",{name:"Retry player"}).tap();
  await blankCard.getByText("If playback fails, use Retry player or Open original.").waitFor();
  assert.equal(external.filter(x=>new URL(x.url).searchParams.get("href")===blankVideo).length,blankCount+1);
  assert.ok(await blankCard.getByRole("link",{name:"Open original",exact:false}).isVisible());
  await blankCard.getByRole("button",{name:"Close player"}).tap();assert.equal(await blankCard.locator("iframe").count(),0);
  // Opt-in once, automatically load visible supported content on subsequent pages.
  await open("fb");await page.getByRole("button",{name:"Always show Facebook and Instagram videos"}).waitFor();
  await page.getByRole("button",{name:"Always show Facebook and Instagram videos"}).tap();
  const auto=page.locator("iframe[title='Facebook embedded content']");await auto.waitFor();
  await page.frameLocator("iframe[title='Facebook embedded content']").getByText("Synthetic embed fixture (no remote video)").waitFor();
  assert.match(await auto.getAttribute("src"),/autoplay=true/);
  await page.getByRole("button",{name:"Close player"}).tap();assert.equal(await auto.count(),0);
  await open("short");await page.getByText(PUBLIC_LINK_PLACEHOLDER,{exact:false}).first().waitFor();assert.equal(await page.locator("iframe").count(),0);assert.equal(resolves.length,0);
  await open("ig");await page.frameLocator("iframe[title='Instagram embedded content']").getByText("Synthetic embed fixture (no remote video)").waitFor();
  // Prior Meta consent is separate: TikTok still makes no request until chosen.
  assert.equal(await page.evaluate(id=>localStorage.getItem("giver-external-video-v1:"+id),users.reader),"1");
  assert.equal(await page.evaluate(id=>localStorage.getItem("giver-tiktok-video-v1:"+id),users.reader),null);
  const beforeTT=external.length;
  await open("tt");const ttCard=page.getByRole("region",{name:"TikTok shared content"});await ttCard.getByRole("button",{name:"Load TikTok video"}).waitFor();
  assert.equal(await ttCard.locator("iframe").count(),0);assert.equal(external.length,beforeTT);
  await ttCard.getByRole("button",{name:"Load TikTok video"}).tap();
  const ttFrame=ttCard.locator("iframe");await page.frameLocator("iframe[title='TikTok embedded content']").getByText("TikTok synthetic player (no remote video)").waitFor();
  assert.equal(new URL(await ttFrame.getAttribute("src")).searchParams.get("autoplay"),"0");
  assert.ok(!(await ttFrame.getAttribute("allow")).includes("autoplay"));
  assert.equal(await ttFrame.getAttribute("referrerpolicy"),"no-referrer");
  assert.ok(!(await ttFrame.getAttribute("sandbox")).includes("allow-top-navigation"));
  assert.ok(!external.at(-1).headers.referer&&!external.at(-1).headers.cookie?.includes("nl_session"));
  await page.frameLocator("iframe[title='TikTok embedded content']").getByRole("button",{name:"Simulate provider error"}).tap();
  await ttCard.getByText("This player could not be loaded. Retry or use Open original.").waitFor();
  assert.equal(await ttFrame.count(),0);assert.ok(await ttCard.getByRole("link",{name:"Open original",exact:false}).isVisible());
  await ttCard.getByRole("button",{name:"Retry player"}).tap();
  await page.frameLocator("iframe[title='TikTok embedded content']").getByText("TikTok synthetic player (no remote video)").waitFor();
  await ttCard.getByRole("button",{name:"Close player"}).tap();assert.equal(await ttFrame.count(),0);
  // Explicit persisted opt-in loads only the TikTok player, which is still manual Play.
  await open("tt");await ttCard.getByRole("button",{name:"Always show TikTok videos"}).tap();
  await page.frameLocator("iframe[title='TikTok embedded content']").getByText("TikTok synthetic player (no remote video)").waitFor();
  assert.equal(new URL(await ttFrame.getAttribute("src")).searchParams.get("autoplay"),"0");
  assert.ok(!(await ttFrame.getAttribute("allow")).includes("autoplay"));
  await open("ttShort");await page.getByText(PUBLIC_LINK_PLACEHOLDER,{exact:false}).first().waitFor();assert.equal(await ttFrame.count(),0);assert.equal(ttResolves.length,0);
  await page.goto(base+"/settings");
  const pref=page.getByRole("checkbox",{name:"Always show Facebook and Instagram videos"}),ttPref=page.getByRole("checkbox",{name:"Always show TikTok videos"});
  await pref.waitFor();assert.equal(await pref.isChecked(),true);assert.equal(await ttPref.isChecked(),true);
  await pref.uncheck();assert.equal(await ttPref.isChecked(),true);
  const count=external.length;await open("fb");await page.getByRole("button",{name:"Load Facebook video"}).waitFor();assert.equal(await page.locator("iframe").count(),0);assert.equal(external.length,count);
  await open("tt");await page.frameLocator("iframe[title='TikTok embedded content']").getByText("TikTok synthetic player (no remote video)").waitFor();
  // Different Giv’er account in the same browser does not inherit reader's opt-in.
  await context.addCookies([{name:"nl_session",value:tokens.author,url:base}]);
  await open("tt");await ttCard.getByRole("button",{name:"Load TikTok video"}).waitFor();assert.equal(await ttFrame.count(),0);
  await context.addCookies([{name:"nl_session",value:tokens.reader,url:base}]);await page.goto(base+"/settings");await ttPref.waitFor();
  assert.equal(await ttPref.isChecked(),true);assert.equal(await pref.isChecked(),false);await ttPref.uncheck();
  const noTT=external.length;await open("tt");await ttCard.getByRole("button",{name:"Load TikTok video"}).waitFor();
  assert.equal(await ttFrame.count(),0);assert.equal(external.length,noTT);
  // Charter and support expose the same separate consent controls without contacting providers.
  const beforeDocs=external.length;await page.goto(base+"/charter#external-videos");
  await page.getByRole("heading",{name:"Optional Facebook, Instagram and TikTok embeds"}).waitFor();
  assert.equal(await page.getByRole("link",{name:"TikTok Privacy Policy"}).getAttribute("href"),"https://www.tiktok.com/legal/privacy-policy?lang=en");
  assert.ok(await page.getByText("TikTok has its own separate choice",{exact:false}).isVisible());
  assert.ok(await page.getByText("Giv’er rejects known opaque social share links",{exact:false}).isVisible());
  await page.goto(base+"/support");await page.getByRole("heading",{name:"External videos"}).waitFor();
  assert.ok(await page.locator('a[href="/charter#external-videos"]').isVisible());assert.equal(external.length,beforeDocs);
  // The browser privacy signal overrides both saved provider choices, without
  // taking away an individual explicit Load action.
  const signal=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  await signal.addCookies([{name:"nl_session",value:tokens.reader,url:base}]);
  await signal.addInitScript(({origin,id})=>{
    if(location.origin!==origin)return;
    Object.defineProperty(navigator,"globalPrivacyControl",{configurable:true,value:true});
    localStorage.setItem("giver-external-video-v1:"+id,"1");
    localStorage.setItem("giver-tiktok-video-v1:"+id,"1");
  },{origin:base,id:users.reader});
  const signalExternal=[];
  await signal.route("**/*",r=>{
    const u=new URL(r.request().url());if(u.origin===base)return r.continue();
    signalExternal.push(u.href);
    if(u.origin==="https://www.tiktok.com"&&u.pathname==="/player/v1/"+ttId)return r.fulfill({contentType:"text/html",body:"<!doctype html><html><body>Manual consent fixture</body></html>"});
    return r.abort();
  });
  const signalPage=await signal.newPage();
  await signalPage.goto(base+"/p/"+posts.tt);await signalPage.getByRole("button",{name:"Load TikTok video"}).waitFor();
  assert.ok(await signalPage.getByText("Your browser’s privacy signal keeps automatic players off.").isVisible());
  assert.equal(await signalPage.locator("iframe").count(),0);assert.equal(signalExternal.length,0);
  await signalPage.getByRole("button",{name:"Load TikTok video"}).tap();
  await signalPage.frameLocator("iframe[title='TikTok embedded content']").getByText("Manual consent fixture").waitFor();assert.equal(signalExternal.length,1);
  await signalPage.goto(base+"/p/"+posts.fb);await signalPage.getByRole("button",{name:"Load Facebook video"}).waitFor();
  assert.equal(await signalPage.locator("iframe").count(),0);assert.equal(signalExternal.length,1);
  await signal.close();
  const guest=await browser.newContext();await guest.route("**/*",r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  const guestPage=await guest.newPage();for(const kind of ["fb","tt"]){await guestPage.goto(base+"/p/"+posts[kind]);await guestPage.waitForTimeout(300);assert.equal(await guestPage.locator(".social-video-card").count(),0); }
  await guest.close();await context.close();
  console.log("PASS: legacy opaque shares hidden with no provider requests, direct public link tracking cleanup, Safari mobile player redirects, bounded blank-player recovery, official story embed, strict TikTok short/parser metadata checks, independent provider and account consent, browser privacy signals, manual TikTok Play, strict provider parsing, tracking stripped, no requests before consent, synthetic inline frames, no Giv’er cookies/referrer, close and fallback links, private/hidden/removed safety, mobile layout.");
}catch(e){console.error(log.slice(-6000));throw e;}
finally{if(browser)await browser.close();app.kill("SIGTERM");await new Promise(done=>{if(app.exitCode!==null)done();else app.once("exit",done);});await rm(dir,{recursive:true,force:true});}
