export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  try {
    const { ensureDataDirs } = await import("./lib/data-dir");
    const { sqlOne } = await import("./lib/db");
    await ensureDataDirs();
    await sqlOne("select 1 as ok");
  } catch (error) {
    console.error("startup database init failed", error);
  }
}
