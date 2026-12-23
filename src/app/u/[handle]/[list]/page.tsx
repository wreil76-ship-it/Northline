import Link from "next/link";
import { FounderBadge } from "@/components/FounderBadge";
import { notFound, unauthorized } from "next/navigation";
import { Avatar } from "@/components/Avatar";
import { getSessionFromCookies } from "@/lib/auth";
import { avatarUrl } from "@/lib/avatar-url";
import { followList, MAX_FOLLOW_PAGES } from "@/lib/follow-lists";
import { normalizeHandle } from "@/lib/text";

export const dynamic = "force-dynamic";

export default async function FollowListPage({ params, searchParams }: {
  params: Promise<{ handle: string; list: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const { handle, list } = await params;
  if (list !== "followers" && list !== "following") notFound();
  const session = await getSessionFromCookies();
  if (!session) unauthorized();
  const { page: requestedPage } = await searchParams;
  const page = requestedPage === undefined ? 1 : Number(requestedPage);
  if (Array.isArray(requestedPage) || !Number.isInteger(page) || page < 1 || page > MAX_FOLLOW_PAGES) notFound();
  const result = await followList(session.user, normalizeHandle(handle), list, page);
  if (!result) notFound();
  const root = `/u/${encodeURIComponent(result.owner.handle)}`;

  return (
    <>
      <div className="topbar">
        <div className="profile-topbar">
          <Link href={root} className="ghost profile-back" aria-label="Back to profile">←</Link>
          <div>
            <h1>{result.owner.display_name} <FounderBadge earned={result.owner.founder_badge} /></h1>
            <div className="small muted">@{result.owner.handle}</div>
          </div>
        </div>
      </div>
      <nav className="follow-list-tabs" aria-label="Crew and Crowd">
        <Link href={`${root}/following`} aria-current={list === "following" ? "page" : undefined}>Crew</Link>
        <Link href={`${root}/followers`} aria-current={list === "followers" ? "page" : undefined}>Crowd</Link>
      </nav>
      <p className="panel small muted">{list === "following"
        ? `Crew: People @${result.owner.handle} follows.`
        : `Crowd: People who follow @${result.owner.handle}.`}</p>
      <section aria-label={list === "following" ? "Crew" : "Crowd"}>
        {result.members.length === 0 ? <div className="empty">
          {page > 1 ? "No more people to show." : list === "following" ? "No visible accounts followed yet." : "No visible followers yet."}
        </div> : <ul className="follow-list-members">
          {result.members.map((member) => (
            <li key={member.handle}>
              <Link href={`/u/${encodeURIComponent(member.handle)}`} className="follow-list-person">
                <Avatar name={member.display_name} color={member.avatar_color} src={avatarUrl(member.handle, member.avatar_id)} />
                <span><strong>{member.display_name}</strong> <FounderBadge earned={member.founder_badge} /><span className="small muted">@{member.handle}</span></span>
              </Link>
            </li>
          ))}
        </ul>}
      </section>
      {page > 1 || result.hasNext ? <nav className="row follow-list-pages" aria-label="List pages">
        {page > 1 ? <Link className="ghost" href={`${root}/${list}?page=${page - 1}`}>Previous</Link> : null}
        <span className="small muted">Page {page}</span>
        {result.hasNext ? <Link className="ghost" href={`${root}/${list}?page=${page + 1}`}>Next</Link> : null}
      </nav> : null}
    </>
  );
}
