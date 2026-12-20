import {
  assertPublicAdminPayload,
  loadAdminStats,
  loadDailySignups,
  loadOpenReports,
} from "@/lib/admin-data";
import { isResponse, requireUser } from "@/lib/guard";
import { json } from "@/lib/http";

export async function GET(request: Request) {
  const session = await requireUser(request, { admin: true });
  if (isResponse(session)) return session;
  const payload = {
    stats: await loadAdminStats(),
    dailySignups: await loadDailySignups(14),
    reports: await loadOpenReports(),
  };
  assertPublicAdminPayload(payload);
  return json(payload);
}
