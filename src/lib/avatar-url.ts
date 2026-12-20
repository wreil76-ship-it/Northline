export function avatarUrl(handle: string, avatarId: string | null | undefined): string | null {
  if (!handle || !avatarId) return null;
  return `/api/avatars/${encodeURIComponent(handle)}?v=${encodeURIComponent(avatarId)}`;
}
