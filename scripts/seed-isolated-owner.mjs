import assert from "node:assert/strict";
import { mkdir, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { hashPassword } from "../src/lib/crypto.ts";

// QA setup only, before starting an isolated disposable local test server.
const handle = process.argv[2];
const password = "Local-isolated-owner-1A!";
assert.match(handle ?? "", /^[a-z0-9._]{3,20}$/);
assert.match(process.env.DATA_DIR ?? "", /^\/tmp\/[^/]+$/);
for (const key of ["DATABASE_URL", "FLY_APP_NAME", "CURSOR_APP_ID"]) assert.equal(process.env[key] ?? "", "");
const root = path.join(process.env.DATA_DIR, "db");
await mkdir(root, {recursive:true});
assert.deepEqual(await readdir(root), []);
const db = new PGlite(root);
try {
  await db.exec("create table schema_migrations (name text primary key, applied_at timestamptz not null default now())");
  for (const file of (await readdir("migrations")).filter(f=>f.endsWith(".sql")).sort()) {
    await db.exec(await readFile("migrations/"+file,"utf8"));
    await db.query("insert into schema_migrations(name) values($1)",[file]);
  }
  await db.query("insert into users(handle,display_name,email,password_hash) values($1,$1,$2,$3)",
    [handle,handle+"@giver.test",await hashPassword(password)]);
} finally { await db.close(); }
console.log("Prepared one synthetic owner in an isolated database.");
