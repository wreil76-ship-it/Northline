export type ApiError = { error: string; piiFlags?: string[] };

function csrfToken(): string {
  if (typeof document === "undefined") return "";
  const match = document.cookie.split("; ").find((part) => part.startsWith("nl_csrf="));
  return match ? decodeURIComponent(match.split("=").slice(1).join("=")) : "";
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has("content-type") && init.body && !(init.body instanceof FormData)) {
    headers.set("content-type", "application/json");
  }
  const method = (init.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    headers.set("x-csrf-token", csrfToken());
  }
  const response = await fetch(path, { ...init, headers, credentials: "same-origin" });
  const data = (await response.json().catch(() => ({}))) as T & ApiError;
  if (!response.ok) {
    const err = new Error(data.error || "Request failed") as Error & ApiError;
    err.piiFlags = data.piiFlags;
    throw err;
  }
  return data;
}

export async function ensureCsrf(): Promise<void> {
  await api("/api/me");
}
