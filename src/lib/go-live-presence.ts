import type {SqlQuery} from './db';
import {liveWatchdogHealthyInTransaction,LIVE_WORKER_HEALTH_MS} from './go-live-worker-health';
/** Only the current exact provider snapshot; no event or attendance history. */
export async function confirmedLivePresence(q:SqlQuery,roomId:string,participantId:string,now:Date){
 if(!await liveWatchdogHealthyInTransaction(q,now))return false;
 const [r]=await q(`select 1 from go_live_connected_presence p join go_live_admissions a on a.id=p.participant_id and a.room_id=p.room_id join go_live_room_control c on c.room_id=p.room_id join go_live_rooms r on r.id=p.room_id where p.room_id=$1 and p.participant_id=$2 and c.phase='open' and r.status='running' and p.confirmed_at<=$3 and p.confirmed_at>$4 and not exists(select 1 from go_live_participant_leave_intents l where l.room_id=p.room_id and l.participant_id=p.participant_id)`,[roomId,participantId,now.toISOString(),new Date(now.getTime()-LIVE_WORKER_HEALTH_MS).toISOString()]);return !!r;
}
