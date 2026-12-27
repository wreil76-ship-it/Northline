export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  try {
    const { ensureDataDirs } = await import("./lib/data-dir");
    const { sqlOne } = await import("./lib/db");
    await ensureDataDirs();
    await sqlOne("select 1 as ok");
    const { repairSubstackArticleWarnings } = await import("./lib/substack-warning-repair");
    const repaired = await repairSubstackArticleWarnings();
    if (repaired) console.info("Substack article false SIN warnings corrected:", repaired);
    const { pruneEngagement } = await import("./lib/engagement");
    await pruneEngagement();
    const state=globalThis as typeof globalThis & { engagementPruneTimer?: ReturnType<typeof setInterval> };
    state.engagementPruneTimer ??= setInterval(()=>{void pruneEngagement().catch(()=>undefined);},60*60_000);
    state.engagementPruneTimer.unref?.();
  } catch (error) {
    console.error("startup database init failed", error);
  }
}
