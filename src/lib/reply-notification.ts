// Recipient expansion is intentionally confined to nested replies in an
// existing Cabin thread. Both inbox and native push use this exact ancestry
// rule, then independently apply their usual visibility and unread checks.
// These aliases are fixed server-owned SQL names, never request data.
export function cabinRootReplyOwnerSql(reply: string, parent: string): string {
  return `case when ${reply}.cabin_id is not null
    and ${parent}.cabin_id = ${reply}.cabin_id and ${parent}.reply_to_id is not null
    then (with recursive lineage(id, reply_to_id, author_id, depth) as (
      select ${parent}.id, ${parent}.reply_to_id, ${parent}.author_id, 1
      union all
      select ancestor.id, ancestor.reply_to_id, ancestor.author_id, x.depth + 1
        from lineage x join posts ancestor on ancestor.id = x.reply_to_id
        where x.depth < 64 and ancestor.cabin_id = ${reply}.cabin_id
    ) select author_id from lineage where reply_to_id is null)
    else null end`;
}
