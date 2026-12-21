/* Run with Node 24: node scripts/test-campfire.mjs */
import assert from "node:assert/strict";
import { orderCampfire, readCampfireSeen, writeCampfireSeen } from "../src/lib/campfire.ts";

const now = Date.parse("2026-12-21T18:00:00Z");
const post = (id, handle, days) => ({ id, author: { handle }, createdAt: new Date(now - days * 86400000).toISOString() });
const posts = [post("a", "one", 0), post("b", "one", 1), post("c", "two", 2), post("d", "three", 8)];
assert.deepEqual(orderCampfire(posts, new Set(), now).map(p => p.id), ["a", "c", "b", "d"]);
assert.deepEqual(orderCampfire(posts, new Set(["a", "b"]), now).map(p => p.id), ["c", "a", "b", "d"]);
assert.deepEqual(posts.map(p => p.id), ["a", "b", "c", "d"]);
assert.equal(readCampfireSeen("broken", now).size, 0);
assert.equal(readCampfireSeen('[["expired",0],["future",9999999999999]]', now).size, 0);
const seen = readCampfireSeen(writeCampfireSeen(new Map(), Array.from({ length: 300 }, (_, i) => String(i)), now), now);
assert.equal(seen.size, 250);
assert.equal(seen.has("0"), false);
assert.equal(seen.has("299"), true);
console.log("Campfire ranking, recency, variety, and local history bounds passed.");
