import { adultContactSql } from "./age-policy";
import { newToken } from "./crypto";
import { sqlOne, withTransaction, type SqlQuery } from "./db";
import { inviteCode } from "./invite-code";
import { SITE_ORIGIN } from "./public-pages";

type InviteSummary = { link: string | null; membersJoined: number; joinedWithInvite: boolean };

const summarySql = () => `select l.code, (
  select count(*)::int
  from member_invite_credits c join users i on i.id = c.invitee_id
  join users owner on owner.id = c.inviter_id
  where c.inviter_id = u.id and not i.suspended and not owner.suspended
    and ${adultContactSql("i")} and ${adultContactSql("owner")}
) as members_joined, exists(select 1 from member_invite_credits c where c.invitee_id = u.id) as joined_with_invite
from users u left join member_invite_links l on l.user_id = u.id where u.id = $1`;

type SummaryRow = { code: string | null; members_joined: number; joined_with_invite: boolean };
function summarize(row: SummaryRow | null): InviteSummary {
  const code = inviteCode(row?.code);
  return {
    // The fragment stays in the recipient's browser; never transmitted on
    // opening the landing page or in HTTP Referer. Signup sends it only when opted in.
    link: code ? `${SITE_ORIGIN}/#invite=${code}` : null,
    membersJoined: row?.members_joined ?? 0,
    joinedWithInvite: row?.joined_with_invite ?? false,
  };
}

export async function ownInviteSummary(id: string): Promise<InviteSummary> {
  return summarize(await sqlOne<SummaryRow>(summarySql(), [id]));
}

export async function createOwnInviteLink(id: string): Promise<InviteSummary | null> {
  return withTransaction(async query => {
    const [member] = await query(`select 1 from users u where u.id=$1 and not u.suspended and ${adultContactSql("u")} for update`, [id]);
    if (!member) return null;
    // Serialize with deletion, suspension, eligibility and concurrent creates.
    await query(`insert into member_invite_links(user_id,code)
      values($1,$2) on conflict(user_id) do nothing`, [id,newToken()]);
    const [row] = await query<SummaryRow>(summarySql(), [id]);
    return summarize(row ?? null);
  });
}

// Only called inside the new account transaction after all existing signup
// checks and insertion, never by a public credit or claim endpoint. A missing,
// malformed, deleted, suspended or ineligible inviter is ordinary signup.
export async function recordInviteCredit(query: SqlQuery, id: string, rawCode: unknown) {
  const code = inviteCode(rawCode);
  if (!code) return;
  const [inviter] = await query<{id:string}>(`select u.id from member_invite_links l
    join users u on u.id=l.user_id
    where l.code=$1 and u.id <> $2 and not u.suspended and ${adultContactSql("u")}
    for update of u`, [code,id]);
  if (!inviter) return;
  await query(`insert into member_invite_credits(invitee_id,inviter_id)
    select u.id,$2 from users u where u.id=$1 and not u.suspended and ${adultContactSql("u")}
    on conflict(invitee_id) do nothing`, [id,inviter.id]);
}
