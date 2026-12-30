import { isResponse, requireUser } from "@/lib/guard";
import { error, json } from "@/lib/http";
import { sql } from "@/lib/db";
import { getNews } from "@/lib/trending-news";

export async function GET(request:Request) {
  const session=await requireUser(request);
  if(isResponse(session))return session;
  const params=new URL(request.url).searchParams;
  const values=params.getAll("region");
  if(values.length!==1 || (values[0]!=="canada" && values[0]!=="world"))return error("Choose Canada or World.",400);
  const muted=await sql<{phrase:string}>("select phrase from muted_keywords where user_id=$1",[session.user.id]);
  return json(await getNews(values[0],muted.map(row=>row.phrase),params.get("wait")==="short"));
}