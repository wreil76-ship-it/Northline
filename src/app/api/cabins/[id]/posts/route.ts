import { publishPostRequest } from "@/lib/publish-post";
export async function POST(request: Request,{params}:{params:Promise<{id:string}>}) {
  const {id}=await params;
  return publishPostRequest(request,id);
}
