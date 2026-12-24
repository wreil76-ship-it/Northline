// One-time Christmas 2026 display window, using Belleville local midnight.
export const CHRISTMAS_START = Date.parse("2026-12-24T05:00:00Z");
export const CHRISTMAS_END = Date.parse("2026-12-26T05:00:00Z");
export function christmasActive(now: number) {
  return now >= CHRISTMAS_START && now < CHRISTMAS_END;
}
// The server gates entry; an open page removes the theme without fetching or reloading.
export function christmasExpiryScript(serverNow: number) {
  if (!christmasActive(serverNow)) return "";
  const remaining = Math.max(0, CHRISTMAS_END - serverNow);
  return `(()=>{const root=document.documentElement;const wall=Date.now();const mono=performance.now();const duration=${remaining};let timer;function expire(){clearTimeout(timer);const elapsed=Math.max(Date.now()-wall,performance.now()-mono);const left=duration-elapsed;if(left<=0){delete root.dataset.giverChristmas;document.removeEventListener("visibilitychange",expire);window.removeEventListener("pageshow",expire);window.removeEventListener("focus",expire);return;}timer=setTimeout(expire,left);}document.addEventListener("visibilitychange",expire);window.addEventListener("pageshow",expire);window.addEventListener("focus",expire);expire();})();`;
}
