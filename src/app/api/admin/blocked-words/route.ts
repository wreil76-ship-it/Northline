import {isResponse,requireUser} from "@/lib/guard";
import {error,json} from "@/lib/http";
import {isWordFilterOwner,listPlatformWords,changePlatformWord} from "@/lib/platform-word-filter";
import {platformPhrase} from "@/lib/platform-word-matcher";
import {rateLimitRetryAfter} from "@/lib/rate-limit";

export const runtime="nodejs";
async function boundedJson(request:Request):Promise<Record<string,unknown>|null>{
  if(!request.body)return null;
  const declared=request.headers.get("content-length");
  if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>2048))return null;
  const reader=request.body.getReader(),parts:Uint8Array[]=[];let total=0;
  try{
    while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;
      if(total>2048){await reader.cancel();return null;}parts.push(value);}
    const value=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(parts)));
    return value&&typeof value==="object"&&!Array.isArray(value)?value:null;
  }catch{return null;}finally{reader.releaseLock();}
}
export async function GET(request:Request){
  const session=await requireUser(request,{admin:true});
  if(isResponse(session))return session;
  if(!isWordFilterOwner(session.user.handle))return error("Configured owner access required.",403);
  try{return json(await listPlatformWords(),200,{"X-Robots-Tag":"noindex, nofollow"});}
  catch{return error("The word filter is temporarily unavailable.",503);}
}
export async function POST(request:Request){
  const session=await requireUser(request,{admin:true,mutate:true});
  if(isResponse(session))return session;
  if(!isWordFilterOwner(session.user.handle))return error("Configured owner access required.",403);
  try{
    const retry=await rateLimitRetryAfter([
      {bucket:"platform-word-filter:owner:"+session.user.id,limit:15,windowMs:60_000},
      {bucket:"platform-word-filter:all",limit:100,windowMs:24*60*60_000}
    ]);
    if(retry!==null)return json({error:"Too many word filter changes. Try again later."},429,{"Retry-After":String(retry)});
    const input=await boundedJson(request);
    if(!input||Object.keys(input).some(key=>key!=="action"&&key!=="phrase")||
      (input.action!=="add"&&input.action!=="remove"))return error("Choose add or remove.",400);
    const phrase=platformPhrase(input.phrase);
    if(phrase===null)return error("Enter a valid word or phrase, up to 80 characters.",400);
    const result=await changePlatformWord(session.user.id,input.action,phrase);
    if(result.status!==200)return error(result.error,result.status);
    return json({phrases:result.phrases,limit:result.limit},200,{"X-Robots-Tag":"noindex, nofollow"});
  }catch{return error("The word filter is temporarily unavailable.",503);}
}
