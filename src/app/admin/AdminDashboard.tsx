"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { EngagementAdmin } from "@/components/EngagementAdmin";
import { ModeratorAccess } from "@/components/ModeratorAccess";
import { FounderCohortAdmin } from "@/components/FounderCohortAdmin";
import { api } from "@/lib/client";

type Stats = {
  totalMembers: number;
  signups24h: number;
  signups7d: number;
  signups30d: number;
  totalPosts: number;
  openReports: number;
};

type DailySignup = { day: string; signups: number };

type Member = {
  handle: string;
  displayName: string;
  avatarColor: string;
  avatarUrl: string | null;
  joinedAt: string;
  postCount: number;
  status: "active" | "suspended";
  self: boolean;
};

type Report = {
  id: string;
  category: string;
  status: string;
  targetType: string;
  reporterHandle: string;
  targetHandle: string | null;
  createdAt: string;
};

type Overview = {
  stats: Stats;
  dailySignups: DailySignup[];
  reports: Report[];
};

type MembersPayload = {
  members: Member[];
  total: number;
  page: number;
  pageSize: number;
};

function formatJoined(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export function AdminDashboard() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [members, setMembers] = useState<MembersPayload | null>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"all" | "active" | "suspended">("all");
  const [page, setPage] = useState(1);
  const [error, setError] = useState("");
  const [busyHandle, setBusyHandle] = useState("");

  async function loadOverview() {
    const data = await api<Overview>("/api/admin/overview");
    setOverview(data);
  }

  async function loadMembers(nextPage = page, nextQuery = query, nextStatus = status) {
    const params = new URLSearchParams({
      q: nextQuery,
      status: nextStatus,
      page: String(nextPage),
    });
    const data = await api<MembersPayload>(`/api/admin/members?${params.toString()}`);
    setMembers(data);
  }

  async function refresh(nextPage = page) {
    setError("");
    try {
      await Promise.all([loadOverview(), loadMembers(nextPage)]);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  useEffect(() => {
    refresh(1);
    // Initial load only. Search and paging call refresh directly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const maxSignups = useMemo(
    () => Math.max(1, ...(overview?.dailySignups.map((item) => item.signups) ?? [1])),
    [overview],
  );
  const pageCount = members ? Math.max(1, Math.ceil(members.total / members.pageSize)) : 1;

  async function setSuspended(handle: string, suspended: boolean) {
    setError("");
    setBusyHandle(handle);
    try {
      await api("/api/admin/suspend", {
        method: "POST",
        body: JSON.stringify({ handle, suspended }),
      });
      await refresh(page);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyHandle("");
    }
  }

  return (
    <>
      <div className="topbar">
        <h1>Admin</h1>
      </div>
      <div className="panel">
        <p className="privacy-note">
          This dashboard shows public profile details and aggregate totals only. Email addresses, device information, and private activity stay hidden.
        </p>
      </div>
      <EngagementAdmin />
      <FounderCohortAdmin />
      {error ? <p className="panel error">{error}</p> : null}
      {!overview ? <div className="empty">Loading overview…</div> : null}
      {overview ? (
        <>
          <div className="stat-grid">
            <div className="stat"><span>Members</span><b>{overview.stats.totalMembers}</b></div>
            <div className="stat"><span>New in 24 hours</span><b>{overview.stats.signups24h}</b></div>
            <div className="stat"><span>New in 7 days</span><b>{overview.stats.signups7d}</b></div>
            <div className="stat"><span>New in 30 days</span><b>{overview.stats.signups30d}</b></div>
            <div className="stat"><span>Posts</span><b>{overview.stats.totalPosts}</b></div>
            <div className="stat"><span>Open reports</span><b>{overview.stats.openReports}</b></div>
          </div>
          <div className="panel">
            <h2>Daily signups</h2>
            <p className="small muted">Last 14 days, labeled by day of month</p>
            <div className="signup-bars" role="img" aria-label="Daily signups for the last 14 days">
              {overview.dailySignups.map((item) => (
                <div key={item.day} className="signup-bar">
                  <span style={{ height: `${Math.max(6, (item.signups / maxSignups) * 100)}%` }} />
                  <small>{item.signups}</small>
                  <em>{item.day.slice(8)}</em>
                </div>
              ))}
            </div>
          </div>
        </>
      ) : null}

      <ModeratorAccess />
      <div className="panel stack">
        <h2>Recent members</h2>
        <form
          className="row"
          onSubmit={(event) => {
            event.preventDefault();
            setPage(1);
            refresh(1);
          }}
        >
          <input
            className="field"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by handle or display name"
          />
          <button className="primary" type="submit">Search</button>
        </form>
        <div className="chips">
          {(["all", "active", "suspended"] as const).map((value) => (
            <button
              key={value}
              type="button"
              className={status === value ? "active" : ""}
              onClick={() => {
                setStatus(value);
                setPage(1);
                loadMembers(1, query, value).catch((err) => setError((err as Error).message));
              }}
            >
              {value === "all" ? "All accounts" : value === "active" ? "Active" : "Suspended"}
            </button>
          ))}
        </div>
        {!members ? <p className="muted">Loading members…</p> : null}
        {members && members.members.length === 0 ? <p className="muted">No members match that search.</p> : null}
        {members && members.members.length > 0 ? (
          <>
          <div className="member-cards">
            {members.members.map((member) => (
              <div key={member.handle} className="member-card">
                <div className="spread">
                  <div className="row">
                    <Avatar name={member.displayName} color={member.avatarColor} src={member.avatarUrl} />
                    <div>
                      <Link href={`/u/${member.handle}`}>@{member.handle}</Link>
                      <div>{member.displayName}</div>
                    </div>
                  </div>
                  <span className="badge">{member.status === "suspended" ? "Suspended" : "Active"}</span>
                </div>
                <p className="small muted">Joined {formatJoined(member.joinedAt)}. {member.postCount} {member.postCount === 1 ? "post" : "posts"}.</p>
                {member.self ? (
                  <span className="small muted">You</span>
                ) : member.status === "suspended" ? (
                  <button
                    className="ghost"
                    disabled={busyHandle === member.handle}
                    onClick={() => setSuspended(member.handle, false)}
                  >
                    Unsuspend
                  </button>
                ) : (
                  <button
                    className="danger"
                    disabled={busyHandle === member.handle}
                    onClick={() => setSuspended(member.handle, true)}
                  >
                    Suspend
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Member</th>
                  <th>Display name</th>
                  <th>Joined</th>
                  <th>Posts</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {members.members.map((member) => (
                  <tr key={member.handle}>
                    <td>
                      <div className="row">
                        <Avatar name={member.displayName} color={member.avatarColor} src={member.avatarUrl} size={32} />
                        <Link href={`/u/${member.handle}`}>@{member.handle}</Link>
                      </div>
                    </td>
                    <td>{member.displayName}</td>
                    <td>{formatJoined(member.joinedAt)}</td>
                    <td>{member.postCount}</td>
                    <td>{member.status === "suspended" ? "Suspended" : "Active"}</td>
                    <td>
                      {member.self ? (
                        <span className="small muted">You</span>
                      ) : member.status === "suspended" ? (
                        <button
                          className="ghost"
                          disabled={busyHandle === member.handle}
                          onClick={() => setSuspended(member.handle, false)}
                        >
                          Unsuspend
                        </button>
                      ) : (
                        <button
                          className="danger"
                          disabled={busyHandle === member.handle}
                          onClick={() => setSuspended(member.handle, true)}
                        >
                          Suspend
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        ) : null}
        {members && members.total > members.pageSize ? (
          <div className="row">
            <button
              className="ghost"
              disabled={page <= 1}
              onClick={() => {
                const next = page - 1;
                setPage(next);
                loadMembers(next).catch((err) => setError((err as Error).message));
              }}
            >
              Previous
            </button>
            <span className="small muted">Page {page} of {pageCount}</span>
            <button
              className="ghost"
              disabled={page >= pageCount}
              onClick={() => {
                const next = page + 1;
                setPage(next);
                loadMembers(next).catch((err) => setError((err as Error).message));
              }}
            >
              Next
            </button>
          </div>
        ) : null}
      </div>

      <div className="panel stack">
        <h2>Moderation queue</h2>
        {overview && overview.reports.length === 0 ? <p className="muted">No open reports.</p> : null}
        {overview?.reports.map((report) => (
          <div key={report.id} className="report-row">
            <div className="spread">
              <b>{report.category}</b>
              <span className="badge">{report.status}</span>
            </div>
            <p className="small muted">
              {report.targetType === "profile" ? "Profile report" : "Post report"}
              {report.targetHandle ? (
                <>
                  {" "}for <Link href={`/u/${report.targetHandle}`}>@{report.targetHandle}</Link>
                </>
              ) : null}
              {" "}from @{report.reporterHandle}
            </p>
            <p className="small muted">{formatJoined(report.createdAt)}</p>
            {report.targetHandle ? (
              <button
                className="danger"
                disabled={busyHandle === report.targetHandle}
                onClick={() => setSuspended(report.targetHandle as string, true)}
              >
                Suspend @{report.targetHandle}
              </button>
            ) : null}
          </div>
        ))}
      </div>
    </>
  );
}
