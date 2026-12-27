// Local draft detection only. No network or persistence here.
import {parseSocialVideo} from "./social-video";
export const CONVERSION_FAILURE="This link could not be verified as public. Use the direct public video, Reel or page address instead.";
export const CONVERSION_CONSENT="Convert this link privately before posting. Giv’er will send the shortened URL to its provider to check the public destination (not your Giv’er credentials or post). Only the verified direct URL replaces it. The original creator or information inside the media may still be visible.";
export function privateShareCandidate(raw:string){
  if(raw.length>2048||!/^https:\/\//i.test(raw)||/\s/.test(raw))return null;
  const parsed=parseSocialVideo(raw);
  return parsed?.short&&(parsed.provider==="Facebook"||parsed.provider==="TikTok")?{url:parsed.url,provider:parsed.provider}:null;
}
export function findPrivateShare(body:string){
  for(const match of body.matchAll(/https:\/\/[^\s<>"'“”‘’\\]+/giu)){
    const index=match.index!;
    if(index>0&&/[\p{L}\p{N}\p{M}_@./:+%=-]/u.test(body[index-1]))continue;
    const raw=match[0].replace(/[.,!?;:…\])}]+$/u,"");
    const parsed=privateShareCandidate(raw);
    if(parsed)return {index,raw,provider:parsed.provider,url:parsed.url};
  }
  return null;
}
export function validConvertedUrl(raw:string,provider:"Facebook"|"TikTok"){
  const parsed=parseSocialVideo(raw);
  return parsed&&!parsed.short&&parsed.provider===provider&&parsed.url===raw?parsed.url:null;
}
