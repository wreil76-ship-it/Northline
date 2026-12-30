"use client";

import Link from "next/link";
import { FounderBadge } from "@/components/FounderBadge";
import { canReviewContext, mobileModeratorLink } from "@/lib/staff-navigation";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { DM_READ_EVENT } from "@/lib/dm-notifications";
import { NOTIFICATIONS_READ_EVENT, NOTIFICATIONS_CHANGED_EVENT } from "@/lib/notification-types";
import type { DmPolicy } from "@/lib/dm-types";
import { api, ensureCsrf } from "@/lib/client";
import { Avatar } from "./Avatar";
import { Logo } from "./Logo";
import { PwaSupport } from "./PwaSupport";
import { RecoveryCodesPanel } from "./RecoveryCodes";
import { AgeSafetyPanel } from "./AgeSafetyPanel";
import { EngagementTracker } from "./EngagementTracker";
import type { AgePolicy } from "@/lib/age-policy";

export type Me = {
  id: string;
  handle: string;
  displayName: string;
  founderBadge?: boolean;
  email: string;
  bio: string;
  province: string | null;
  role: "user" | "moderator";
  avatarColor: string;
  avatarId?: string | null;
  avatarUrl?: string | null;
  visibility: "public" | "approved";
  hideFollowLists: boolean;
  searchIndexable: boolean;
  mentionPolicy: string;
  replyPolicy: string;
  dmPolicy: DmPolicy;
  warningNote: string | null;
  isAdmin?: boolean;
  podcastPilot?: boolean;
  agePolicy?: AgePolicy;
};

const MeContext = createContext<{ me: Me | null; refresh: () => Promise<void> }>({
  me: null,
  refresh: async () => undefined,
});

export function useMe() {
  return useContext(MeContext);
}

