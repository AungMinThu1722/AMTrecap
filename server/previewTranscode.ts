import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import path from "node:path";

const execFileAsync = promisify(execFile);

const PREVIEW_NAME = "preview_h264.mp4";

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

// Live state for /api/preview-status (what the "preparing preview"
// overlay shows the user while a conversion runs).
const running = new Map<string, number>(); // jobDir -> startedAt (ms)
const failed = new Set<string>();

export type PreviewStatus = {
  status: "none" | "queued" | "converting" | "ready" | "failed";
  elapsedSec: number;
  tmpMB: number;
};

export function previewPathFor(jobDir: string): string {
  return path.join(jobDir, PREVIEW_NAME);
}

function tmpPathFor(jobDir: string): string {
  // Unique per attempt: if the server restarts mid-transcode, the
  // orphaned ffmpeg keeps writing its own tmp file and the new attempt
  // writes another - they can never corrupt each other's output.
  return path.join(jobDir, `preview_h264.${process.pid}.${Date.now()}.tmp.mp4`);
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
  if (!probe) {
    console.warn(
      `[preview] ffprobe failed for ${path.basename(sourcePath)} - no browser preview will be made`
    );
    return;
  }
  const codecOk = BROWSER_CODECS.has(probe.codec);
  const containerOk = BROWSER_CONTAINERS.some((c) => probe.format.includes(c));
  if (codecOk && containerOk) return;
  if (enqueued.has(jobDir) || fs.existsSync(previewPathFor(jobDir))) return;
  enqueued.add(jobDir);
  failed.delete(jobDir);
  // Newest first: a freshly uploaded video (what the user is looking at
  // right now) jumps ahead of the boot-time backlog.
  queue.unshift({ jobDir, sourcePath });
  const why = !codecOk ? probe.codec : (probe.format.split(",")[0] || "unknown container");
  console.log(
    `[preview] ${path.basename(sourcePath)} is ${why} -> queued H.264 preview transcode`
  );
  void drain();
}

/** Current conversion state for the frontend "preparing preview" overlay. */
export function previewStatusFor(jobDir: string): PreviewStatus {
  if (fs.existsSync(previewPathFor(jobDir))) {
    return { status: "ready", elapsedSec: 0, tmpMB: 0 };
  }
  const started = running.get(jobDir);
  if (started !== undefined) {
    let tmpMB = 0;
    try {
      const tmp = fs
        .readdirSync(jobDir)
        .find((f) => f.startsWith("preview_h264.") && f.endsWith(".tmp.mp4"));
      if (tmp) {
        tmpMB =
          Math.round((fs.statSync(path.join(jobDir, tmp)).size / (1024 * 1024)) * 10) / 10;
      }
    } catch {
      // tmp not created yet
    }
    return {
      status: "converting",
      elapsedSec: Math.round((Date.now() - started) / 1000),
      tmpMB,
    };
  }
  if (enqueued.has(jobDir)) return { status: "queued", elapsedSec: 0, tmpMB: 0 };
  if (failed.has(jobDir)) return { status: "failed", elapsedSec: 0, tmpMB: 0 };
  return { status: "none", elapsedSec: 0, tmpMB: 0 };
}

/**
 * Remove tmp files left behind by a crash/restart (only when they are
 * over an hour old, so an orphaned ffmpeg still writing one is safe).
 */
export function cleanupStalePreviewTmps(jobDir: string): void {
  try {
    const cutoff = Date.now() - 60 * 60 * 1000;
    for (const f of fs.readdirSync(jobDir)) {
      if (!f.startsWith("preview_h264.") || !f.endsWith(".tmp.mp4")) continue;
      const p = path.join(jobDir, f);
      try {
        if (fs.statSync(p).mtimeMs < cutoff) fs.rmSync(p, { force: true });
      } catch {
        // best-effort
      }
    }
  } catch {
    // best-effort
  }
}

async function drain(): Promise<void> {
  if (draining) return;
  draining = true;
  while (queue.length > 0) {
    const item = queue.shift();
    if (!item) continue;
    const { jobDir, sourcePath } = item;
    const tmpPath = tmpPathFor(jobDir);
    running.set(jobDir, Date.now());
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
      failed.delete(jobDir);
      const secs = ((Date.now() - startedAt) / 1000).toFixed(1);
      console.log(`[preview] job ${path.basename(jobDir)}: H.264 preview ready in ${secs}s`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      failed.add(jobDir);
      console.error(
        `[preview] job ${path.basename(jobDir)} failed: ${msg.slice(-500)}`
      );
      try {
        fs.rmSync(tmpPath, { force: true });
      } catch {
        // best-effort cleanup
      }
    } finally {
      running.delete(jobDir);
      enqueued.delete(jobDir);
    }
  }
  draining = false;
}
