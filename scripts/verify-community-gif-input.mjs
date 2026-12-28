// Hand-generated original two-colour animations. No real photographs,
// media downloads, music, or user records.
import assert from "node:assert/strict";
import sharp from "sharp";
import {processCommunityGif,COMMUNITY_GIF_LIMITS as L} from "../src/lib/community-gif-input.ts";

function gif(frames=2,{width=1,height=1,delay=10,comment=""}={}){
  const signature=Buffer.from("GIF89a","ascii"),screen=Buffer.alloc(7);screen.writeUInt16LE(width,0);screen.writeUInt16LE(height,2);screen[4]=0x80;
  const parts=[signature,screen,Buffer.from([0,0,0,255,255,255])];
  if(comment){const data=Buffer.from(comment);parts.push(Buffer.from([0x21,0xfe,data.length]),data,Buffer.from([0]));}
  for(let i=0;i<frames;i++){
    const control=Buffer.from([0x21,0xf9,4,0,0,0,0,0]);control.writeUInt16LE(delay,4);
    // Independent 1×1 descriptor; alternate black and white palette entries.
    parts.push(control,Buffer.from([0x2c,0,0,0,0,1,0,1,0,0,2,2,i%2?0x4c:0x44,0x01,0]));
  }
  parts.push(Buffer.from([0x3b]));return Buffer.concat(parts);
}
const original=gif(2,{comment:"synthetic private metadata marker"});
const result=await processCommunityGif(original);
assert.ok(!("error" in result),JSON.stringify(result));
assert.equal(result.mime,"image/webp");assert.equal(result.frames,2);assert.equal(result.durationMs,200);
assert.equal(result.width,1);assert.equal(result.height,1);assert.ok(result.bytes.length<=L.outputBytes);
assert.ok(!result.bytes.includes(Buffer.from("synthetic private metadata marker")));
const decoded=await sharp(result.bytes,{animated:true}).raw().toBuffer({resolveWithObject:true});
assert.equal(decoded.info.height,2);assert.notEqual(decoded.data[0],decoded.data[decoded.info.channels]);
const metadataOnly=await processCommunityGif(gif(2,{comment:"different synthetic marker"}));
assert.ok(!("error" in metadataOnly));assert.equal(metadataOnly.sha256,result.sha256);
for(const invalid of [Buffer.alloc(L.inputBytes+1),Buffer.from("GIF89a"),gif(1),gif(49),gif(2,{width:641}),gif(2,{height:641}),gif(7,{delay:100}),gif(2,{delay:101}),original.subarray(0,original.length-6)]){
  assert.ok("error" in await processCommunityGif(invalid),"reject oversize, malformed, static, excessive frames/size/time");
}
const png=await sharp({create:{width:32,height:32,channels:3,background:"#123456"}}).png().toBuffer();
assert.ok("error" in await processCommunityGif(png),"reject spoofed PNG");
console.log("Original synthetic animation: normalized animated WebP, correct frames/timing, stripped comments, deterministic dedupe; rejected oversized, static, truncated, wrong-format and excessive animation.");
