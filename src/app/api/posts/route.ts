import { publishPostRequest } from "@/lib/publish-post";
export async function POST(request: Request) {return publishPostRequest(request);}
