import { isResponse, requireUser } from "@/lib/guard";
import { error, json } from "@/lib/http";
import { getCabin, setCabinMembership } from "@/lib/cabins";
import { getCabinFeed } from "@/lib/social";
import { socialRateResponse } from "@/lib/social-abuse";

type Context = {params:Promise<{id:string}>};
export async function GET(request: Request, {params}: Context) {
  const session=await requireUser(request);
  if (isResponse(session)) return session;
  const {id}=await params;
  const cabin=await getCabin(session.user.id,id);
  if (!cabin) return error("Cabin not found.",404);
  return json({cabin,posts:await getCabinFeed(session.user,id)});
}

async function membership(request: Request, {params}: Context, joined:boolean) {
  const session=await requireUser(request,{mutate:true});
  if (isResponse(session)) return session;
  const {id}=await params;
  const cabin=await getCabin(session.user.id,id);
  if (!cabin) return error("Cabin not found.",404);
  if (joined && !cabin.joined) {
    const limited=await socialRateResponse(session.user,"follow","cabin:"+id);
    if (limited) return limited;
  }
  await setCabinMembership(session.user.id,id,joined);
  return json({cabin:await getCabin(session.user.id,id)});
}
export async function POST(request:Request, context:Context) { return membership(request,context,true); }
export async function DELETE(request:Request, context:Context) { return membership(request,context,false); }
