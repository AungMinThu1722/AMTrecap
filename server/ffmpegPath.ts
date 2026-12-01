import { execFile } from "child_process";
import { promisify } from "util";
import fs from "fs";

const execFileAsync = promisify(execFile);

const FFMPEG_CANDIDATES = [
  "/data/data/com.termux/files/usr/bin/ffmpeg",
  "/usr/bin/ffmpeg",
  "/usr/local/bin/ffmpeg",
  "/opt/homebrew/bin/ffmpeg",
];

const FFPROBE_CANDIDATES = [
  "/data/data/com.termux/files/usr/bin/ffprobe",
  "/usr/bin/ffprobe",
  "/usr/local/bin/ffprobe",
  "/opt/homebrew/bin/ffprobe",
];

function resolveBinary(envVar: string | undefined, candidates: string[], fallback: string): string {
  const custom = envVar?.trim();
  if (custom && fs.existsSync(custom)) {
    return custom;
  }
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      return p;
    }
  }
  return custom || fallback;
}

export function getFfmpegBin(): string {
  return resolveBinary(process.env.FFMPEG_PATH, FFMPEG_CANDIDATES, "ffmpeg");
}

export function getFfprobeBin(): string {
  return resolveBinary(process.env.FFPROBE_PATH, FFPROBE_CANDIDATES, "ffprobe");
}

export const FFMPEG_INSTALL_HINT =
  "FFmpeg/ffprobe is missing in this Linux environment. Run `pkg install ffmpeg` (Termux) or `sudo apt update && sudo apt install -y ffmpeg` (Ubuntu/Debian), then restart the server.";

export function formatFfmpegError(err: unknown): Error {
  const msg = err instanceof Error ? err.message : String(err);
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  if (code === "ENOENT" || /spawn\s+(ffmpeg|ffprobe)\s+ENOENT/i.test(msg)) {
    return new Error(FFMPEG_INSTALL_HINT);
  }
  return err instanceof Error ? err : new Error(msg);
}

export async function checkFfmpegAvailable(): Promise<boolean> {
  try {
    await execFileAsync(getFfmpegBin(), ["-version"]);
    await execFileAsync(getFfprobeBin(), ["-version"]);
    return true;
  } catch {
    return false;
  }
}
