// Unconnected draft foundation. Do not store/render or publish merely because
// decoding succeeds: ownership, rights consent, listing review and safeguarding
// are separate mandatory gates. No network or file writes.
import sharp from "sharp";
import { createHash } from "node:crypto";

export const COMMUNITY_GIF_LIMITS=Object.freeze({
  inputBytes:4*1024*1024,outputBytes:256*1024,inputDimension:640,outputDimension:320,
  frames:64,durationMs:8000,minFrameMs:40,maxFrameMs:1000,
  perMember:25,globalCount:200,globalBytes:25*1024*1024,
});
const L=COMMUNITY_GIF_LIMITS;
const rejected={error:"Choose an animated GIF up to 4 MiB, 640 × 640, 64 frames and eight seconds. The processed GIF must fit 256 KiB."} as const;
type Processed={bytes:Buffer;sha256:string;width:number;height:number;frames:number;durationMs:number;mime:"image/webp"};
export async function processCommunityGif(input:Buffer):Promise<Processed|typeof rejected>{
  if(!input.length||input.length>L.inputBytes||!["GIF87a","GIF89a"].includes(input.subarray(0,6).toString("ascii")))return rejected;
  try{
    // Parse headers before decoding. Cap total decompressed pixels, not just
    // compressed size; fail closed on corrupt files, static images and timing.
    const image=sharp(input,{animated:true,failOn:"warning",limitInputPixels:L.inputDimension*L.inputDimension*L.frames});
    const meta=await image.metadata();
    const width=meta.width??0,height=meta.pageHeight??0,frames=meta.pages??0;
    if(meta.format!=="gif"||width<1||height<1||width>L.inputDimension||height>L.inputDimension||frames<2||frames>L.frames||
      meta.height!==height*frames||!Array.isArray(meta.delay)||meta.delay.length!==frames)return rejected;
    const delays=meta.delay.map(ms=>Math.max(L.minFrameMs,ms));
    if(delays.some(ms=>!Number.isSafeInteger(ms)||ms>L.maxFrameMs))return rejected;
    const durationMs=delays.reduce((sum,ms)=>sum+ms,0);
    if(durationMs>L.durationMs)return rejected;
    // Re-encode decoded pixels; do not preserve comments, EXIF, profiles,
    // application extensions, filename, or any source bytes.
    const bytes=await image.resize({width:L.outputDimension,height:L.outputDimension,fit:"inside",withoutEnlargement:true})
      .webp({quality:65,effort:2,loop:0,delay:delays}).toBuffer();
    if(bytes.length>L.outputBytes)return rejected;
    const verified=await sharp(bytes,{animated:true,failOn:"warning",limitInputPixels:L.outputDimension*L.outputDimension*L.frames}).metadata();
    const w=verified.width??0,h=verified.pageHeight??0;
    if(verified.format!=="webp"||verified.pages!==frames||w<1||h<1||w>L.outputDimension||h>L.outputDimension||
       verified.height!==h*frames||verified.exif||verified.iptc||verified.xmp||!Array.isArray(verified.delay)||verified.delay.length!==frames||
       verified.delay.reduce((sum,ms)=>sum+ms,0)>L.durationMs)return rejected;
    return {bytes,sha256:createHash("sha256").update(bytes).digest("hex"),width:w,height:h,frames,durationMs,mime:"image/webp"};
  }catch{return rejected;}
}

// Same shared compressed/input quotas as animations; a single larger still
// frame preserves text readability without increasing per-asset storage.
export const COMMUNITY_MEME_LIMITS=Object.freeze({inputDimension:1600,outputDimension:640,inputBytes:L.inputBytes,outputBytes:L.outputBytes});
const M=COMMUNITY_MEME_LIMITS;
const memeRejected={error:"Choose a static JPEG or PNG up to 4 MiB and 1600 × 1600. Giv’er converts it to WebP up to 640 × 640 and 256 KiB."} as const;
export type CommunityAssetKind="gif"|"meme";
export function communityAssetKind(value:unknown):CommunityAssetKind|null{return value==null||value==="gif"?"gif":value==="meme"?"meme":null;}
// Reject animated PNG container extensions, malformed chunk bounds and
// appended payloads rather than quietly selecting their first frame.
function staticPng(input:Buffer){
 if(!input.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return false;
 let offset=8,first=true;
 while(offset+12<=input.length){
   const size=input.readUInt32BE(offset),type=input.toString("ascii",offset+4,offset+8);
   if(size>input.length-offset-12||["acTL","fcTL","fdAT"].includes(type)||first&&type!=="IHDR")return false;
   offset+=size+12;first=false;
   if(type==="IEND")return size===0&&offset===input.length;
 }
 return false;
}
// JPEG marker/scan walk: reject multiple images, malformed lengths and
// concatenated trailing payloads, while allowing bounded EXIF segments (which
// will be discarded after the decoded pixels are oriented).
function staticJpeg(input:Buffer){
 if(input.length<4||input[0]!==255||input[1]!==216)return false;
 let offset=2,scan=false;
 while(offset<input.length){
   if(scan){
     if(input[offset++]!==255)continue;
     while(offset<input.length&&input[offset]===255)offset++;
     if(offset>=input.length)return false;
     const marker=input[offset];
     if(marker===0||(marker>=208&&marker<=215)){offset++;continue;}
     offset--;scan=false;
   }
   if(input[offset++]!==255)return false;
   while(offset<input.length&&input[offset]===255)offset++;
   if(offset>=input.length)return false;
   const marker=input[offset++];
   if(marker===217)return offset===input.length;
   if(marker===216||marker===0||marker>=208&&marker<=215||offset+2>input.length)return false;
   const length=input.readUInt16BE(offset);
   if(length<2||offset+length>input.length)return false;
   if(marker===226&&input.subarray(offset+2,offset+6).equals(Buffer.from([77,80,70,0])))return false;
   offset+=length;
   if(marker===218)scan=true;
 }
 return false;
}
export async function processCommunityMeme(input:Buffer):Promise<Processed|typeof memeRejected>{
 if(!input.length||input.length>M.inputBytes)return memeRejected;
 const format=staticPng(input)?"png":staticJpeg(input)?"jpeg":null;
 if(!format)return memeRejected;
 try{
   const image=sharp(input,{animated:true,failOn:"warning",limitInputPixels:M.inputDimension*M.inputDimension});
   const meta=await image.metadata();
   if(meta.format!==format||(meta.pages??1)!==1||!meta.width||!meta.height||meta.width>M.inputDimension||meta.height>M.inputDimension)return memeRejected;
   const bytes=await image.rotate().resize({width:M.outputDimension,height:M.outputDimension,fit:"inside",withoutEnlargement:true}).webp({quality:82,effort:2}).toBuffer();
   if(!bytes.length||bytes.length>M.outputBytes)return memeRejected;
   const verified=await sharp(bytes,{animated:true,failOn:"warning",limitInputPixels:M.outputDimension*M.outputDimension}).metadata();
   const width=verified.width??0,height=verified.height??0;
   if(verified.format!=="webp"||(verified.pages??1)!==1||width<1||height<1||width>M.outputDimension||height>M.outputDimension||
      verified.exif||verified.iptc||verified.xmp||verified.icc||verified.delay?.length)return memeRejected;
   return {bytes,sha256:createHash("sha256").update(bytes).digest("hex"),width,height,frames:1,durationMs:0,mime:"image/webp"};
 }catch{return memeRejected;}
}
