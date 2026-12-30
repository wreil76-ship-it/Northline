import {type SqlQuery,withTransaction} from "./db";
import {parseAdminHandles} from "./admin";
import {hasPlatformBlockedWord,platformPhrase,MAX_PLATFORM_WORDS} from "./platform-word-matcher";

export const PLATFORM_WORD_MESSAGE="This post contains a word or phrase that is not allowed on Giv’er. Edit your text and try again.";
export const PLATFORM_WORD_UNAVAILABLE="Posting is temporarily unavailable. Try again shortly.";
export function isWordFilterOwner(handle:string):boolean{
  // Never give this control to the development fallback or ordinary moderators.
  return parseAdminHandles().includes(handle.toLowerCase());
}

async function lockWordFilter(query:SqlQuery,write:boolean):Promise<void>{
  const rows=await query("select id from platform_word_filter_gate where id=1 "+(write?"for update":"for share"));
  if(rows.length!==1)throw new Error("Required post word policy unavailable");
}
async function readWords(query:SqlQuery):Promise<{phrase:string}[]>{
  const rows=await query<{phrase:string}>("select phrase from platform_blocked_words order by phrase limit $1",[MAX_PLATFORM_WORDS+1]);
  if(rows.length>MAX_PLATFORM_WORDS||rows.some(row=>platformPhrase(row.phrase)!==row.phrase))throw new Error("Invalid post word policy");
  return rows;
}
export type WordPolicyProblem={status:422|503;error:string};
export async function lockPlatformPostGate(query:SqlQuery):Promise<WordPolicyProblem|null>{
  try{await lockWordFilter(query,false);return null;}catch{return {status:503,error:PLATFORM_WORD_UNAVAILABLE};}
}
export async function platformPostProblem(query:SqlQuery,body:string):Promise<WordPolicyProblem|null>{
  // Check under a shared gate in the same transaction as the actual write.
  // Owner mutations acquire the exclusive gate. No stale in-process cache.
  // Never record the rejected content or identify the matching term.
  try{
    await lockWordFilter(query,false);
    const words=(await readWords(query)).map(row=>row.phrase);
    return hasPlatformBlockedWord(body,words)?{status:422,error:PLATFORM_WORD_MESSAGE}:null;
  }catch{
    return {status:503,error:PLATFORM_WORD_UNAVAILABLE};
  }
}
export async function listPlatformWords():Promise<{phrases:string[];limit:number}>{
  return withTransaction(async query=>{
    await lockWordFilter(query,false);
    return {phrases:(await readWords(query)).map(row=>row.phrase),limit:MAX_PLATFORM_WORDS};
  });
}
type ChangeResult={status:200;phrases:string[];limit:number}|{status:400|403|404|409|503;error:string};
export async function changePlatformWord(actorId:string,action:"add"|"remove",phrase:string):Promise<ChangeResult>{
  if(platformPhrase(phrase)!==phrase)return {status:400,error:"Enter a valid word or phrase."};
  try{
    return await withTransaction(async query=>{
      await lockWordFilter(query,true);
      const [actor]=await query<{handle:string;suspended:boolean}>("select handle,suspended from users where id=$1 for share",[actorId]);
      if(!actor||actor.suspended||!isWordFilterOwner(actor.handle))return {status:403,error:"Configured owner access required."};
      const current=(await readWords(query)).map(row=>row.phrase);
      if(action==="add"){
        if(current.includes(phrase))return {status:409,error:"That word or phrase is already blocked."};
        if(current.length>=MAX_PLATFORM_WORDS)return {status:409,error:"The word filter is at its limit."};
        await query("insert into platform_blocked_words(phrase,created_by) values($1,$2)",[phrase,actorId]);
      }else{
        if(!current.includes(phrase))return {status:404,error:"That word or phrase is no longer on the list."};
        await query("delete from platform_blocked_words where phrase=$1",[phrase]);
      }
      await query("insert into platform_word_filter_audit(action,phrase,actor_id) values($1,$2,$3)",[action,phrase,actorId]);
      return {status:200,phrases:(await readWords(query)).map(row=>row.phrase),limit:MAX_PLATFORM_WORDS};
    });
  }catch{
    return {status:503,error:"The word filter is temporarily unavailable."};
  }
}
