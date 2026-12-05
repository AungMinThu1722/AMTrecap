import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import path from "node:path";

const execFileAsync = promisify(execFile);

const PREVIEW_NAME = "preview_h264.mp4";
const TMP_NAME = "preview_h264.tmp.mp4";

// Codecs Chromium-based browsers decode inside <video> without platform
// help. Anything else (HEVC/H.265 is the common one) gets a preview copy.
const BROWSER_CODECS = new Set(["h264", "vp8", "vp9", "av1"]);
// Containers Chromium demuxes natively. AVI is NOT one of them - even
// AVI+H.264 fails to play, so the container has to be checked too.
const BROWSER_CONTAINERS = ["mp4", "mov", "m4v", "matroska", "webm", "ismv"];

// Serial queue: one transcode at a time so previews never compete with
// each other (or pile on top of active renders).
const queue: Array<{ jobDir: string; sourcePath: string }> = [];
const enqueued = new Set<string>();
let draining = false;

export function previewPathFor(jobDir: string): string {
  return path.join(jobDir, PREVIEW_NAME);
}

async function probeVideoCodec(
  file: string
): Promise<{ codec: string; format: string } | null> {
  try {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v", "error",
      "-show_entries", "stream=codec_type,codec_name:format=format_name",
      "-of", "json",
      file,
    ]);
    const data = JSON.parse(stdout) as {
      streams?: Array<{ codec_type?: string; codec_name?: string }>;
      format?: Array<{ format_name?: string }> | { format_name?: string };
    };
    // ffprobe returns streams as an array but format as a single object
    const video = (data.streams ?? []).find((s) => s.codec_type === "video");
    const codec = video?.codec_name ?? "";
    const rawFormat = Array.isArray(data.format) ? data.format[0] : data.format;
    const format = rawFormat?.format_name ?? "";
    if (!codec) return null;
    return { codec, format };
  } catch {
    return null;
  }
}

/**
 * Make sure the source has a browser-playable H.264 preview.
 *
 * Chromium refuses to play HEVC/H.265 in <video> ("No video with
 * supported format and MIME type found"), so non-H.264 sources are
 * transcoded in the background to preview_h264.mp4 inside the job dir.
 * /api/video serves that file once it lands; split/render/merge keep
 * using the original source (ffmpeg decodes every codec).
 *
 * No-op for H.264 sources or when a preview already exists.
 */
export async function ensureBrowserPreview(
  jobDir: string,
  sourcePath: string
): Promise<void> {
  if (enqueued.has(jobDir)) return;
  if (fs.existsSync(previewPathFor(jobDir))) return;
  const probe = await probeVideoCodec(sourcePath);
  if (!probe) return;
  const codecOk = BROWSER_CODECS.has(probe.codec);
  const containerOk = BROWSER_CONTAINERS.some((c) => probe.format.includes(c));
  if (codecOk && containerOk) return;
  if (enqueued.has(jobDir) || fs.existsSync(previewPathFor(jobDir))) return;
  enqueued.add(jobDir);
  // Newest first: a freshly uploaded video (what the user is looking at
  // right now) jumps ahead of the boot-time backlog.
  queue.unshift({ jobDir, sourcePath });
  const why = !codecOk ? probe.codec : (probe.format.split(",")[0] || "unknown container");
  console.log(
    `[preview] ${path.basename(sourcePath)} is ${why} -> queued H.264 preview transcode`
  );
  void drain();
}

async function drain(): Promise<void> {
  if (draining) return;
  draining = true;
  while (queue.length > 0) {
    const item = queue.shift();
    if (!item) continue;
    const { jobDir, sourcePath } = item;
    const tmpPath = path.join(jobDir, TMP_NAME);
    try {
      const startedAt = Date.now();
      // Preview-only encode: fast preset, capped at 1280 wide, no
      // upscaling. Written to a temp name then renamed so /api/video
      // never streams a half-written file.
      await execFileAsync(
        "ffmpeg",
        [
          "-y",
          "-i", sourcePath,
          "-map", "0:v:0",
          "-map", "0:a:0?",
          "-vf", "scale=w=min(1280\\,iw):h=-2",
          "-c:v", "libx264",
          "-preset", "veryfast",
          "-crf", "27",
          "-pix_fmt", "yuv420p",
          "-c:a", "aac",
          "-b:a", "96k",
          "-movflags", "+faststart",
          tmpPath,
        ],
        { maxBuffer: 8 * 1024 * 1024 }
      );
      fs.renameSync(tmpPath, previewPathFor(jobDir));
      const secs = ((Date.now() - startedAt) / 1000).toFixed(1);
      console.log(`[preview] job ${path.basename(jobDir)}: H.264 preview ready in ${secs}s`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(
        `[preview] job ${path.basename(jobDir)} failed: ${msg.slice(-500)}`
      );
      try {
        fs.rmSync(tmpPath, { force: true });
      } catch {
        // best-effort cleanup
      }
    } finally {
      enqueued.delete(jobDir);
    }
  }
  draining = false;
}
