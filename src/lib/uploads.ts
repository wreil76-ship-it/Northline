import { readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { ensureDataDirs, uploadsPath } from "./data-dir";
import { sqlOne } from "./db";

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
    if (await sqlOne("select 1 from media where id=$1",[id])) return;
    await unlink(uploadFile(id));
  } catch {
    // Missing files are already cleaned up.
  }
}

// Called only after a committed disposition removed the DB media row. Never unlink a live or quarantined row.
export async function deleteUploadStrict(id: string): Promise<void> {
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) throw new Error("Invalid media reference");
  if (await sqlOne("select 1 from media where id=$1",[id])) throw new Error("Media still retained");
  try { await unlink(uploadFile(id)); }
  catch (error) { if ((error as NodeJS.ErrnoException).code!=="ENOENT") throw error; }
}
