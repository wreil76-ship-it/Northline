import {isResponse,requireUser} from '@/lib/guard';
import {json,error} from '@/lib/http';
import {LIVE_PILOT,eligibleLiveAccount} from '@/lib/go-live-policy';
export const dynamic='force-dynamic';
/** No environment override, room creation, token minting, or media connections. */
export async function GET(request:Request){
 const s=await requireUser(request);if(isResponse(s))return s;
 const u=s.user;
 if(!eligibleLiveAccount({id:u.id,adult:u.age_band==='adult',public:u.visibility==='public',suspended:u.suspended}))return error('Live preview unavailable.',403);
 return json({enabled:false,status:'not_available',limits:{roomMinutes:LIVE_PILOT.roomMinutes,listeners:LIVE_PILOT.listeners,guests:LIVE_PILOT.guests}});
}
export async function POST(request:Request){
 const s=await requireUser(request,{mutate:true});if(isResponse(s))return s;
 return error('Live hosting is not available.',503);
}
