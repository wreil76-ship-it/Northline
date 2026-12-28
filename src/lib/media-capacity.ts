import type {SqlQuery} from "./db";
import {MAX_MEDIA_BYTES,MAX_MEDIA_COUNT} from "./limits";
// All media admission callers hold the same existing child-safety gate for
// aggregate check and insertion, through commit. Only a row actually removed
// within this transaction may be deducted for avatar replacement.
export async function lockedMediaStorageWouldExceed(query:SqlQuery,extraBytes:number,replacement?:{bytes:number}){
 const [usage]=await query<{n:string;bytes:string}>("select count(*)::text as n,coalesce(sum(octet_length(bytes)),0)::text as bytes from media");
 const count=Number(usage.n)-(replacement?1:0),bytes=Number(usage.bytes)-(replacement?.bytes??0);
 return count>=MAX_MEDIA_COUNT||bytes+extraBytes>MAX_MEDIA_BYTES;
}
