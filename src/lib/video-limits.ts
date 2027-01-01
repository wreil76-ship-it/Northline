export const MAX_VIDEO_MIB = 150;
export const MAX_VIDEO_BYTES = MAX_VIDEO_MIB * 1024 * 1024;
export const MAX_VIDEO_DURATION = 180;
export const VIDEO_UPLOAD_DEADLINE_MS = 240_000;
// Keep the current playback cap: older Android builds reject files over 8 MiB.
export const VIDEO_STORED_BYTES = 8 * 1024 * 1024;
export const VIDEO_PROCESS_DEADLINE_MS = 50_000;
export const VIDEO_ACCEPT = "video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm";
export const VIDEO_TOO_LONG = `Choose a video no longer than ${MAX_VIDEO_DURATION} seconds.`;
export const VIDEO_TOO_LARGE = `Videos must be ${MAX_VIDEO_MIB} MB or smaller.`;
export function videoDurationTooLong(duration: number) {
  return Number.isFinite(duration) && duration > MAX_VIDEO_DURATION + 0.03;
}
