// Hand-generated original two-colour animations. No real photographs,
// media downloads, music, or user records.
import assert from "node:assert/strict";
import sharp from "sharp";
import {processCommunityGif,processCommunityMeme,COMMUNITY_MEME_LIMITS as M,COMMUNITY_GIF_LIMITS as L} from "../src/lib/community-gif-input.ts";

function gif(frames=2,{width=1,height=1,delay=10,delays=null,comment=""}={}){
  const signature=Buffer.from("GIF89a","ascii"),screen=Buffer.alloc(7);screen.writeUInt16LE(width,0);screen.writeUInt16LE(height,2);screen[4]=0x80;
  const parts=[signature,screen,Buffer.from([0,0,0,255,255,255])];
  if(comment){const data=Buffer.from(comment);parts.push(Buffer.from([0x21,0xfe,data.length]),data,Buffer.from([0]));}
  for(let i=0;i<frames;i++){
    const control=Buffer.from([0x21,0xf9,4,0,0,0,0,0]);control.writeUInt16LE(delays?delays[i]:delay,4);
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
for(const invalid of [Buffer.alloc(L.inputBytes+1),Buffer.from("GIF89a"),gif(1),gif(65),gif(2,{width:641}),gif(2,{height:641}),gif(9,{delay:100}),gif(2,{delay:101}),original.subarray(0,original.length-6)]){
  assert.ok("error" in await processCommunityGif(invalid),"reject oversize, malformed, static, excessive frames/size/time");
}
const exactDelays=Array.from({length:64},(_,i)=>i%2?13:12);
const boundary=await processCommunityGif(gif(64,{delays:exactDelays}));
assert.ok(!("error" in boundary));assert.equal(boundary.frames,64);assert.equal(boundary.durationMs,8000);
const tooLong=[...exactDelays];tooLong[0]++;
assert.ok("error" in await processCommunityGif(gif(64,{delays:tooLong})));
function padded(g,n){
 let remain=n-g.length-3;const parts=[Buffer.from([0x21,0xfe])];
 while(remain>0){let len=Math.min(255,remain-1);if(remain-(len+1)===1)len--;assert.ok(len>0);parts.push(Buffer.from([len]),Buffer.alloc(len,0x58));remain-=len+1;}
 parts.push(Buffer.from([0]));
 const out=Buffer.concat([g.subarray(0,19),...parts,g.subarray(19)]);assert.equal(out.length,n);return out;
}
const fullInput=padded(gif(2),L.inputBytes),full=await processCommunityGif(fullInput);
assert.ok(!("error" in full));assert.equal(full.sha256,result.sha256);
assert.ok("error" in await processCommunityGif(Buffer.concat([fullInput,Buffer.from([0])])));
async function detailed(tile){
 const width=320,height=320,frames=48,raw=Buffer.alloc(width*height*frames*3);
 for(let k=0;k<frames;k++)for(let y=0;y<height;y++)for(let x=0;x<width;x++){
   const p=((k*height+y)*width+x)*3,v=((Math.floor((x+k*2)/tile)*71+Math.floor((y+k)/tile)*117+k*3)&255);
   raw[p]=v;raw[p+1]=v^0xab;raw[p+2]=v^0x55;
 }
 return sharp(raw,{raw:{width,height:height*frames,channels:3,pageHeight:height}})
   .gif({colours:64,effort:1,dither:0,delay:Array(frames).fill(120),loop:0,keepDuplicateFrames:true}).toBuffer();
}
const larger=await processCommunityGif(await detailed(32));
assert.ok(!("error" in larger));assert.ok(larger.bytes.length>131072&&larger.bytes.length<=L.outputBytes);
assert.ok("error" in await processCommunityGif(await detailed(12)),"larger output cap remains fail-closed on complex animations");
const png=await sharp({create:{width:32,height:32,channels:3,background:"#123456"}}).png().toBuffer();
assert.ok("error" in await processCommunityGif(png),"reject spoofed PNG");
console.log("Original synthetic animation: normalized animated WebP, correct frames/timing, stripped comments, deterministic dedupe; rejected oversized, static, truncated, wrong-format and excessive animation. Exact 4 MiB, 64 frames, eight seconds and larger processed output boundaries verified.");

const memeSvg=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="960" height="640"><rect width="960" height="640" fill="#fcfcfc"/><rect x="20" y="20" width="920" height="100" fill="#112233"/><text x="80" y="90" font-size="64" fill="#ffffff">SYNTHETIC ONLY</text><circle cx="480" cy="360" r="150" fill="#ab3333"/></svg>');
const pixels=sharp(memeSvg);
const staticPng=await pixels.clone().withMetadata({exif:{IFD0:{ImageDescription:"Synthetic private metadata marker"}}}).png().toBuffer();
const staticJpeg=await pixels.clone().withMetadata({orientation:6,exif:{IFD0:{ImageDescription:"Synthetic private metadata marker"}}}).jpeg().toBuffer();
for(const source of [staticPng,staticJpeg]){
 const clean=await processCommunityMeme(source);assert.ok(!("error" in clean),JSON.stringify(clean));
 assert.equal(clean.mime,"image/webp");assert.equal(clean.frames,1);assert.equal(clean.durationMs,0);assert.ok(clean.width<=640&&clean.height<=640);assert.ok(clean.bytes.length<=M.outputBytes);assert.ok(!clean.bytes.includes(Buffer.from("Synthetic private metadata marker")));
 const metadata=await sharp(clean.bytes,{animated:true}).metadata();assert.equal(metadata.format,"webp");assert.equal(metadata.pages??1,1);assert.ok(!metadata.exif&&!metadata.xmp&&!metadata.iptc&&!metadata.icc);
 assert.equal("error" in await processCommunityGif(source),true);
}
const oriented=await processCommunityMeme(staticJpeg);assert.ok(!("error" in oriented));assert.ok(oriented.height>oriented.width,"EXIF orientation baked into pixels");
const animationChunk=Buffer.concat([staticPng.subarray(0,33),Buffer.from([0,0,0,8,97,99,84,76,0,0,0,2,0,0,0,0,0,0,0,0]),staticPng.subarray(33)]);
const large=await sharp({create:{width:1601,height:30,channels:3,background:"#123456"}}).png().toBuffer();
for(const invalid of [original,Buffer.from("not an image"),staticPng.subarray(0,staticPng.length-8),Buffer.concat([staticPng,Buffer.from([0])]),Buffer.concat([staticJpeg,staticJpeg]),animationChunk,large,Buffer.alloc(M.inputBytes+1),result.bytes]){
 assert.ok("error" in await processCommunityMeme(invalid),"static rejects animation, APNG, corrupt/concatenated, wrong format and oversize");
}
console.log("Static original JPEG/PNG: bounded 640px WebP, single frame, orientation normalized, metadata stripped, animation/APNG/corrupt/concatenated and oversize rejected.");