export function AppFrame({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "";
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const [ready, setReady] = useState(false);
  const [startupProblem, setStartupProblem] = useState(false);
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [query, setQuery] = useState("");
  const [trendingState, setTrendingState] = useState<{ accountId: string; tags: Array<{ tag: string; uses: number }> } | null>(null);
  const restrictedAge = Boolean(me?.agePolicy && me.agePolicy.access !== "normal");
  const accountId = restrictedAge ? undefined : me?.id;
  const tags = trendingState?.accountId === accountId ? trendingState?.tags ?? [] : [];
  const [dmUnread, setDmUnread] = useState<{ accountId: string; count: number } | null>(null);
  const unreadCount = dmUnread && dmUnread.accountId === accountId ? dmUnread.count : 0;
  const [notificationUnread, setNotificationUnread] = useState<{ accountId: string; count: number } | null>(null);
  const alertCount = notificationUnread && notificationUnread.accountId === accountId ? notificationUnread.count : 0;
  const publicPage = pathname === "/charter" || pathname === "/support";
  const passwordResetPage = pathname === "/reset-password";
  const adminPage = pathname === "/admin";
  const shellRef = useRef<HTMLDivElement>(null);
  const mobileNavRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const shell = shellRef.current, nav = mobileNavRef.current;
    if (!shell || !nav) return;
    // The fixed footer has no intrinsic space in document flow. Reserve its
    // actual height including unread badges, wrapping and device safe areas.
    // In app browsers may shrink the visible viewport when their chrome appears.
    const viewport = window.visualViewport;
    function reserve() {
      if (!shell || !nav) return;
      const rect = nav.getBoundingClientRect();
      const clipped = viewport ? Math.max(0, rect.bottom - viewport.offsetTop - viewport.height) : 0;
      const height = rect.height > 0 ? Math.ceil(rect.height + Math.min(clipped, window.innerHeight) + 24) : 0;
      shell.style.setProperty("--giver-mobile-nav-reserve", height + "px");
    }
    reserve();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(reserve);
    observer?.observe(nav);
    window.addEventListener("resize", reserve);
    viewport?.addEventListener("resize", reserve);
    viewport?.addEventListener("scroll", reserve);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", reserve);
      viewport?.removeEventListener("resize", reserve);
      viewport?.removeEventListener("scroll", reserve);
      shell.style.removeProperty("--giver-mobile-nav-reserve");
    };
  }, [accountId, pathname, ready, passwordResetPage, alertCount, unreadCount]);

  async function refresh() {
    const data = await api<{ user: Me | null }>("/api/me");
    setMe(data.user);
  }

  useEffect(() => {
    // Some embedded/private browsers deny optional storage. The site must still
    // open; authentication remains entirely server-side.
    let saved: string | null = null;
    try { saved = localStorage.getItem("nl-theme"); } catch { /* default theme */ }
    const next = saved === "light" ? "light" : "dark";
    setTheme(next);
    document.documentElement.dataset.theme = next;
    if (passwordResetPage) { setReady(true); return; }
    // /api/me both supplies the existing account and establishes the CSRF
    // cookie. One request suffices. Bound startup independently of fetch so
    // an embedded browser or unstable connection cannot trap the landing page.
    const controller = new AbortController();
    let active = true;
    const timer = window.setTimeout(() => {
      if (!active) return;
      controller.abort();
      setMe(null);
      setStartupProblem(true);
      setReady(true);
    }, 12000);
    void api<{ user: Me | null }>("/api/me", { cache: "no-store", signal: controller.signal })
      .then(({ user }) => {
        if (active && !controller.signal.aborted) setMe(user);
      })
      .catch(() => {
        if (active && !controller.signal.aborted) {
          setMe(null);
          setStartupProblem(true);
        }
      })
      .finally(() => {
        window.clearTimeout(timer);
        if (active && !controller.signal.aborted) setReady(true);
      });
    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, []);

  useEffect(() => {
    if (!me?.id || passwordResetPage) return;
    const memberId = me.id;
    let pending: AbortController | undefined;
    function recheck() {
      if (document.hidden || pending) return;
      const controller = new AbortController(); pending = controller;
      void api<{user: Me | null}>("/api/me", {cache:"no-store", signal:controller.signal})
        .then(({user}) => {if (!controller.signal.aborted) setMe(current => current?.id === memberId ? user : current);})
        .catch(() => {if (!controller.signal.aborted) setMe(current => current?.id === memberId ? null : current);})
        .finally(() => {if (pending === controller) pending=undefined;});
    }
    const timer=window.setInterval(recheck,30000);
    window.addEventListener("focus",recheck); document.addEventListener("visibilitychange",recheck);
    return () => {pending?.abort();clearInterval(timer);window.removeEventListener("focus",recheck);document.removeEventListener("visibilitychange",recheck);};
  }, [me?.id,passwordResetPage]);

  useEffect(() => {
    if (!accountId) { setTrendingState(null); return; }
    const controller = new AbortController();
    api<{ tags: Array<{ tag: string; uses: number }> }>("/api/trending", { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setTrendingState({ accountId, tags: data.tags }); })
      .catch(() => undefined);
    return () => controller.abort();
  }, [accountId, pathname]);

  useEffect(() => {
    if (!accountId) return;
    const id = accountId;
    let current: AbortController | undefined;
    function poll() {
      if (document.hidden || current) return;
      const request = new AbortController();
      current = request;
      const options = { cache: "no-store" as const, signal: request.signal };
      void Promise.allSettled([
        api<{ unreadConversations: number }>("/api/dm-unread", options)
          .then(({ unreadConversations }) => {
            if (!request.signal.aborted) setDmUnread({ accountId: id, count: unreadConversations });
          }),
        api<{ unread: number }>("/api/notifications?unread=1&followers=1&radar=1", options)
          .then(({ unread }) => {
            if (!request.signal.aborted) setNotificationUnread({ accountId: id, count: unread });
          }),
      ]).finally(() => { if (current === request) current = undefined; });
    }
    function onRead() {
      current?.abort();
      current = undefined;
      poll();
    }
    poll();
    const timer = window.setInterval(poll, 12000);
    document.addEventListener("visibilitychange", poll);
    window.addEventListener(DM_READ_EVENT, onRead);
    window.addEventListener(NOTIFICATIONS_READ_EVENT, onRead);
    return () => {
      current?.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
      window.removeEventListener(DM_READ_EVENT, onRead);
      window.removeEventListener(NOTIFICATIONS_READ_EVENT, onRead);
    };
  }, [accountId]);

  const lastUnread = useRef<{ accountId: string; count: number } | null>(null);
  useEffect(() => {
    if (!accountId) { lastUnread.current = null; return; }
    if (!notificationUnread || notificationUnread.accountId !== accountId) return;
    const prior = lastUnread.current;
    lastUnread.current = notificationUnread;
    if (prior?.accountId === accountId && prior.count !== notificationUnread.count) {
      window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
    }
  }, [accountId, notificationUnread]);

  const value = useMemo(() => ({ me, refresh }), [me]);

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    try { localStorage.setItem("nl-theme", next); } catch { /* use the theme for this page */ }
    document.documentElement.dataset.theme = next;
  }

  async function logout() {
    await api("/api/auth/logout", { method: "POST" });
    setMe(null);
    setDmUnread(null);
    setNotificationUnread(null);
    router.push("/");
  }

  if (passwordResetPage) {
    return <main className="charter" id="main">{children}</main>;
  }

  if (!ready && !publicPage) {
    return (
      <>
        <PwaSupport />
        {pathname === "/" ? <div className="landing"><LandingHero /><OpeningHelp /></div>
          : <OpeningHelp />}
      </>
    );
  }

  if (!me && !publicPage && !adminPage) {
    return (
      <MeContext.Provider value={value}>
        <PwaSupport />
        <Landing onAuthed={refresh} theme={theme} onToggleTheme={toggleTheme} startupProblem={startupProblem} />
      </MeContext.Provider>
    );
  }

  if (!me && adminPage) {
    return (
      <MeContext.Provider value={value}>
        <PwaSupport />
        <div className="charter">{children}</div>
      </MeContext.Provider>
    );
  }

  if (!me && publicPage) {
    return (
      <MeContext.Provider value={value}>
        <div className="charter">
          <div className="spread">
            <Link href="/" className="brand">
              <Logo />
              <strong>Giv'er</strong>
            </Link>
            <button className="ghost" onClick={toggleTheme}>
              {theme === "dark" ? "Light mode" : "Dark mode"}
            </button>
          </div>
          {children}
        </div>
        <PwaSupport />
      </MeContext.Provider>
    );
  }

  if (me && restrictedAge && publicPage) {
    return <main className="charter" id="main"><Link href="/">Back to Giv’er</Link>{children}</main>;
  }
  if (me && restrictedAge && !publicPage && me.agePolicy) {
    return <AgeSafetyPanel key={me.id} policy={me.agePolicy} refresh={refresh} logout={logout}/>;
  }
  const links = [
    ["/", "Home"],
    ["/search", "Search"],
    ["/cabins", "Cabins"],
    ["/jukebox", "The Jukebox"],
    ["/messages", "Messages"],
    ["/notifications", "Notifications"],
    ["/bookmarks", "Bookmarks"],
    ["/safety", "Safety Center"],
    ["/settings", "Privacy"],
    ["/charter", "Charter"],

  ];
  if (me?.podcastPilot) links.splice(4,0,["/podcasts","Podcast Hub"]);
  if (canReviewContext(me)) links.push(["/moderation", "Moderation"]);
  if (canReviewContext(me)) links.push(["/context-review", "Context reviews"]);
  if (me?.isAdmin) links.push(["/admin", "Admin"]);
  const modLink = mobileModeratorLink(me);
  const dmLabel = unreadCount ? `Messages, ${unreadCount} unread ${unreadCount === 1 ? "conversation" : "conversations"}` : undefined;
  const dmBadge = unreadCount ? <span className="dm-badge" aria-hidden="true">{unreadCount > 99 ? "99+" : unreadCount}</span> : null;

  const alertLabel = alertCount ? `Notifications, ${alertCount > 99 ? "99+" : alertCount} unread` : "Notifications";
  const alertBadge = alertCount ? <span className="dm-badge" aria-hidden="true">{alertCount > 99 ? "99+" : alertCount}</span> : null;

  return (
    <MeContext.Provider value={value}>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <PwaSupport />
      <div className={pathname === "/" ? "mobile-top home-mobile-top" : "mobile-top"}>
        {pathname !== "/" ? (
          <Link href="/" className="brand">
            <Logo size={32} />
            <strong>Giv'er</strong>
          </Link>
        ) : null}
        <div className="row">
          {me ? (
            <Link href={`/u/${me.handle}`} className="mobile-account" aria-label={`${me.displayName} profile`}>
              <Avatar name={me.displayName} color={me.avatarColor} src={me.avatarUrl} size={32} />
            </Link>
          ) : null}
          <button className="ghost" onClick={toggleTheme}>
            {theme === "dark" ? "Light" : "Dark"}
          </button>
          <button className="ghost" onClick={logout}>Sign out</button>
        </div>
      </div>
      <div className="shell" ref={shellRef}>
        <aside className="rail">
          {pathname !== "/" ? (
            <Link href="/" className="brand">
              <Logo />
              <div>
                <strong>Giv'er</strong>
                <span>A quieter town square</span>
              </div>
            </Link>
          ) : null}
          <nav className="nav">
            {links.map(([href, label]) => (
              <Link key={href} href={href} aria-label={href === "/messages" ? dmLabel : href === "/notifications" ? alertLabel : undefined} className={pathname === href || (href === "/messages" && pathname.startsWith("/messages/")) ? "active" : ""}>
                <span>{label}{href === "/messages" ? dmBadge : href === "/notifications" ? alertBadge : null}</span>
              </Link>
            ))}
            <button className="linkish" onClick={toggleTheme}>
              <span>{theme === "dark" ? "Light mode" : "Dark mode"}</span>
            </button>
            <button className="linkish" onClick={logout}>
              <span>Sign out</span>
            </button>
          </nav>
          {me ? (
            <Link href={`/u/${me.handle}`} className="mechip" aria-label={`${me.displayName} profile`}>
              <Avatar name={me.displayName} color={me.avatarColor} src={me.avatarUrl} />
              <div>
                <b>{me.displayName}</b> <FounderBadge earned={me.founderBadge} />
                <small>@{me.handle}</small>
              </div>
            </Link>
          ) : null}
        </aside>
        <main className="main" id="main">
          {me?.warningNote ? <div className="panel error">Moderator warning: {me.warningNote}</div> : null}
          {ready && accountId ? <EngagementTracker key={accountId} pathname={pathname} memberId={accountId} /> : null}
          {children}
        </main>
        <aside className="side">
          <div className="card">
            <h2>Search</h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                router.push(`/search?q=${encodeURIComponent(query)}`);
              }}
            >
              <input
                className="field"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Posts and accounts"
              />
            </form>
          </div>
          <div className="card">
            <h2>Trending in Canada 🇨🇦</h2>
            {tags.length === 0 ? <p className="muted small">The Campfire is still warming up.</p> : null}
            {tags.map((tag) => (
              <Link key={tag.tag} href={`/search?topic=${encodeURIComponent(tag.tag)}`} className="trend">
                <b>#{tag.tag}</b>
              </Link>
            ))}
            <Link href="/search" className="small">Explore Canadian accounts</Link>
          </div>
          <div className="card">
            <h2>Location</h2>
            <p className="small muted">Optional. Filter the home feed by a city, region, or country.</p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const value = new FormData(e.currentTarget).get("location");
                const location = typeof value === "string" ? value.trim() : "";
                router.push(location ? `/?location=${encodeURIComponent(location)}` : "/");
              }}
            >
              <input className="field" name="location" placeholder="Anywhere" />
            </form>
          </div>
        </aside>
      </div>
      <nav className="mobile-nav" ref={mobileNavRef}>
        <Link href="/" className={pathname === "/" ? "active" : ""}>Home</Link>
        <Link href="/search" className={pathname === "/search" ? "active" : ""}>Search</Link>
        <Link href="/messages" aria-label={dmLabel} className={pathname.startsWith("/messages") ? "active" : ""}><span>Messages{dmBadge}</span></Link>
        <Link href="/notifications" aria-label={alertLabel} className={pathname === "/notifications" ? "active" : ""}><span>Alerts{alertBadge}</span></Link>
        <Link href="/bookmarks" className={pathname === "/bookmarks" ? "active" : ""}>Saved</Link>
        <Link href="/safety" className={pathname === "/safety" ? "active" : ""}>Safety</Link>
        <Link href="/settings" className={pathname === "/settings" ? "active" : ""}>Privacy</Link>
        {me?.podcastPilot ? <Link href="/podcasts" className={pathname.startsWith("/podcasts") ? "active" : ""}>Podcasts</Link> : null}
        {modLink ? <Link href={modLink} aria-label="Moderator tools"
          aria-current={pathname === "/moderation" || pathname === "/context-review" ? "page" : undefined}
          className={pathname === "/moderation" || pathname === "/context-review" ? "active" : ""}>Mod tools</Link> : null}
        {me?.isAdmin ? <Link href="/admin" className={pathname === "/admin" ? "active" : ""}>Admin</Link> : null}
      </nav>
    </MeContext.Provider>
  );
}

