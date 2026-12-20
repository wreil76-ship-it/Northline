import { sqlOne } from "@/lib/db";
import { ensureDataDirs } from "@/lib/data-dir";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await ensureDataDirs();
    const row = await sqlOne<{ ok: number }>("select 1 as ok");
    if (!row) {
      return Response.json({ ok: false }, { status: 503 });
    }
    return Response.json({ ok: true });
  } catch (error) {
    console.error("health check failed", error);
    return Response.json({ ok: false }, { status: 503 });
  }
}
