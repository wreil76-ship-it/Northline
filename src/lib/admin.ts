import { sqlOne } from "./db";

export type AdminIdentity = {
  id: string;
  handle: string;
  role: string;
};

export function parseAdminHandles(raw = process.env.ADMIN_HANDLES ?? ""): string[] {
  return raw
    .split(",")
    .map((part) => part.trim().replace(/^@+/, "").toLowerCase())
    .filter(Boolean);
}

export async function isAdminUser(user: AdminIdentity): Promise<boolean> {
  const handles = parseAdminHandles();
  if (handles.length > 0) {
    return handles.includes(user.handle.toLowerCase());
  }
  // On a public deployment, signup order must never choose the site owner.
  if (process.env.NODE_ENV === "production") return false;
  if (user.role === "moderator") return true;
  const earliest = await sqlOne<{ id: string }>(
    "select id from users order by created_at asc, id asc limit 1",
  );
  return earliest?.id === user.id;
}
