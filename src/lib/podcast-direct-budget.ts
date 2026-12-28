import {hashToken} from "./crypto";
import type {SqlQuery} from "./db";
const MiB=1024*1024;
const bounded=(value:string|undefined,fallback:number,maximum:number):number|null=>{
 if(value===undefined)return fallback;
 if(!/^[1-9]\d*$/.test(value))return null;
 const n=Number(value);return Number.isSafeInteger(n)&&n<=maximum?n:null;
};
// No implicit increase from defaults; malformed or out-of-range operator
// configuration disables direct listening rather than guessing a larger cap.
export function directPodcastBudget(){
 const aggregate=bounded(process.env.GIVER_PODCAST_DIRECT_MONTHLY_MIB,1024,20480);
 const member=bounded(process.env.GIVER_PODCAST_DIRECT_MEMBER_MONTHLY_MIB,100,1024);
 return aggregate!==null&&member!==null&&member<=aggregate?{aggregateBytes:aggregate*MiB,memberBytes:member*MiB}:null;
}
export const podcastDirectAccountHash=(id:string)=>hashToken("giver-podcast-direct-budget-v1:"+id);
export async function prunePodcastDirectBudgets(q:SqlQuery,month=new Date().toISOString().slice(0,7)){
 await q("delete from podcast_direct_bandwidth_month where month<$1",[month]);
}
// Caller holds existing canonical safety gate. Reserve the browser's exact
// response before opening worker stream; do not refund retries/disconnects.
export async function reserveDirectPodcastBytes(q:SqlQuery,viewer:string,bytes:number){
 const budget=directPodcastBudget();
 if(!budget||!Number.isSafeInteger(bytes)||bytes<1||bytes>24*MiB)return false;
 const month=new Date().toISOString().slice(0,7),key=podcastDirectAccountHash(viewer);
 // A persisted later month is evidence of a clock rollback or bad restore.
 // Refuse admission rather than reopen an earlier month's allowance.
 if((await q("select 1 from podcast_direct_bandwidth_month where month>$1 limit 1",[month])).length)return false;
 await prunePodcastDirectBudgets(q,month);
 await q("insert into podcast_direct_bandwidth_month(month,bytes) values($1,0) on conflict do nothing",[month]);
 const [total]=await q<{bytes:string}>("select bytes::text as bytes from podcast_direct_bandwidth_month where month=$1 for update",[month]);
 if(Number(total.bytes)+bytes>budget.aggregateBytes)return false;
 await q("insert into podcast_direct_bandwidth_member(month,member_hash,bytes) values($1,$2,0) on conflict do nothing",[month,key]);
 const [own]=await q<{bytes:string}>("select bytes::text as bytes from podcast_direct_bandwidth_member where month=$1 and member_hash=$2 for update",[month,key]);
 if(Number(own.bytes)+bytes>budget.memberBytes)return false;
 await q("update podcast_direct_bandwidth_month set bytes=bytes+$2 where month=$1",[month,bytes]);
 await q("update podcast_direct_bandwidth_member set bytes=bytes+$3 where month=$1 and member_hash=$2",[month,key,bytes]);return true;
}
