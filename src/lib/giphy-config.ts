/**
 * Only platform-specific, public client keys. Never return private service
 * credentials or fields identifying the signed-in member.
 */
export function giphyConfiguration(platform: string | null, env: Record<string, string | undefined>) {
  const webKey = env.GIPHY_WEB_KEY?.trim() || null;
  if (platform !== "ios") return { key: webKey };
  const pickerKey = env.GIPHY_IOS_PICKER_KEY?.trim() || null;
  const feedKey = env.GIPHY_IOS_FEED_KEY?.trim() || null;
  // Fail closed if either key is missing or accidentally shared with the web
  // or the other iOS surface. Don't expose a fallback or partially configured key.
  if (!pickerKey || !feedKey || pickerKey === feedKey || pickerKey === webKey || feedKey === webKey) {
    return { pickerKey: null, feedKey: null };
  }
  return { pickerKey, feedKey };
}
