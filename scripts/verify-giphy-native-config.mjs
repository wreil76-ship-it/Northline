import { strict as assert } from "node:assert";
import { giphyConfiguration } from "../src/lib/giphy-config.ts";

// Synthetic literals, never production keys.
const env = {
  GIPHY_WEB_KEY: " synthetic-web ",
  GIPHY_IOS_PICKER_KEY: " synthetic-ios-picker ",
  GIPHY_IOS_FEED_KEY: " synthetic-ios-feed ",
  GIPHY_API_KEY: "synthetic-legacy-secret",
  RESEND_API_KEY: "synthetic-other-secret",
};
const disabled = { pickerKey: null, feedKey: null };
assert.deepEqual(giphyConfiguration(null, env), { key: "synthetic-web" });
assert.deepEqual(giphyConfiguration("web", env), { key: "synthetic-web" });
assert.deepEqual(giphyConfiguration("android", env), { key: "synthetic-web" });
assert.deepEqual(giphyConfiguration(null, {}), { key: null });
assert.deepEqual(giphyConfiguration("ios", env), { pickerKey: "synthetic-ios-picker", feedKey: "synthetic-ios-feed" });
assert.deepEqual(giphyConfiguration("ios", {}), disabled);
assert.deepEqual(giphyConfiguration("ios", { GIPHY_WEB_KEY: "synthetic-web" }), disabled);
assert.deepEqual(giphyConfiguration("ios", { ...env, GIPHY_IOS_PICKER_KEY: " " }), disabled);
assert.deepEqual(giphyConfiguration("ios", { ...env, GIPHY_IOS_FEED_KEY: undefined }), disabled);
assert.deepEqual(giphyConfiguration("ios", { ...env, GIPHY_IOS_FEED_KEY: "synthetic-ios-picker" }), disabled);
assert.deepEqual(giphyConfiguration("ios", { ...env, GIPHY_IOS_PICKER_KEY: "synthetic-web" }), disabled);
assert.deepEqual(giphyConfiguration("ios", { ...env, GIPHY_IOS_FEED_KEY: "synthetic-web" }), disabled);
assert.deepEqual(giphyConfiguration(null, { ...env, GIPHY_WEB_KEY: undefined }), { key: null });
console.log("Native GIPHY config: web unchanged; missing, duplicate, or web-shared iOS keys fail closed.");
