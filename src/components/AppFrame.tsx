"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { api, ensureCsrf } from "@/lib/client";
import { PROVINCES } from "@/lib/provinces";
import { Logo } from "./Logo";

export type Me = {
  id: string;
  handle: string;
  displayName: string;
  email: string;
  bio: string;
  province: string | null;
  role: "user" | "moderator";
  avatarColor: string;
  visibility: "public" | "approved";
  hideFollowLists: boolean;
  searchIndexable: boolean;
  mentionPolicy: string;
  replyPolicy: string;
  warningNote: string | null;
};

const MeContext = createContext<{ me: Me | null; refresh: () => Promise<void> }>({
  me: null,
  refresh: async () => undefined,
});

export function useMe() {
  return useContext(MeContext);
}

export function AppFrame({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const [ready, setReady] = useState(false);
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [query, setQuery] = useState("");
  const [tags, setTags] = useState<Array<{ tag: string; uses: number }>>([]);
  const publicPage = pathname === "/charter";

  async function refresh() {
    const data = await api<{ user: Me | null }>("/api/me");
    setMe(data.user);
  }

  useEffect(() => {
    const saved = localStorage.getItem("nl-theme");
    const next = saved === "light" ? "light" : "dark";
    setTheme(next);
    document.documentElement.dataset.theme = next;
    ensureCsrf()
      .then(refresh)
      .catch(() => setMe(null))
      .finally(() => setReady(true));
  }, []);

  useEffect(() => {
    if (!me) return;
    api<{ tags: Array<{ tag: string; uses: number }> }>("/api/trending")
      .then((data) => setTags(data.tags))
      .catch(() => undefined);
  }, [me, pathname]);

  const value = useMemo(() => ({ me, refresh }), [me]);

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    localStorage.setItem("nl-theme", next);
    document.documentElement.dataset.theme = next;
  }

  async function logout() {
    await api("/api/auth/logout", { method: "POST" });
    setMe(null);
    router.push("/");
  }

  if (!ready) return <div className="empty">Opening Northline…</div>;

  if (!me && !publicPage) {
    return (
      <MeContext.Provider value={value}>
        <Landing onAuthed={refresh} theme={theme} onToggleTheme={toggleTheme} />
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
              <strong>Northline</strong>
            </Link>
            <button className="ghost" onClick={toggleTheme}>
              {theme === "dark" ? "Light mode" : "Dark mode"}
            </button>
          </div>
          {children}
        </div>
      </MeContext.Provider>
    );
  }

  const links = [
    ["/", "Home"],
    ["/search", "Search"],
    ["/bookmarks", "Bookmarks"],
    ["/safety", "Safety Center"],
    ["/settings", "Privacy"],
    ["/charter", "Charter"],
  ];
  if (me?.role === "moderator") links.push(["/moderation", "Moderation"]);

  return (
    <MeContext.Provider value={value}>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <div className="shell">
        <aside className="rail">
          <Link href="/" className="brand">
            <Logo />
            <div>
              <strong>Northline</strong>
              <span>Canada’s town square</span>
            </div>
          </Link>
          <nav className="nav">
            {links.map(([href, label]) => (
              <Link key={href} href={href} className={pathname === href ? "active" : ""}>
                <span>{label}</span>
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
            <div className="mechip">
              <b>{me.displayName}</b>
              <small>@{me.handle}</small>
            </div>
          ) : null}
        </aside>
        <main className="main" id="main">
          {me?.warningNote ? <div className="panel error">Moderator warning: {me.warningNote}</div> : null}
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
            <h2>Trending topics</h2>
            {tags.length === 0 ? <p className="muted small">No topics yet.</p> : null}
            {tags.map((tag) => (
              <Link key={tag.tag} href={`/search?q=${encodeURIComponent("#" + tag.tag)}`} className="trend">
                <b>#{tag.tag}</b>
                <span>{tag.uses}</span>
              </Link>
            ))}
          </div>
          <div className="card">
            <h2>Across Canada</h2>
            <div className="chips">
              {PROVINCES.map((province) => (
                <Link key={province.code} href={`/?province=${province.code}`}>
                  <button type="button">{province.code === "ALL" ? "All" : province.code}</button>
                </Link>
              ))}
            </div>
          </div>
        </aside>
      </div>
      <nav className="mobile-nav">
        <Link href="/" className={pathname === "/" ? "active" : ""}>Home</Link>
        <Link href="/search" className={pathname === "/search" ? "active" : ""}>Search</Link>
        <Link href="/safety" className={pathname === "/safety" ? "active" : ""}>Safety</Link>
        <Link href="/settings" className={pathname === "/settings" ? "active" : ""}>Privacy</Link>
      </nav>
    </MeContext.Provider>
  );
}

function Landing({
  onAuthed,
  theme,
  onToggleTheme,
}: {
  onAuthed: () => Promise<void>;
  theme: string;
  onToggleTheme: () => void;
}) {
  const [mode, setMode] = useState<"in" | "up">("in");
  const [error, setError] = useState("");
  const [form, setForm] = useState({
    login: "",
    password: "",
    handle: "",
    displayName: "",
    email: "",
    province: "ON",
  });

  async function submit(path: string, body: unknown) {
    setError("");
    try {
      await ensureCsrf();
      await api(path, { method: "POST", body: JSON.stringify(body) });
      await onAuthed();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="landing">
      <section className="hero">
        <div className="brand">
          <Logo size={36} />
          <div>
            <strong>Northline</strong>
            <span>Canada’s privacy-first town square</span>
          </div>
        </div>
        <h1>A quieter square for a loud country.</h1>
        <p>
          Chronological posts, provincial filters, and safety tools that actually do something.
          No ads, no tracking pixels, and no engagement machine deciding what you should be angry about.
        </p>
        <div className="pillars">
          <div><b>Privacy by default.</b> Session control, data export, and account deletion that cascades.</div>
          <div><b>Safety with receipts.</b> Block, mute, report, and see the real moderation outcome.</div>
          <div><b>Built for Canada.</b> Provinces, territories, and local conversation without the outrage feed.</div>
        </div>
        <p style={{ marginTop: 24 }}>
          <Link href="/charter">Read the Canadian Privacy & Safety Charter</Link>
        </p>
      </section>
      <section className="auth">
        <div className="spread">
          <h2>{mode === "in" ? "Sign in" : "Create an account"}</h2>
          <button className="ghost" onClick={onToggleTheme}>{theme === "dark" ? "Light" : "Dark"}</button>
        </div>
        <div className="stack">
          <button className="primary" onClick={() => submit("/api/auth/demo", { role: "user" })}>
            Sign in as Demo User
          </button>
          <button className="ghost" onClick={() => submit("/api/auth/demo", { role: "moderator" })}>
            Sign in as Demo Moderator
          </button>
          <p className="small muted">Demo accounts use the shared password Northline-Demo-2026 if you prefer the form.</p>
        </div>
        {mode === "in" ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submit("/api/auth/login", { login: form.login, password: form.password });
            }}
          >
            <input className="field" placeholder="Handle or email" value={form.login} onChange={(e) => setForm({ ...form, login: e.target.value })} />
            <input className="field" type="password" placeholder="Password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
            <button className="primary" type="submit">Sign in</button>
          </form>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submit("/api/auth/signup", form);
            }}
          >
            <input className="field" placeholder="Display name" value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} />
            <input className="field" placeholder="Handle" value={form.handle} onChange={(e) => setForm({ ...form, handle: e.target.value })} />
            <input className="field" placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            <input className="field" type="password" placeholder="Password, 10+ characters with a letter and number" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
            <select className="field" value={form.province} onChange={(e) => setForm({ ...form, province: e.target.value })}>
              {PROVINCES.filter((p) => p.code !== "ALL").map((p) => (
                <option key={p.code} value={p.code}>{p.name}</option>
              ))}
            </select>
            <button className="primary" type="submit">Sign up</button>
          </form>
        )}
        {error ? <p className="error">{error}</p> : null}
        <button className="ghost" onClick={() => setMode(mode === "in" ? "up" : "in")}>
          {mode === "in" ? "Need an account? Sign up" : "Already have an account? Sign in"}
        </button>
      </section>
    </div>
  );
}
