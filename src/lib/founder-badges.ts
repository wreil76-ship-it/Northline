import type { SqlQuery } from "./db";

export const FOUNDER_LIMIT = 100;
export const FOUNDER_CONFIRMATION = "ACTIVATE FIRST 100";
type State = { initialized: boolean; slots_claimed: number };

// Registration, account deletion, and the one-time initialization share this
// row lock. Once all slots are consumed, normal registration avoids the lock.
export async function lockFounderState(query: SqlQuery): Promise<State | null> {
  const [state] = await query<State>(
    "select initialized, slots_claimed from founder_badge_state where singleton and slots_claimed < 100 for update"
  );
  return state ?? null;
}

export async function claimFounderSlot(query: SqlQuery, state: State | null): Promise<boolean> {
  if (!state?.initialized || state.slots_claimed >= FOUNDER_LIMIT) return false;
  const rows = await query(
    "update founder_badge_state set slots_claimed = slots_claimed + 1 where singleton and initialized and slots_claimed < 100 returning slots_claimed"
  );
  return rows.length === 1;
}

export async function activateFounderCohort(query: SqlQuery, excludeHandles: string[]) {
  const state = await lockFounderState(query);
  if (!state || state.initialized) return { status: "already" as const };
  const excluded = await query<{ id: string }>("select id from users where handle = any($1::text[])", [excludeHandles]);
  if (excluded.length !== excludeHandles.length) return { status: "missing" as const };

  // Only immutable database IDs are used in the backfill. Suspension never
  // reallocates a founder slot and deleted members are not backfilled later.
  const awarded = await query(
    `update users set founder_badge = true where id in (
       select id from users where not (id = any($1::uuid[]))
       order by created_at asc, id asc limit 100
     ) returning id`,
    [excluded.map((row) => row.id)],
  );
  await query("update founder_badge_state set initialized = true, slots_claimed = $1 where singleton", [awarded.length]);
  return { status: "activated" as const, slotsClaimed: awarded.length, available: FOUNDER_LIMIT - awarded.length };
}
