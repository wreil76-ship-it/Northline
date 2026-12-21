import { readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { ensureDataDirs, uploadsPath } from "./data-dir";

function uploadFile(id: string): string {
  return path.join(uploadsPath(), `${id}.webp`);
}

export async function saveUpload(id: string, bytes: Buffer): Promise<void> {
  await ensureDataDirs();
  await writeFile(uploadFile(id), bytes);
}

export async function readUpload(id: string): Promise<Buffer | null> {
  try {
    return await readFile(uploadFile(id));
  } catch {
    return null;
  }
}

export async function deleteUpload(id: string): Promise<void> {
  try {
    await unlink(uploadFile(id));
  } catch {
    // Missing files are already cleaned up.
  }
}
