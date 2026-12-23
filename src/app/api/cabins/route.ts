import { isResponse, requireUser } from "@/lib/guard";
import { json } from "@/lib/http";
import { listCabins } from "@/lib/cabins";

export async function GET(request: Request) {
  const session=await requireUser(request);
  if (isResponse(session)) return session;
  return json({cabins:await listCabins(session.user.id)});
}
