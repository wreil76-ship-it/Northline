import {isResponse,requireUser} from "@/lib/guard";
import {error,json,readJson} from "@/lib/http";
import {previewShareRepair,confirmShareRepair} from "@/lib/repair-share-link";
export const runtime="nodejs";
export async function POST(request:Request,context:{params:Promise<{id:string}>}){
  const session=await requireUser(request,{mutate:true});
  if(isResponse(session))return session;
  const {id}=await context.params;
  if(!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id))return error("Post not found.",404);
  const input=await readJson(request);
  if(!input)return error("Invalid repair request.",400);
  if(input.action==="preview"&&input.consent===true&&Object.keys(input).every(k=>k==="action"||k==="consent")){
    const result=await previewShareRepair(session.user,id);
    if(result.status===200)return json({url:result.url,ticket:result.ticket});
    return json({error:result.error},result.status,result.retryAfter?{"Retry-After":String(result.retryAfter)}:undefined);
  }
  if(input.action==="confirm"&&typeof input.ticket==="string"&&/^[A-Za-z0-9_-]{43}$/.test(input.ticket)&&Object.keys(input).every(k=>k==="action"||k==="ticket")){
    const result=await confirmShareRepair(session.user,id,input.ticket);
    return result.error?error(result.error,result.status):json({post:result.post});
  }
  return error("Explicit consent or a valid repair confirmation is required.",400);
}
