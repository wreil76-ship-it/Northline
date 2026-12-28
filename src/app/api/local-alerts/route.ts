import { isResponse,requireUser } from "@/lib/guard";
import { json,error } from "@/lib/http";
import { getLocalAlerts } from "@/lib/local-alerts";

export async function GET(request:Request){
  const session=await requireUser(request);if(isResponse(session))return session;
  // No personal lookup parameters or arbitrary URLs. The same public dataset
  // is returned to all eligible members, who filter it on their own devices.
  if(new URL(request.url).search)return error("Local alerts do not accept personal location or search parameters.",400);
  return json(await getLocalAlerts(),200,{"X-Robots-Tag":"noindex, nofollow, noarchive"});
}
