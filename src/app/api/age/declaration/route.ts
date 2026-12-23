import { agePolicyEnabled, ownAgePolicy, parseAgeDeclaration } from "@/lib/age-policy";
import { getSession } from "@/lib/auth";
import { withTransaction } from "@/lib/db";
import { assertCsrf,error,json,readJson } from "@/lib/http";
import { hitRateLimit } from "@/lib/rate-limit";
export async function POST(request:Request){
  const csrfError=assertCsrf(request); if(csrfError)return error(csrfError,403);
  if(!agePolicyEnabled())return error("Age eligibility is temporarily unavailable.",503);
  const session=await getSession(request);if(!session)return error("Sign in to continue.",401);
  if(await hitRateLimit("age-declaration:"+session.user.id,3,24*60*60_000))return error("Too many attempts. Contact support if you need help.",429);
  const body=await readJson(request), declaration=parseAgeDeclaration(body?.eligibility);
  if(!declaration)return error("Choose your age eligibility.",422);
  const result=await withTransaction(async query=>{
    const [user]=await query<{age_band:"unknown"|"adult"|"ineligible"}>("select age_band from users where id=$1 for update",[session.user.id]);
    if(!user || user.age_band!=="unknown")return null;
    await query("update users set age_band=$2, age_declared_at=now() where id=$1",[session.user.id,declaration]);
    await query("insert into adult_policy_latch(id) values(1) on conflict do nothing");
    if(declaration==="ineligible")await query("delete from native_push_devices where session_id in (select id from sessions where user_id=$1)",[session.user.id]);
    return ownAgePolicy({age_band:declaration,age_gate_active:true});
  });
  return result ? json({agePolicy:result}) : error("This declaration cannot be changed here. Contact support for assistance.",409);
}
