import assert from "node:assert/strict";
import { canReviewContext, mobileModeratorLink } from "../src/lib/staff-navigation.ts";
for (const guest of [null, undefined, {role: "user", isAdmin: false}]) {
  assert.equal(canReviewContext(guest), false);
  assert.equal(mobileModeratorLink(guest), null);
}
assert.equal(mobileModeratorLink({ role: "moderator" }), "/moderation");
assert.equal(mobileModeratorLink({ role: "user", isAdmin: true }), "/context-review");
assert.equal(mobileModeratorLink({ role: "moderator", isAdmin: true }), "/moderation");
assert.equal(canReviewContext({ role: "moderator" }), true);
assert.equal(canReviewContext({ role: "user", isAdmin: true }), true);
console.log("Staff navigation correctly distinguishes moderator, owner and member roles.");
