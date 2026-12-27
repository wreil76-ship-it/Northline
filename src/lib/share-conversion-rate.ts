import {rateLimitRetryAfter} from "./rate-limit";
// Shared compose/repair budget; no link value in any rate bucket.
export const shareConversionRate=(id:string)=>rateLimitRetryAfter([
  {bucket:"share-convert:"+id,limit:8,windowMs:60_000},
  {bucket:"share-convert:"+id+":hour",limit:40,windowMs:3_600_000},
  {bucket:"share-convert:all",limit:200,windowMs:3_600_000}
]);
