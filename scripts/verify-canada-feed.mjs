import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
const base = new URL(process.env.BASE_URL ?? "http://127.0.0.1:3000");
if (base.hostname !== "127.0.0.1") throw new Error("Use an isolated local Giv’er database.");
const tag = randomBytes(3).toString("hex");
async function call(jar, path, method = "GET", body, expected = 200) {
  const headers = { origin: base.origin, "sec-fetch-site": "same-origin", cookie: [...jar].map(pair=>pair.join("=")).join("; ") };
  if (method !== "GET" && jar.has("nl_csrf")) headers["x-csrf-token"] = jar.get("nl_csrf");
  if (body) headers["content-type"] = "application/json";
  const r = await fetch(new URL(path, base), {method, headers, body: body && JSON.stringify(body)});
  for (const c of r.headers.getSetCookie()) {
    const pair = c.split(";")[0], i = pair.indexOf("=");
    jar.set(pair.slice(0,i), pair.slice(i+1));
  }
  const data = await r.json();
  assert.equal(r.status, expected, JSON.stringify(data));
  return data;
}
async function signup(prefix) {
  const handle=prefix+tag, jar=new Map();
  await call(jar,"/api/auth/signup","POST",{handle,displayName:handle,email:handle+"@giver.test",password:"Isolated-feed-CA-1a!"});
  return {handle,jar};
}
const reader=await signup("reader"), writer=await signup("writer"), booster=await signup("booster");
const points=[
  ["Canada",true], ["Belleville, ON",true], ["Montréal, Québec",true], ["Nunavut",true], ["Yukon",true],
  ["Vancouver, British Columbia, Canada",true], ["Paris, France",false], ["Toronto",false], ["CA",false],
  ["Nova Scotia, New York",false], ["CANADA",true], ["",false]
];
const authored=[];
for (const [location,included] of points) {
  await call(writer.jar,"/api/me","PATCH",{location});
  const result=await call(writer.jar,"/api/posts","POST",{body:"Location filter example "+authored.length},201);
  authored.push([result.post.id, included, location]);
}
const feed=async(q="")=>(await call(reader.jar,"/api/feed"+q)).posts;
const matches=new Set((await feed("?scope=canada")).map(p=>p.id));
for (const [id,wanted,location] of authored) assert.equal(matches.has(id),wanted,location);
assert.equal((await feed()).length,points.length);
assert.equal((await feed("?location=Belleville%2C%20ON")).length,1);
await call(reader.jar,"/api/users/"+booster.handle+"/relate","POST",{action:"follow"});
await call(booster.jar,"/api/posts/"+authored[0][0]+"/react","POST",{action:"boost"});
await call(booster.jar,"/api/posts/"+authored[6][0]+"/react","POST",{action:"boost"});
const boostedCanada=await feed("?tab=following&scope=canada");
assert.equal(boostedCanada.length,1);
assert.equal(boostedCanada[0].id,authored[0][0]);
await call(reader.jar,"/api/users/"+writer.handle+"/relate","POST",{action:"mute"});
assert.equal((await feed("?scope=canada")).length,0);
console.log("Canada only: provinces, territories, foreign/unknown exclusions, Anywhere, Following boosts and mutes passed.");
