import { isResponse, requireUser } from "@/lib/guard";
import { error } from "@/lib/http";

async function denyOrMissing(request: Request) {
  const session = await requireUser(request, { admin: true, mutate: request.method !== "GET" && request.method !== "HEAD" });
  if (isResponse(session)) return session;
  return error("Not found.", 404);
}

export async function GET(request: Request) {
  return denyOrMissing(request);
}

export async function POST(request: Request) {
  return denyOrMissing(request);
}

export async function PATCH(request: Request) {
  return denyOrMissing(request);
}

export async function DELETE(request: Request) {
  return denyOrMissing(request);
}
