import { LIVE_PILOT, isLiveId, type LiveRole } from './go-live-policy';
import { api } from './client';

/** Giv'er returns these only after server-side admission. No caller role or endpoint. */
export type StartIntent = { action: 'start'; topic: string; consent: true };
export type JoinIntent = { action: 'join'; roomId: string; consent: true };
export type StudioIntent = StartIntent | JoinIntent;
export type StudioPreparation = { state: 'preparing'; roomId: string; deadlineAt: string };
export type StudioGrant = { roomId: string; grantId: string; participantId: string; role: LiveRole; signalUrl: string; token: string; deadlineAt: string };
export type StudioGateway = {
  join(intent: StudioIntent): Promise<unknown>;
  cancelStart(roomId: string): Promise<void>;
  leave(grant: Pick<StudioGrant, 'roomId' | 'grantId'>): Promise<void>;
  approveGuest(roomId: string, guestAccountId: string): Promise<void>;
};
export const studioGateway: StudioGateway = {
  join: intent => api('/api/go-live', { method: 'POST', cache: 'no-store', redirect: 'error', body: JSON.stringify(intent) }),
  cancelStart: async roomId => { await api('/api/go-live', { method: 'POST', cache: 'no-store', redirect: 'error', keepalive: true, body: JSON.stringify({ action: 'cancelStart', roomId }) }); },
  leave: async ({ roomId, grantId }) => { await api('/api/go-live', { method: 'POST', cache: 'no-store', redirect: 'error', keepalive: true, body: JSON.stringify({ action: 'leave', roomId, grantId }) }); },
  approveGuest: async (roomId, guestAccountId) => { await api('/api/go-live', { method: 'POST', cache: 'no-store', redirect: 'error', body: JSON.stringify({ action: 'approveGuest', roomId, guestAccountId }) }); },
};
/** Exact server-vetted LiveKit Cloud project host only. A custom provider needs
 * separate reviewed endpoint policy. Defense in depth, not JWT signature validation. */
export function cloudSignalOrigin(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 200) return null;
  try {
    const u = new URL(value);
    if (u.protocol !== 'wss:' || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.livekit\.cloud$/.test(u.hostname) || u.port || u.username || u.password || u.pathname !== '/' || u.search || u.hash) return null;
    return u.origin;
  } catch { return null; }
}
function tokenPayload(token: string): Record<string, unknown> | null {
  if (token.length > 5000 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) return null;
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const decoded = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(part.padEnd(Math.ceil(part.length / 4) * 4, '=')), c => c.charCodeAt(0))));
    return decoded && typeof decoded === 'object' && !Array.isArray(decoded) ? decoded : null;
  } catch { return null; }
}
function validVideoClaims(claims: Record<string, unknown>, role: LiveRole, roomId: string): boolean {
  const v = claims.video;
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const video = v as Record<string, unknown>;
  const publisher = role !== 'audience';
  const sources = video.canPublishSources;
  if (video.room !== `giver-live-${roomId}` || video.roomJoin !== true || video.canSubscribe !== true || video.canPublish !== publisher || video.canPublishData !== false || video.canUpdateOwnMetadata !== false) return false;
  for (const field of ['roomCreate', 'roomList', 'roomAdmin', 'roomRecord', 'ingressAdmin', 'canSubscribeMetrics']) {
    if (video[field] !== undefined && video[field] !== false) return false;
  }
  if (claims.sip !== undefined || claims.roomConfig !== undefined || claims.roomPreset !== undefined || claims.name !== undefined || claims.metadata !== undefined || claims.attributes !== undefined) return false;
  return publisher ? Array.isArray(sources) && sources.length === 2 && sources.includes('camera') && sources.includes('microphone') : sources === undefined || (Array.isArray(sources) && sources.length === 0);
}
export function preparationIds(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null;
  const g = value as Record<string, unknown>;
  return g.state === 'preparing' && isLiveId(g.roomId) ? g.roomId : null;
}
export function validatePreparation(value: unknown, expectedRoomId: string | null, now = Date.now()): StudioPreparation | null {
  const roomId = preparationIds(value);
  if (!roomId || (expectedRoomId !== null && expectedRoomId !== roomId) || !Number.isFinite(now)) return null;
  const d = (value as Record<string,unknown>).deadlineAt;
  if (typeof d !== 'string') return null;
  const deadline = Date.parse(d);
  if (!Number.isFinite(deadline) || deadline <= now || deadline > now + LIVE_PILOT.roomMinutes * 60_000 + 5_000) return null;
  return {state:'preparing',roomId,deadlineAt:new Date(deadline).toISOString()};
}
export function cleanupGrantIds(value: unknown): Pick<StudioGrant, 'roomId' | 'grantId'> | null {
  if (!value || typeof value !== 'object') return null;
  const g = value as Record<string, unknown>;
  return isLiveId(g.roomId) && isLiveId(g.grantId) ? { roomId: g.roomId, grantId: g.grantId } : null;
}
/** Expected origin comes from reviewed server props, not the grant, query,
 * local storage or user text. Server and provider still authenticate signature. */
export function validateStudioGrant(value: unknown, role: LiveRole, expectedRoomId: string | null, expectedSignalOrigin: string, now = Date.now()): StudioGrant | null {
  if (!value || typeof value !== 'object' || !Number.isFinite(now)) return null;
  const g = value as Record<string, unknown>;
  const ids = cleanupGrantIds(g);
  if (!ids || !isLiveId(g.participantId) || g.participantId === ids.roomId || g.role !== role || (expectedRoomId !== null && ids.roomId !== expectedRoomId) || typeof g.token !== 'string' || typeof g.deadlineAt !== 'string') return null;
  const signal = cloudSignalOrigin(g.signalUrl);
  if (!signal || signal !== cloudSignalOrigin(expectedSignalOrigin)) return null;
  const deadline = Date.parse(g.deadlineAt);
  if (!Number.isFinite(deadline) || deadline <= now || deadline > now + LIVE_PILOT.roomMinutes * 60_000 + 5_000) return null;
  const claims = tokenPayload(g.token);
  if (!claims || claims.sub !== g.participantId || typeof claims.exp !== 'number' || !Number.isSafeInteger(claims.exp) || typeof claims.nbf !== 'number' || !Number.isSafeInteger(claims.nbf)) return null;
  const sec = now / 1000;
  if (claims.exp <= sec || claims.nbf > sec + 5 || claims.exp <= claims.nbf || claims.exp - claims.nbf > LIVE_PILOT.joinTokenSeconds || claims.exp > sec + LIVE_PILOT.joinTokenSeconds + 5 || claims.exp > Math.ceil(deadline / 1000) + 1 || !validVideoClaims(claims, role, ids.roomId)) return null;
  return { ...ids, participantId: g.participantId, role, signalUrl: signal, token: g.token, deadlineAt: new Date(deadline).toISOString() };
}
