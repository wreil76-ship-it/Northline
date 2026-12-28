/** Deliberately not a production activation or billing guarantee. */
export const LIVE_PILOT = Object.freeze({
  roomMinutes: 30, listeners: 25, guests: 1, maxParticipants: 27,
  joinTokenSeconds: 45, reservationMinutes: 1080, reservationBytes: 10_000_000_000,
  monthlyMinutes: 4320, monthlyBytes: 40_000_000_000, monthlyRooms: 4,
});
export type LiveRole = 'host' | 'guest' | 'audience';
export type LiveAccount = {id: string; adult: boolean; public: boolean; suspended: boolean};
export const isLiveId = (value: unknown): value is string => typeof value==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
export const eligibleLiveAccount = (account: LiveAccount | null): account is LiveAccount => !!account && isLiveId(account.id) && account.adult && account.public && !account.suspended;
export function normalizeLiveTopic(value: unknown): string | null {
  if(typeof value !== 'string')return null;
  const t=value.normalize('NFKC').trim().replace(/\s+/g,' ');
  // Narrow and deliberately conservative; not a guarantee of personal-info or safety detection.
  return t.length>0 && t.length<=80 && /^[\p{L}\p{N}][\p{L}\p{N} .,!?&’'():-]*$/u.test(t) && !/\d{3}|(?:https?|www\s*[.]|\b[\p{L}\p{N}-]+[.](?:com|ca|net|org|io)\b)|\b(?:gmail|outlook|hotmail)\b/iu.test(t)?t:null;
}
export const liveMonth = (date: Date) => date.toISOString().slice(0,7);
export function reservationWindow(now: Date) {
  if(!Number.isFinite(now.getTime()))return null;
  const ends = new Date(now.getTime() + LIVE_PILOT.roomMinutes*60_000);
  // Don't cross monthly quota boundaries, including 10 min of termination grace.
  return liveMonth(now)===liveMonth(new Date(ends.getTime()+10*60_000)) ? {month:liveMonth(now),ends}:null;
}

// Hard-coded safety interlock, not an environment setting. Do not introduce
// a production token endpoint until every check in docs/go-live-pilot.md is met.
export const LIVE_ACTIVATION_SUPPORTED = false;
