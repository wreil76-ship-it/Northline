import { mkdir } from "node:fs/promises";
import path from "node:path";

export function configuredDataDir(): string {
  const configured = process.env.DATA_DIR?.trim() ?? "";
  if (configured) return configured;
  if ((process.env.FLY_APP_NAME?.trim() ?? "") !== "") return "/data";
  return "";
}

export function databasePath(): string | undefined {
  const root = configuredDataDir();
  if (root) return path.join(root, "db");
  if (process.env.NODE_ENV === "production") return undefined;
  return ".pglite";
}

export function uploadsPath(): string {
  const root = configuredDataDir();
  return root ? path.join(root, "uploads") : path.join(".data", "uploads");
}

export async function ensureDataDirs(): Promise<void> {
  const root = configuredDataDir();
  if (root) await mkdir(root, { recursive: true });
  const dbPath = databasePath();
  if (dbPath) await mkdir(dbPath, { recursive: true });
  await mkdir(uploadsPath(), { recursive: true });
}
