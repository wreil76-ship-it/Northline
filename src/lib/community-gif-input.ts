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