function OpeningHelp() {
  return <div className="empty" role="status"><p>Opening Giv’er…</p><p className="small muted">If this page stays here, open joingiver.ca directly in Safari, Chrome, or your usual browser.</p><a href="/">Reload Giv’er</a></div>;
}

function Landing({
  onAuthed,
  theme,
  onToggleTheme,
  startupProblem,
}: {
  onAuthed: () => Promise<void>;
  theme: string;
  onToggleTheme: () => void;
  startupProblem: boolean;
}) {
  const [mode, setMode] = useState<"in" | "up" | "reset" | "codes">("in");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [agePolicy, setAgePolicy] = useState<boolean | null>(null);
  const authRef = useRef<HTMLElement>(null);
  const [form, setForm] = useState({
    login: "",
    password: "",
    handle: "",
    displayName: "",
    email: "",
    location: "",
    recoveryCode: "",
    newPassword: "",
    eligibility: "",
  });

  useEffect(() => { api<{enabled:boolean;signupPaused?:boolean}>("/api/age/policy").then(x=>setAgePolicy(x.signupPaused ? null : x.enabled)).catch(()=>setAgePolicy(null)); }, []);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("recover") === "code") setMode("reset");
  }, []);

  useEffect(() => {
    if (mode === "in") return;
    setPasswordVisible(false);
    authRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [mode]);

  async function submit(path: string, body: unknown) {
    setError("");
    setNotice("");
    try {
      await ensureCsrf();
      await api(path, { method: "POST", body: JSON.stringify(body) });
      await onAuthed();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function signup() {
    setError("");
    setNotice("");
    try {
      await ensureCsrf();
      const data = await api<{ recoveryCodes: string[] }>("/api/auth/signup", {
        method: "POST",
        body: JSON.stringify(agePolicy ? form : {...form, eligibility: undefined}),
      });
      setForm(current=>({...current,eligibility:"",password:""}));
      setRecoveryCodes(data.recoveryCodes ?? []);
      setMode("codes");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function resetPassword(fields: FormData) {
    setError("");
    setNotice("");
    try {
      await ensureCsrf();
      const data = await api<{ message?: string }>("/api/auth/reset", {
        method: "POST",
        body: JSON.stringify({
          login: fields.get("username"),
          recoveryCode: fields.get("recovery-code"),
          password: fields.get("new-password"),
        }),
      });
      setForm({ ...form, password: "", recoveryCode: "", newPassword: "" });
      setMode("in");
      setNotice(data.message || "Your password is updated. Sign in with the new password.");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="landing">
      <LandingHero />
      <section className="auth" ref={authRef}>
        <div className="spread">
          <h2>
            {mode === "in"
              ? "Sign in"
              : mode === "up"
                ? "Create an account"
                : mode === "reset"
                  ? "Reset your password"
                  : "Save your recovery codes"}
          </h2>
          <button className="ghost" onClick={onToggleTheme}>{theme === "dark" ? "Light" : "Dark"}</button>
        </div>
        {startupProblem && <p className="small muted" role="status">Could not check your session. Try signing in, or reload Giv’er in your usual browser.</p>}
        {mode === "in" ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const credentials = new FormData(e.currentTarget);
              setPasswordVisible(false);
              // Read the fields at submission to respect browser/password-manager autofill.
              submit("/api/auth/login", { login: credentials.get("username"), password: credentials.get("password") });
            }}
            onReset={() => setPasswordVisible(false)}
          >
            <input className="field" type="text" name="username" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-label="Email or @username" placeholder="Email or @username" value={form.login} onChange={(e) => setForm({ ...form, login: e.target.value })} />
            <div className="sign-in-password">
              {/* Keep the same native input and let password managers fill it directly. */}
              <input id="sign-in-password" className="field" name="password" type={passwordVisible ? "text" : "password"} autoComplete="current-password" autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-label="Password" placeholder="Password" />
              <button className="sign-in-password-toggle" type="button" aria-label={passwordVisible ? "Hide password" : "Show password"} aria-controls="sign-in-password" onClick={() => setPasswordVisible((visible) => !visible)}>
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                  <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>
                  {passwordVisible ? <path d="M3 3l18 18"/> : null}
                </svg>
              </button>
            </div>
            <button className="primary" type="submit">Sign in</button>
          </form>
        ) : null}
        {mode === "up" ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              signup();
            }}
          >
            {agePolicy === null ? <p className="small muted">Account eligibility is loading. If it stays unavailable, reload before creating an account.</p> : null}
            {agePolicy ? <fieldset><legend>Age eligibility</legend><label><input type="radio" name="eligibility" value="adult" checked={form.eligibility==="adult"} onChange={()=>setForm({...form,eligibility:"adult"})}/> I am 18 or older</label><label><input type="radio" name="eligibility" value="ineligible" checked={form.eligibility==="ineligible"} onChange={()=>setForm({...form,eligibility:"ineligible",displayName:"",handle:"",email:"",password:"",location:""})}/> I am under 18</label><p className="small muted">Giv’er is currently for adults only. We save your eligibility declaration, not your birth date.</p></fieldset> : null}
            {(!agePolicy || form.eligibility==="adult") ? <><input className="field" placeholder="Display name" value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} />
            <input className="field" placeholder="Handle" value={form.handle} onChange={(e) => setForm({ ...form, handle: e.target.value })} />
            <input className="field" placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            <input className="field" type="password" placeholder="Password, 10+ characters with a letter and number" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
            <input className="field" placeholder="Location, optional" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} />
            </> : null}{agePolicy && form.eligibility==="ineligible" ? <p role="status">You cannot create an account at this time.</p> : null}
            <button className="primary" type="submit" disabled={agePolicy === null || (agePolicy && form.eligibility!=="adult")}>Sign up</button>
          </form>
        ) : null}
        {mode === "reset" ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              resetPassword(new FormData(e.currentTarget));
            }}
          >
            <p className="small muted">
              Enter your email or username (with or without @), one unused recovery code, and a new password. Use at least 10 characters, with a letter and a number.
            </p>
            <input className="field" type="text" name="username" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-label="Email or @username" placeholder="Email or @username" value={form.login} onChange={(e) => setForm({ ...form, login: e.target.value })} />
            <input className="field" name="recovery-code" autoComplete="off" autoCapitalize="characters" autoCorrect="off" placeholder="Recovery code" value={form.recoveryCode} onChange={(e) => setForm({ ...form, recoveryCode: e.target.value })} />
            <input className="field" name="new-password" autoComplete="new-password" type="password" placeholder="New password" value={form.newPassword} onChange={(e) => setForm({ ...form, newPassword: e.target.value })} />
            <button className="primary" type="submit">Update password</button>
            <a className="ghost" href="/reset-password">Send a reset link by email instead</a>
          </form>
        ) : null}
        {mode === "codes" ? (
          <RecoveryCodesPanel
            codes={recoveryCodes}
            onContinue={() => {
              onAuthed();
            }}
          />
        ) : null}
        {notice ? <p className="ok">{notice}</p> : null}
        {error ? <p className="error">{error}</p> : null}
        {mode === "in" ? (
          <a className="ghost" href="/reset-password">Forgot password?</a>
        ) : null}
        {mode !== "codes" ? (
          <button
            className="ghost"
            type="button"
            onClick={() => {
              setError("");
              setNotice("");
              setMode(mode === "up" ? "in" : mode === "reset" ? "in" : "up");
            }}
          >
            {mode === "in" ? "Need an account? Sign up" : "Already have an account? Sign in"}
          </button>
        ) : null}
      </section>
    </div>
  );
}

function LandingHero() {
  return (
    <section className="hero">
      <div className="brand">
        <div>
          <strong>Giv'er</strong>
          <span>Privacy-first, built in Canada</span>
        </div>
      </div>
      <h1>Giv’er, a Canadian social network</h1>
      <p>
        Chronological posts, optional location, and safety tools that actually do something.
        No ads, no tracking pixels, and no engagement machine deciding what you should be angry about.
        Join conversations with people near and far.
      </p>
      <div className="pillars">
        <div><b>Privacy by default.</b> Session control, full JSON export, and account deletion that cascades.</div>
        <div><b>Safety with receipts.</b> Block, mute, report, and see the real moderation outcome.</div>
        <div><b>Built in Canada.</b> Warm, plain-spoken, and strict about privacy, with no outrage feed.</div>
      </div>
      <p style={{ marginTop: 24 }}>
        <Link href="/charter">Read the Privacy & Safety Charter</Link>{" · "}<Link href="/support">Support</Link>
      </p>
    </section>
  );
}
