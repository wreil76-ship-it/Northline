import { parseAdminHandles } from "@/lib/admin";
import { requireUser, isResponse } from "@/lib/guard";
import { error, json, readJson } from "@/lib/http";
import { createHold, dismissWithoutHold, disposeHold, extendHold, holdCandidate, holdEvents, holdSummaries, retryHoldPurge } from "@/lib/child-safety-holds";

const owner = (handle:string) => parseAdminHandles().includes(handle.toLowerCase());

export async function GET(request:Request){
  const session=await requireUser(request);if(isResponse(session))return session;
  if(!owner(session.user.handle))return error("Unavailable.",404);
  const params=new URL(request.url).searchParams;
  const report=params.get("report"),caseId=params.get("case");
  if(report&&caseId)return error("Choose one case reference.",400);
  if(report){const candidate=await holdCandidate(report);return candidate?json(candidate):error("Case unavailable.",404);}
  if(caseId){const result=await holdEvents(caseId);return result?json(result):error("Case unavailable.",404);}
  return json({cases:await holdSummaries()});
}
export async function POST(request:Request){
  const session=await requireUser(request,{mutate:true});if(isResponse(session))return session;
  if(!owner(session.user.handle))return error("Unavailable.",404);
  const body=await readJson(request);if(!body)return error("Invalid safeguarding request.",400);
  let result;
  try{
    switch(body.action){
      case "dismiss":result=await dismissWithoutHold(session.user.id,body);break;
      case "create":result=await createHold(session.user.id,body);break;
      case "extend":result=await extendHold(session.user.id,body);break;
      case "dispose":result=await disposeHold(session.user.id,body);break;
      case "retryPurge":result=await retryHoldPurge(session.user.id,body);break;
      default:return error("Unknown safeguarding action.",400);
    }
  }catch{
    // Do not log identifiers, evidence, authority text, or internal DB/filesystem errors.
    return error("Safeguarding operation unavailable. No success has been confirmed. Review the case metadata.",503);
  }
  return json({caseId:result.caseId,state:result.state,...(result.remoteMediaPurgePending?{remoteMediaPurgePending:true}:{}),...(result.error?{error:result.error}:{ok:true})},result.status);
}
