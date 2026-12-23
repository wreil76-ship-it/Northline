import { agePolicyEnabled } from "@/lib/age-policy";
import { json } from "@/lib/http";
export async function GET() { return json({ enabled: agePolicyEnabled() }); }
