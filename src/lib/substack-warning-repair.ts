import { withTransaction } from "./db";
import { detectPii, hasSubstackArticleId } from "./pii";

// Recheck only published posts with a previously stored SIN warning and
// this exact article URL prefix. Never remove unrelated flags, unhide a
// post, change its text, or alter a moderation record. This is idempotent.
export async function repairSubstackArticleWarnings(): Promise<number> {
  return withTransaction(async query => {
    const candidates = await query<{id:string;body:string}>(
      "select id, body from posts where hidden=false and removed=false and 'sin'=any(pii_flags) and body like $1 for update",
      ["%https://substack.com/home/post/p-%"],
    );
    let fixed=0;
    for (const post of candidates) {
      if (!hasSubstackArticleId(post.body) || detectPii(post.body).includes("sin")) continue;
      const rows=await query("update posts set pii_flags=array_remove(pii_flags,'sin') where id=$1 and hidden=false and removed=false and 'sin'=any(pii_flags) returning id",[post.id]);
      fixed+=rows.length;
    }
    return fixed;
  });
}
