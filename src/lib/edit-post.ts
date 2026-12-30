import { withTransaction } from "./db";
import {lockPlatformPostGate,platformPostProblem} from "./platform-word-filter";
import type { SessionUser } from "./auth";
import { detectPii } from "./pii";
import { extractHashtags, extractMentions } from "./text";
import { publicAgeSql } from "./age-policy";
import { getPost, type FeedPost } from "./social";
import {protectPublicLinks,PUBLIC_LINK_WARNING} from "./public-link-privacy";

type Result = { status: number; error?: string; piiFlags?: string[]; post?: FeedPost };

export async function editPost(author: SessionUser, id: string, body: string, confirmPii: boolean, expectedEditedAt: string | null | undefined): Promise<Result> {
  const protectedBody=protectPublicLinks(body);
  if(protectedBody.blocked)return {status:422,error:PUBLIC_LINK_WARNING};
  body=protectedBody.text;
  if(body.length>2000)return {status:400,error:"Posts can be up to 2,000 characters."};
  const piiFlags = detectPii(body);
  const saved = await withTransaction(async (query): Promise<Result> => {
    // Global gate first, before any post row lock, as in creation/repair.
    const gateProblem=await lockPlatformPostGate(query);
    if(gateProblem)return gateProblem;
    const [row] = await query<{
      body: string; edited_at: string | null; within_window: boolean;
      media_id: string | null; giphy_id: string | null; quote_of_id: string | null;community_gif_id:string|null;
    }>(`select p.body, p.edited_at, p.created_at + interval '5 minutes' > clock_timestamp() as within_window,
                 p.media_id, p.giphy_id, p.quote_of_id,p.community_gif_id
         from posts p join users u on u.id=p.author_id
         where p.id=$1 and p.author_id=$2 and not p.hidden and not p.removed and not u.suspended
         for update of p`, [id, author.id]);
    if (!row) return {status:404,error:"Post not found."};
    if (!row.within_window) return {status:409,error:"The five-minute editing window has closed."};
    if (expectedEditedAt !== undefined &&
        (row.edited_at ? new Date(row.edited_at).getTime() : null) !==
        (expectedEditedAt ? new Date(expectedEditedAt).getTime() : null)) {
      return {status:409,error:"This post changed already. Refresh it before editing again."};
    }
    if (!body && !row.media_id && !row.giphy_id && !row.quote_of_id && !row.community_gif_id) return {status:400,error:"Write something before saving."};
    if (body === row.body) return {status:200};
    const wordProblem=await platformPostProblem(query,body);
    if(wordProblem)return wordProblem;
    if (piiFlags.length && !confirmPii) {
      return {status:409,error:"This post may contain personal information. Confirm before publishing.",piiFlags};
    }
    const oldMentions = new Set(extractMentions(row.body));
    const mentionedIds: string[] = [];
    for (const handle of extractMentions(body)) {
      const [target] = await query<{id:string;mention_policy:string; blocked:boolean; following:boolean}>(
        `select u.id,u.mention_policy,
          exists(select 1 from blocks where (blocker_id=$2 and blocked_id=u.id) or (blocker_id=u.id and blocked_id=$2)) as blocked,
          exists(select 1 from follows where follower_id=u.id and followee_id=$2 and status='accepted') as following
          from users u where u.handle=$1 and not u.suspended and ${publicAgeSql("u")}`,[handle,author.id]);
      if (!target) continue;
      if (target.blocked || (target.id !== author.id && !oldMentions.has(handle) &&
          (target.mention_policy==="mentioned" || (target.mention_policy==="following" && !target.following)))) {
        return {status:403,error:`You cannot mention @${handle}.`};
      }
      mentionedIds.push(target.id);
    }
    // Recheck at the actual write (not request start); never extend the deadline.
    const [updated] = await query<{edited_at:string}>(
      `update posts set body=$3,pii_flags=$4,edited_at=clock_timestamp()
       where id=$1 and author_id=$2 and not hidden and not removed and created_at + interval '5 minutes' > clock_timestamp()
       returning edited_at`,[id,author.id,body,piiFlags]);
    if (!updated) return {status:409,error:"The five-minute editing window has closed."};
    await query("insert into post_edit_history(post_id,body,replaced_at) values($1,$2,$3)",[id,row.body,updated.edited_at]);
    // Keep searchable hashtags and mentions consistent in the same transaction.
    await query("delete from post_hashtags where post_id=$1",[id]);
    for (const tag of extractHashtags(body)) {
      await query("insert into hashtags(tag) values($1) on conflict do nothing",[tag]);
      await query("insert into post_hashtags(post_id,tag) values($1,$2)",[id,tag]);
    }
    await query("delete from mentions where post_id=$1 and not (mentioned_user_id=any($2::uuid[]))",[id,mentionedIds]);
    for (const target of mentionedIds) await query("insert into mentions(post_id,mentioned_user_id) values($1,$2) on conflict do nothing",[id,target]);
    return {status:200};
  });
  if (saved.error) return saved;
  const post = await getPost(author,id);
  return post ? {...saved,post} : {status:404,error:"Post not found."};
}
