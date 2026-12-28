import type {SqlQuery} from './db';

export const LIVE_WORKER_HEALTH_MS=8_000;
export const LIVE_WORKER_LEASE_MS=20_000;
export const LIVE_WORKER_RETRY_MS=2_000;

export async function liveWatchdogHealthyInTransaction(q:SqlQuery,now:Date):Promise<boolean>{
 if(!Number.isFinite(now.getTime()))return false;
 const [row]=await q<{healthy:boolean}>(`select verified_policy and coalesce(healthy_until>$1::timestamptz and healthy_until<=$2::timestamptz,false) as healthy
   from go_live_worker_lease where singleton=true for share`,[now.toISOString(),new Date(now.getTime()+LIVE_WORKER_HEALTH_MS).toISOString()]);
 return row?.healthy===true;
}
