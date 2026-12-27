import { isResponse, requireUser } from "@/lib/guard";
import { error, json } from "@/lib/http";
import { getCabin, setCabinMembership } from "@/lib/cabins";
import { getCabinFeedPage } from "@/lib/social";
import { cursorScope,decodeScrollCursor,encodeScrollCursor,CURSOR_REFRESH_ERROR } from "@/lib/scroll-cursor";
import { socialRateResponse } from "@/lib/social-abuse";

type Context = {params:Promise<{id:string}>};
export async function GET(request: Request, {params}: Context) {
  const session=await requireUser(request);
  if (isResponse(session)) return session;
  const {id}=await params;
  const cabin=await getCabin(session.user.id,id);
  if (!cabin) return error("Cabin not found.",404);
  const scope=cursorScope(session,["cabin",id]);
  const value=new URL(request.url).searchParams.get("cursor");
  const position=value===null?null:decodeScrollCursor(scope,value);
  if(value!==null&&!position)return error(CURSOR_REFRESH_ERROR,400);
  const {posts,next}=await getCabinFeedPage(session.user,id,position);
  return json({cabin,posts,nextCursor:next?encodeScrollCursor(scope,next):null});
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
