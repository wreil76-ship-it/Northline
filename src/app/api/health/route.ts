import { sqlOne } from "@/lib/db";
import { ensureDataDirs } from "@/lib/data-dir";

export async function GET() {
  await ensureDataDirs();
  await sqlOne("select 1 as ok");
  return Response.json({ ok: true });
}
