import {isResponse,requireUser} from '@/lib/guard';
import {json,error,readJson} from '@/lib/http';
import {withTransaction} from '@/lib/db';
import {LIVE_PILOT,eligibleLiveAccount} from '@/lib/go-live-policy';
import {productionLiveAvailable,productionLiveServiceConfig,liveDirectoryInTransaction,executeLiveActionInTransaction,lookupLiveGuestInTransaction} from '@/lib/go-live-service';
export const dynamic='force-dynamic';
/** All active branches are hard-disabled, regardless of environment variables.
 * No current runtime provider config/credential path. */
export async function GET(request:Request){
 const s=await requireUser(request);if(isResponse(s))return s;const u=s.user;
 if(!eligibleLiveAccount({id:u.id,adult:u.age_band==='adult',public:u.visibility==='public',suspended:u.suspended}))return error('Live preview unavailable.',403);
 if(!productionLiveAvailable()||!productionLiveServiceConfig())return json({enabled:false,status:'not_available',limits:{roomMinutes:LIVE_PILOT.roomMinutes,listeners:LIVE_PILOT.listeners,guests:LIVE_PILOT.guests}});
 const params=new URL(request.url).searchParams;if(params.has('guestHandle')){
  const r=await withTransaction(q=>lookupLiveGuestInTransaction(q,u.id,s.sessionId,params.get('roomId')??'',params.get('guestHandle'),new Date()));return r.ok?json(r.candidate):error(r.error,r.status);
 }
 const r=await withTransaction(q=>liveDirectoryInTransaction(q,u.id,s.sessionId,new Date()));return r.ok?json({enabled:r.enabled,creator:r.creator,rooms:r.rooms}):error(r.error,r.status);
}
export async function POST(request:Request){
 const s=await requireUser(request,{mutate:true});if(isResponse(s))return s;
 const config=productionLiveServiceConfig();if(!productionLiveAvailable()||!config)return error('Live hosting is not available.',503);
 const body=await readJson(request);if(!body)return error('Invalid live action.',400);
 const r=await withTransaction(q=>executeLiveActionInTransaction(q,s.user.id,s.sessionId,body,config,new Date()));
 if(!r.ok)return error(r.error,r.status);
 const {ok,...payload}=r;return json(payload);
}
