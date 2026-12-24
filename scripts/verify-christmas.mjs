import assert from "node:assert/strict";
import vm from "node:vm";
import { CHRISTMAS_START, CHRISTMAS_END, christmasActive, christmasExpiryScript } from "../src/lib/christmas.ts";

assert.equal(CHRISTMAS_START, Date.parse("2026-12-24T00:00:00-05:00"));
assert.equal(CHRISTMAS_END, Date.parse("2026-12-26T00:00:00-05:00"));
assert.equal(christmasActive(CHRISTMAS_START - 1), false);
assert.equal(christmasActive(CHRISTMAS_START), true);
assert.equal(christmasActive(CHRISTMAS_END - 1), true);
assert.equal(christmasActive(CHRISTMAS_END), false);
assert.equal(christmasExpiryScript(CHRISTMAS_END), "");
let wall = 10000, mono = 100, callback, delay;
const root = { dataset: { giverChristmas: "on" } };
const handlers = new Map();
const events = { addEventListener: (event, fn) => handlers.set(event, fn), removeEventListener: event => handlers.delete(event) };
vm.runInNewContext(christmasExpiryScript(CHRISTMAS_END - 4000), {
  Date: { now: () => wall }, performance: { now: () => mono },
  document: { documentElement: root, ...events }, window: events,
  clearTimeout: () => {}, setTimeout: (fn, ms) => { callback = fn; delay = ms; return 1; }
});
assert.equal(root.dataset.giverChristmas, "on");
assert.equal(delay, 4000);
wall += 3999; mono += 3999; callback();
assert.equal(root.dataset.giverChristmas, "on");
assert.equal(delay, 1);
wall += 1; mono += 1; handlers.get("visibilitychange")();
assert.equal(root.dataset.giverChristmas, undefined);
assert.equal(handlers.size, 0);
console.log("Christmas exact UTC boundaries, open-page expiry and resume listeners passed.");
