import assert from "node:assert/strict";
import { prepareAvatar, saveAvatarOnce, AVATAR_INPUT_LIMIT, AVATAR_NETWORK_MESSAGE } from "../src/lib/avatar-client.ts";

let uploads = 0;
let rechecks = 0;
const success = async () => { uploads++; };
const dropped = async () => { uploads++; throw new TypeError("Failed to fetch"); };
const accepted = async () => { rechecks++; return "new"; };
const unchanged = async () => { rechecks++; return "old"; };
await saveAvatarOnce(success, accepted, "old");
assert.equal(uploads, 1);
assert.equal(rechecks, 0);
await saveAvatarOnce(dropped, accepted, "old");
assert.equal(uploads, 2);
assert.equal(rechecks, 1);
await assert.rejects(saveAvatarOnce(dropped, unchanged, "old"), { message: AVATAR_NETWORK_MESSAGE });
await assert.rejects(saveAvatarOnce(dropped, async () => { throw new TypeError("Offline"); }, "old"),
  { message: AVATAR_NETWORK_MESSAGE });
await assert.rejects(saveAvatarOnce(async () => { throw new Error("Invalid image"); }, accepted, "old"),
  { message: "Invalid image" });
assert.equal(uploads, 4);
assert.equal(rechecks, 2);

let drawing;
let revoked = 0;
const revoke = URL.revokeObjectURL;
URL.revokeObjectURL = (url) => { revoked++; revoke(url); };
globalThis.Image = class {
  naturalWidth = 6000;
  naturalHeight = 4000;
  set src(_url) { queueMicrotask(() => this.onload()); }
};
globalThis.document = {
  createElement(tag) {
    assert.equal(tag, "canvas");
    return {
      getContext() { return { drawImage(_image, ...args) { drawing = args; } }; },
      toBlob(resolve, mime, quality) {
        assert.equal(mime, "image/webp");
        assert.equal(quality, 0.9);
        resolve(new Blob(["resized"], { type: "image/png" }));
      },
    };
  },
};
const file = new File(["local image"], "iphone.heic", { type: "image/heic" });
const result = await prepareAvatar(file);
assert.deepEqual(drawing, [1000, 0, 4000, 4000, 0, 0, 512, 512]);
assert.equal(result.name, "profile.png");
assert.equal(revoked, 1);
await assert.rejects(prepareAvatar({ size: AVATAR_INPUT_LIMIT + 1 }), /25 MB/);
globalThis.Image = class { set src(_url) { queueMicrotask(() => this.onerror()); } };
await assert.rejects(prepareAvatar(file), /couldn’t read/);
assert.equal(revoked, 2);
console.log("avatar client: crop, fallback, cleanup and ambiguous upload responses verified");
