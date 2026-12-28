import Link from "next/link";
import { forbidden, unauthorized } from "next/navigation";
import { isAdminUser } from "@/lib/admin";
import { getSessionFromCookies } from "@/lib/auth";
import { AdminDashboard } from "./AdminDashboard";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const session = await getSessionFromCookies();
  if (!session) unauthorized();
  if (!(await isAdminUser(session.user))) forbidden();
  return <><div className="panel"><Link className="ghost" href="/admin/podcast-readiness">Podcast hosting readiness</Link></div><AdminDashboard /></>;
}
