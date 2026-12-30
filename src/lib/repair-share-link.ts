// Author-only privacy repair. A ticket contains no original URL and is not
// persistent; it is bound to the author, post and unchanged body fingerprint.
import {randomBytes,createHash} from "node:crypto";
import {sqlOne,withTransaction} from "./db";
import {publicAgeSql} from "./age-policy";
import {findPrivateShare,validConvertedUrl,CONVERSION_FAILURE} from "./share-conversion";
import {resolveFacebookShare} from "./facebook-share";
import {resolveTikTokShare} from "./tiktok-share";
import {protectPublicLinks,publicLinkText} from "./public-link-privacy";
import {publicationSafetyProblem} from "./publication-safety";
import {lockPlatformPostGate,platformPostProblem} from "./platform-word-filter";
import {extractHashtags} from "./text";
import {getPost} from "./social";
import type {SessionUser} from "./auth";
import {shareConversionRate} from "./share-conversion-rate";

const unavailable="Post not found.";
const changed="This post changed or the repair expired. Review it and try again.";
type Stored={body:string;edited_at:string|null};
type Approved={author:string;post:string;fingerprint:string;url:string;expires:number};
const previews=new Map<string,Approved>();
const fingerprint=(r:Stored)=>createHash("sha256").update(JSON.stringify([r.body,r.edited_at])).digest("hex");
const scope=(lock=false)=>`select p.body,p.edited_at from posts p join users u on u.id=p.author_id
 where p.id=$1 and p.author_id=$2 and not p.hidden and not p.removed
 and not u.suspended and u.visibility='public' and ${publicAgeSql("u")} ${lock?"for update of p,u":""}`;
function replaceOne(body:string,url:string){
  const candidate=findPrivateShare(body);
  if(!candidate||!protectPublicLinks(candidate.raw).blocked||!validConvertedUrl(url,candidate.provider))return null;
  const updated=body.slice(0,candidate.index)+url+body.slice(candidate.index+candidate.raw.length);
  if(updated===body||updated.length>2000||publicationSafetyProblem(publicLinkText(updated)))return null;
  // Other existing hidden links remain hidden and unmodified until the author
  // explicitly chooses to repair them. Never accept arbitrary body text.
  return updated;
}
export async function previewShareRepair(author:SessionUser,post:string){
  const row=await sqlOne<Stored>(scope(),[post,author.id]);
  if(!row)return {status:404,error:unavailable};
  const candidate=findPrivateShare(row.body);
  if(!candidate||!protectPublicLinks(candidate.raw).blocked)return {status:422,error:CONVERSION_FAILURE};
  const retryAfter=await shareConversionRate(author.id);
  if(retryAfter!==null)return {status:429,error:"Too many link conversions. Try again shortly.",retryAfter};
  const result=await(candidate.provider==="Facebook"?resolveFacebookShare(candidate.url):resolveTikTokShare(candidate.url));
  const url=result?validConvertedUrl(result.url,candidate.provider):null;
  if(!url||!replaceOne(row.body,url))return {status:422,error:CONVERSION_FAILURE};
  // No automatic write. Discard if the author or post state changed while the
  // provider metadata was checked; confirmation checks again in a locked tx.
  const fresh=await sqlOne<Stored>(scope(),[post,author.id]);
  if(!fresh||fingerprint(fresh)!==fingerprint(row))return {status:409,error:changed};
  const now=Date.now();
  for(const [key,v] of previews)if(v.expires<=now)previews.delete(key);
  while(previews.size>=256)previews.delete(previews.keys().next().value!);
  const ticket=randomBytes(32).toString("base64url");
  previews.set(ticket,{author:author.id,post,fingerprint:fingerprint(row),url,expires:now+120_000});
  setTimeout(()=>previews.delete(ticket),120_000).unref();
  return {status:200,url,ticket};
}
export async function confirmShareRepair(author:SessionUser,post:string,ticket:string){
  const approved=previews.get(ticket);
  if(!approved||approved.author!==author.id||approved.post!==post||approved.expires<=Date.now())return {status:409,error:changed};
  // Consume once before the transaction. No provider call on confirmation.
  previews.delete(ticket);
  const saved=await withTransaction(async(query)=>{
    const gateProblem=await lockPlatformPostGate(query);
    if(gateProblem)return gateProblem;
    const [row]=await query<Stored>(scope(true),[post,author.id]);
    if(!row)return {status:404,error:unavailable};
    if(fingerprint(row)!==approved.fingerprint)return {status:409,error:changed};
    const body=replaceOne(row.body,approved.url);
    if(!body)return {status:422,error:CONVERSION_FAILURE};
    const wordProblem=await platformPostProblem(query,publicLinkText(body));
    if(wordProblem)return wordProblem;
    const [updated]=await query<{edited_at:string}>(`update posts set body=$3,edited_at=clock_timestamp()
      where id=$1 and author_id=$2 and not hidden and not removed returning edited_at`,[post,author.id,body]);
    if(!updated)return {status:409,error:changed};
    // Existing moderation/evidence retention semantics remain in force.
    await query("insert into post_edit_history(post_id,body,replaced_at) values($1,$2,$3)",[post,row.body,updated.edited_at]);
    // A removed URL fragment may have looked like a hashtag. Remove stale
    // associations only; never create new mentions, hashtags or notifications.
    const oldTags=extractHashtags(row.body),newTags=new Set(extractHashtags(body));
    const removed=oldTags.filter(tag=>!newTags.has(tag));
    if(removed.length)await query("delete from post_hashtags where post_id=$1 and tag=any($2::text[])",[post,removed]);
    return {status:200};
  });
  if(saved.error)return saved;
  const result=await getPost(author,post);
  return result?{status:200,post:result}:{status:404,error:unavailable};
}
