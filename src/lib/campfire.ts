const WEEK = 7 * 24 * 60 * 60 * 1000;
const STORED_POSTS = 250;

type Seen = Map<string, number>;
type Candidate = { id: string; createdAt: string; author: { handle: string } };

export function readCampfireSeen(raw: string | null, now = Date.now()): Seen {
  const seen: Seen = new Map();
  try {
    const rows: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(rows)) return seen;
    for (const row of rows.slice(-STORED_POSTS)) {
      if (Array.isArray(row) && typeof row[0] === "string" && row[0].length <= 64 &&
        typeof row[1] === "number" && row[1] > now - WEEK && row[1] <= now) seen.set(row[0], row[1]);
    }
  } catch { /* The feed works even if local storage is unavailable. */ }
  return seen;
}

export function writeCampfireSeen(seen: Seen, ids: string[], now = Date.now()): string {
  for (const id of ids) {
    seen.delete(id);
    seen.set(id, now);
  }
  return JSON.stringify([...seen].slice(-STORED_POSTS));
}

export function orderCampfire<T extends Candidate>(newestFirst: T[], seen: ReadonlySet<string>, now = Date.now()): T[] {
  const fresh: T[] = [];
  const rest: T[] = [];
  for (const post of newestFirst) {
    if (!seen.has(post.id) && Date.parse(post.createdAt) > now - WEEK) fresh.push(post);
    else rest.push(post);
  }
  const result: T[] = [];
  // Add a little variety without promoting old content or using engagement.
  while (fresh.length) {
    const lastAuthor = result.at(-1)?.author.handle;
    const next = fresh.slice(0, 4).findIndex((post) => post.author.handle !== lastAuthor);
    result.push(fresh.splice(Math.max(next, 0), 1)[0]);
  }
  return [...result, ...rest];
}
