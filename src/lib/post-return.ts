// History-entry scoped, short-lived viewport metadata only. No post text,
// credentials, storage preferences or cached API data are retained.
export const POST_RETURN_KEY = "giverQuoteReturn"; // preserve existing quote return key
export const POST_RETURN_TTL = 30 * 60 * 1000;
export const MAX_RETURN_PAGES = 3;
export type ReturnFeedTab = "latest" | "following" | "campfire";
export type PostReturn = {
  accountId: string;
  location: string;
  postId: string;
  boostedBy: string | null;
  kind: "post" | "quote";
  createdAt: number;
  linkTop: number;
  cardTop: number;
  feedTab?: ReturnFeedTab;
};
type PostIdentity = {id:string;boostedBy?:string|null;hidden?:boolean|null;removed?:boolean|null};
type HistoryEntry = {state:unknown;replaceState(data:unknown,unused:string):void};
function historyRecord(state:unknown):Record<string,unknown> {
  return state&&typeof state==="object"?state as Record<string,unknown>:{};
}

export function parsePostReturn(raw:unknown, accountId:string, location:string, now=Date.now()):PostReturn|null {
  if (!raw || typeof raw !== "object" || !accountId) return null;
  const marker=raw as Partial<PostReturn>;
  if (marker.accountId!==accountId || marker.location!==location ||
      typeof marker.postId!=="string" || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(marker.postId) ||
      (marker.boostedBy!==null && (typeof marker.boostedBy!=="string" || marker.boostedBy.length>80)) ||
      (marker.kind!=="post" && marker.kind!=="quote") ||
      typeof marker.createdAt!=="number" || !Number.isFinite(marker.createdAt) ||
      now-marker.createdAt<0 || now-marker.createdAt>POST_RETURN_TTL ||
      typeof marker.linkTop!=="number" || !Number.isFinite(marker.linkTop) ||
      typeof marker.cardTop!=="number" || !Number.isFinite(marker.cardTop) ||
      (marker.feedTab!==undefined && !["latest","following","campfire"].includes(marker.feedTab))) return null;
  return marker as PostReturn;
}
export function sameReturnPost(marker:PostReturn,post:PostIdentity):boolean {
  return marker.postId===post.id && marker.boostedBy===(post.boostedBy??null);
}
export function allowedReturnPost(marker:PostReturn,post:PostIdentity):boolean {
  return sameReturnPost(marker,post) && !post.hidden && !post.removed;
}
export function returnScrollTop(marker:PostReturn,currentTop:number,scrollY:number,hasLink:boolean):number {
  return Math.max(0,scrollY+currentTop-(hasLink?marker.linkTop:marker.cardTop));
}
export function recordPostReturn(history:HistoryEntry,marker:PostReturn) {
  try { history.replaceState({...historyRecord(history.state),[POST_RETURN_KEY]:marker},""); } catch { /* Navigation still works. */ }
}
export function clearPostReturn(history:HistoryEntry,expected?:PostReturn) {
  const current=historyRecord(history.state);
  const candidate=current[POST_RETURN_KEY];
  if (!candidate) return;
  const raw=candidate as Partial<PostReturn>;
  if (expected && (raw.createdAt!==expected.createdAt || raw.accountId!==expected.accountId ||
      raw.location!==expected.location || raw.postId!==expected.postId || raw.kind!==expected.kind)) return;
  const next={...current};
  delete next[POST_RETURN_KEY];
  try { history.replaceState(next,""); } catch { /* Ignore history write failure. */ }
}
export function readCurrentPostReturn(accountId:string):PostReturn|null {
  if (typeof window==="undefined") return null;
  return parsePostReturn(window.history.state?.[POST_RETURN_KEY],accountId,window.location.pathname+window.location.search);
}
