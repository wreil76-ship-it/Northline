import { agePolicyEnabled } from "@/lib/age-policy";
import { sqlOne } from "@/lib/db";
import { json } from "@/lib/http";
export async function GET() {
  const enabled=agePolicyEnabled();
  return json({enabled,signupPaused:!enabled && Boolean(await sqlOne("select 1 from adult_policy_latch"))});
}
