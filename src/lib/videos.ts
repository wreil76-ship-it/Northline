import { execFile } from "node:child_process";
import { mkdtemp, open, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { MAX_VIDEO_BYTES, MAX_VIDEO_DURATION, VIDEO_UPLOAD_DEADLINE_MS, VIDEO_PROCESS_DEADLINE_MS, VIDEO_STORED_BYTES, VIDEO_TOO_LARGE, VIDEO_TOO_LONG, videoDurationTooLong } from "./video-limits";

const execute = promisify(execFile);
const FORMATS = "mov,matroska,webm";
const VIDEO_CODECS = new Set(["h264", "hevc", "vp8", "vp9", "av1", "mpeg4"]);
const PIXELS = 1920 * 1080;
const OUTPUT_LIMIT = VIDEO_STORED_BYTES;

type ProbeStream = { index: number; codec_name?: string; codec_type?: string; width?: number; height?: number; disposition?: { attached_pic?: number } };
type Probe = { streams?: ProbeStream[]; format?: { format_name?: string; duration?: string } };
type Encoded = { output: Buffer; width: number; height: number };

export class VideoInputError extends Error {
  constructor(message: string, public readonly status = 400) { super(message); }
}

async function utility(binary: "ffprobe" | "ffmpeg", args: string[], timeout: number, cwd: string, signal: AbortSignal) {
  return execute(binary, args, {
    cwd, env: { PATH: "/usr/bin:/bin", LANG: "C", HOME: cwd, NODE_ENV: "production" }, timeout, signal, killSignal: "SIGKILL", maxBuffer: 64 * 1024,
  });
}

async function probe(input: string, cwd: string, signal: AbortSignal): Promise<Probe> {
  const { stdout } = await utility("ffprobe", [
    "-v", "error", "-max_alloc", "67108864", "-protocol_whitelist", "file", "-format_whitelist", FORMATS,
    "-show_entries", "stream=index,codec_name,codec_type,width,height:stream_disposition=attached_pic:format=format_name,duration",
    "-of", "json", input,
  ], 7000, cwd, signal);
  return JSON.parse(stdout) as Probe;
}

async function saveInput(request: Request, file: string) {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_VIDEO_BYTES) throw new VideoInputError(VIDEO_TOO_LARGE, 413);
  if (!request.body) throw new VideoInputError("Choose a video to upload.");
  const reader = request.body.getReader();
  const deadline = AbortSignal.any([AbortSignal.timeout(VIDEO_UPLOAD_DEADLINE_MS), request.signal]);
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  deadline.addEventListener("abort", cancel, { once: true });
  if (deadline.aborted) cancel();
  let total = 0;
  try {
    const handle = await open(file, "wx", 0o600);
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (deadline.aborted) throw new VideoInputError("The upload timed out. Try again with a smaller clip.", 408);
        if (done) break;
        total += value.byteLength;
        if (total > MAX_VIDEO_BYTES) throw new VideoInputError(VIDEO_TOO_LARGE, 413);
        await handle.writeFile(value);
      }
    } finally { await handle.close(); }
  } finally {
    deadline.removeEventListener("abort", cancel);
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  if (!total) throw new VideoInputError("Choose a video to upload.");
}

export async function encodeVideo(request: Request): Promise<Encoded> {
  const temp = await mkdtemp(join(tmpdir(), "giver-video-"));
  const input = join(temp, "source");
  const output = join(temp, "video.mp4");
  try {
    await saveInput(request, input);
    const raw = await probe(input, temp, request.signal);
    const stream = raw.streams?.find((stream) => stream.codec_type === "video" && !stream.disposition?.attached_pic);
    const audio = raw.streams?.find((stream) => stream.codec_type === "audio");
    const duration = Number(raw.format?.duration);
    if (!stream || !VIDEO_CODECS.has(stream.codec_name ?? "") || !Number.isInteger(stream.index)) {
      throw new VideoInputError("Choose a supported MP4, MOV, or WebM clip.");
    }
    if (!Number.isFinite(duration) || duration <= 0 || videoDurationTooLong(duration)) {
      throw new VideoInputError(VIDEO_TOO_LONG);
    }
    const w = stream.width ?? 0;
    const h = stream.height ?? 0;
    if (w < 2 || h < 2 || w > 1920 || h > 1920 || w * h > PIXELS) {
      throw new VideoInputError("Choose a clip recorded at 1080p or lower, not 4K.");
    }
    // Preserve Android's existing 8 MiB playback ceiling and the original quality
    // settings for clips up to 60s. Longer clips use smaller frames and bitrate.
    const extended = duration > 60.03;
    const audioKbps = extended ? 64 : 96;
    const videoMaxKbps = Math.max(extended ? 160 : 800, Math.min(1500, Math.floor((OUTPUT_LIMIT * 8 * 0.85) / (duration * 1000)) - audioKbps));
    const filter = extended
      ? "fps=24,scale=w='min(iw,if(gte(iw,ih),854,480))':h='min(ih,if(gte(iw,ih),480,854))':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1"
      : "fps=30,scale=w='min(iw,if(gte(iw,ih),1280,720))':h='min(ih,if(gte(iw,ih),720,1280))':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1";
    await utility("ffmpeg", [
      "-nostdin", "-hide_banner", "-loglevel", "error", "-xerror", "-max_alloc", "67108864",
      "-protocol_whitelist", "file", "-format_whitelist", FORMATS, "-threads", "1", "-filter_threads", "1", "-i", input,
      "-map", `0:${stream.index}`, ...(audio && Number.isInteger(audio.index) ? ["-map", `0:${audio.index}`] : ["-an"]),
      "-map_metadata", "-1", "-map_metadata:s", "-1", "-map_chapters", "-1",
      "-vf", filter,
      "-c:v", "libx264", "-threads", "1", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-crf", "25",
      "-maxrate", `${videoMaxKbps}k`, "-bufsize", `${Math.min(2000, videoMaxKbps)}k`, "-c:a", "aac", "-b:a", `${audioKbps}k`, "-ac", "2", "-ar", "48000",
      "-movflags", "+faststart", "-write_tmcd", "0", "-sn", "-dn", "-t", String(MAX_VIDEO_DURATION),
      "-fs", String(OUTPUT_LIMIT), "-f", "mp4", output,
    ], VIDEO_PROCESS_DEADLINE_MS, temp, request.signal);
    const processed = await probe(output, temp, request.signal);
    const result = processed.streams?.find((item) => item.codec_type === "video");
    const producedSeconds = Number(processed.format?.duration);
    if (!result?.width || !result?.height || !Number.isFinite(producedSeconds) || producedSeconds < Math.max(0.05, duration - 0.6) ||
        (await stat(output)).size > OUTPUT_LIMIT) throw new VideoInputError("The clip could not be processed completely. Try a shorter one.");
    return { output: await readFile(output), width: result.width, height: result.height };
  } catch (error) {
    if (error instanceof VideoInputError) throw error;
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") throw new VideoInputError("Video processing is temporarily unavailable.", 503);
    throw new VideoInputError("That video couldn’t be processed. Try a shorter MP4, MOV, or WebM clip.");
  } finally {
    await rm(temp, { recursive: true, force: true }).catch(() => undefined);
  }
}
