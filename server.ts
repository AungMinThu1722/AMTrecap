import express from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import dotenv from "dotenv";
import { createServer as createViteServer } from "vite";

import type { DialoguePart, StudioSettings, VideoJob } from "./server/types.ts";
import {
  AVAILABLE_VOICES,
  generateTtsAudio,
  getMediaInfo,
} from "./server/ttsEngine.ts";
import {
  checkFfmpegAvailable,
  FFMPEG_INSTALL_HINT,
} from "./server/ffmpegPath.ts";
import {
  buildTranslationPrompt,
  parseTranslatedScript,
  translatePartsWithGemini,
  TRANSLATE_CONTEXT_TAIL,
} from "./server/geminiService.ts";
import {
  isAssemblyConfigured,
  isGeminiConfigured,
  loadLocalEnvFiles,
} from "./server/envConfig.ts";
import { transcribeVideoWithAssemblyAI } from "./server/assemblyService.ts";
import {
  detectDialogueSplits,
  generateSampleChineseVideo,
  mergeRenderedClips,
  renderDubbedClip,
  resolveOutputSize,
  transcribePartsParallel,
} from "./server/videoProcessor.ts";
import { computeUnifiedSubtitleFontSize } from "./server/subtitleGen.ts";
import { listFonts } from "./server/fontRegistry.ts";
import {
  cleanupStalePreviewTmps,
  ensureBrowserPreview,
  previewPathFor,
  previewStatusFor,
} from "./server/previewTranscode.ts";

dotenv.config();
loadLocalEnvFiles();

const PORT = 3000;
const WORKSPACE_DIR = path.resolve(process.cwd(), "workspace");
fs.mkdirSync(WORKSPACE_DIR, { recursive: true });

const JOBS = new Map<string, VideoJob>();
// In-flight TTS generations per part: a client timeout + immediate retry must not
// open a second Edge TTS session for the same part (duplicate load invites throttling).
const ttsInflight = new Map<string, Promise<{ duration: number }>>();

function isValidJobId(id: string): boolean {
  return /^[a-f0-9]{8}$/.test(id);
}

function resolveConfinedPath(baseDir: string, ...segments: string[]): string {
  const base = path.resolve(baseDir);
  const resolved = path.resolve(base, ...segments);
  if (resolved !== base && !resolved.startsWith(base + path.sep)) {
    throw new Error("Invalid path boundary");
  }
  return resolved;
}

// BGM must play as one continuous track over the merged video: each clip
// starts the song at the cumulative duration of every earlier clip (wrapping
// once the track ends) instead of restarting it from 0:00 on each clip.
// Actual rendered durations (syncInfo) are preferred so the offsets match
// the real merged timeline exactly.
function clipDurationSec(part: DialoguePart): number {
  const actual = part.syncInfo?.finalDuration;
  if (typeof actual === "number" && actual > 0) return actual;
  return Math.max(0.5, part.end - part.start);
}

function computeBgmOffsetSec(job: VideoJob, part: DialoguePart): number {
  let offset = 0;
  for (const p of [...job.parts].sort((a, b) => a.id - b.id)) {
    if (p.id === part.id) break;
    offset += clipDurationSec(p);
  }
  return offset;
}

// One font size for the whole video: a readable size (relative to the frame,
// not the blur box) that every cue can be split to fit in two lines.
// Computed per render request (cheap: pure string math) so all clips — old
// and new — agree.
function computeJobSubtitleFontSize(job: VideoJob, settings: StudioSettings): number {
  // Fonts must be sized against the OUTPUT canvas, not the source: renders
  // that upscale (e.g. 478→720 on 9:16) or change aspect ratio would get
  // proportionally tiny/oversized subtitles otherwise.
  const { outW, outH } = resolveOutputSize(settings, job.width, job.height);
  const texts = job.parts.map((p) => p.translatedText || p.sourceText || "");
  return computeUnifiedSubtitleFontSize({
    texts,
    videoWidth: outW,
    videoHeight: outH,
    autoFontSize: settings.autoFontSize,
    manualFontSize: settings.manualFontSize,
  });
}

// ---- Auto-save / resume -------------------------------------------------
// Jobs live in memory for speed; every state change is mirrored to
// workspace/<jobId>/job.json (change-detected) so a server restart, app
// update, or page reload never loses split/transcript/translation work.
type PersistedJob = {
  version: number;
  filename: string;
  width: number;
  height: number;
  duration: number;
  logoFile: string | null;
  gifFile: string | null;
  bgmFile: string | null;
  mergedUrl: string | null;
  mergedDuration: number | null;
  parts: VideoJob["parts"];
};

const jobSnapshots = new Map<string, string>();

function serializeJobCore(job: VideoJob): Omit<PersistedJob, "version"> {
  return {
    filename: job.filename,
    width: job.width,
    height: job.height,
    duration: job.duration,
    logoFile: job.logoPath ? path.basename(job.logoPath) : null,
    gifFile: job.gifPath ? path.basename(job.gifPath) : null,
    bgmFile: job.bgmPath ? path.basename(job.bgmPath) : null,
    mergedUrl: job.mergedUrl ?? null,
    mergedDuration: job.mergedDuration ?? null,
    parts: job.parts,
  };
}

function persistJob(job: VideoJob): void {
  try {
    const core = serializeJobCore(job);
    const fingerprint = JSON.stringify(core);
    if (jobSnapshots.get(job.jobId) === fingerprint) return;
    fs.mkdirSync(job.jobDir, { recursive: true });
    const file = path.join(job.jobDir, "job.json");
    const tmp = file + ".tmp";
    fs.writeFileSync(
      tmp,
      JSON.stringify({ version: 1, savedAt: Date.now(), ...core }, null, 2)
    );
    fs.renameSync(tmp, file); // atomic swap so a crash never corrupts state
    jobSnapshots.set(job.jobId, fingerprint);
  } catch {
    // Persistence must never crash a running job.
  }
}

// Multer/busboy decodes form filenames as latin1, so UTF-8 names
// (Chinese titles) arrive as mojibake like "Ã¾Â°Ã©...". Detect that
// byte pattern and re-decode; ASCII / correctly-decoded names pass
// through untouched. Used for fresh uploads and for filenames loaded
// from job.json written by older server versions.
function fixFilenameEncoding(name: string): string {
  if (!/[\u00C2-\u00C5\u00E1-\u00E9][\u0080-\u00BF]/.test(name)) return name;
  try {
    const decoded = Buffer.from(name, "latin1").toString("utf8");
    return decoded.includes("\uFFFD") ? name : decoded;
  } catch {
    return name;
  }
}

function restorePersistedJobs(): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(WORKSPACE_DIR, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || !isValidJobId(entry.name)) continue;
    const jobDir = path.join(WORKSPACE_DIR, entry.name);
    const file = path.join(jobDir, "job.json");
    if (!fs.existsSync(file)) continue;
    try {
      const state = JSON.parse(fs.readFileSync(file, "utf8")) as PersistedJob;
      if (!Array.isArray(state.parts)) continue;
      const sourceFile = fs
        .readdirSync(jobDir)
        .find((f) => f.toLowerCase().startsWith("source."));
      if (!sourceFile) continue;
      const job: VideoJob = {
        jobId: entry.name,
        filename: fixFilenameEncoding(state.filename),
        videoPath: path.join(jobDir, sourceFile),
        jobDir,
        width: state.width,
        height: state.height,
        duration: state.duration,
        parts: state.parts,
        mergedUrl: state.mergedUrl ?? undefined,
        mergedDuration: state.mergedDuration ?? undefined,
      };
      if (state.logoFile) {
        const p = path.join(jobDir, state.logoFile);
        if (fs.existsSync(p)) job.logoPath = p;
      }
      if (state.gifFile) {
        const p = path.join(jobDir, state.gifFile);
        if (fs.existsSync(p)) job.gifPath = p;
      }
      if (state.bgmFile) {
        const p = path.join(jobDir, state.bgmFile);
        if (fs.existsSync(p)) job.bgmPath = p;
      }
      JOBS.set(entry.name, job);
      jobSnapshots.set(entry.name, JSON.stringify(serializeJobCore(job)));
      console.log(
        `[resume] restored job ${entry.name} (${job.filename}, ${state.parts.length} parts)`
      );
    } catch {
      // Skip unreadable/corrupt state files.
    }
  }
}

const upload = multer({
  dest: path.join(WORKSPACE_DIR, "_uploads"),
  limits: { fileSize: 1024 * 1024 * 1024 }, // 1 GB max
});

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "10mb" }));

  // Resume jobs saved to disk by a previous server run
  restorePersistedJobs();
  // Sources Chromium can't decode (e.g. HEVC) get a background H.264
  // preview so the in-app player works after a restart too
  for (const job of JOBS.values()) {
    cleanupStalePreviewTmps(job.jobDir);
    void ensureBrowserPreview(job.jobDir, job.videoPath);
  }
  // Auto-save: flush any in-memory job changes to job.json every 2s
  const saveTimer = setInterval(() => {
    for (const job of JOBS.values()) persistJob(job);
  }, 2000);
  saveTimer.unref();
  const flushAllJobs = () => {
    for (const job of JOBS.values()) persistJob(job);
  };
  process.on("SIGINT", () => {
    flushAllJobs();
    process.exit(0);
  });
  process.on("SIGTERM", () => {
    flushAllJobs();
    process.exit(0);
  });

  // Safe configuration check (never exposes secrets)
  app.get("/api/config-status", async (_req, res) => {
    const geminiConfigured = isGeminiConfigured();
    const assemblyConfigured = isAssemblyConfigured();
    const ffmpegAvailable = await checkFfmpegAvailable();
    res.json({
      geminiConfigured,
      assemblyConfigured,
      ffmpegAvailable,
      ffmpegHint: ffmpegAvailable ? undefined : FFMPEG_INSTALL_HINT,
    });
  });

  // Voices list
  // Available subtitle fonts: built-ins + files in server/fonts/
  app.get("/api/fonts", (_req, res) => {
    res.json(listFonts());
  });

  app.get("/api/voices", (_req, res) => {
    res.json({ voices: AVAILABLE_VOICES });
  });

  // Synthesize real voice sample
  app.post("/api/voices/sample", async (req, res) => {
    try {
      const voiceId = String(req.body?.voiceId || "it-IT-GiuseppeMultilingualNeural");
      const speed = Math.max(0.8, Math.min(1.4, Number(req.body?.speed || 1.0)));
      const voice = AVAILABLE_VOICES.find((v) => v.id === voiceId);
      if (!voice) {
        res.status(400).json({ error: "Unknown voice ID" });
        return;
      }

      const sampleDir = resolveConfinedPath(WORKSPACE_DIR, "_samples");
      fs.mkdirSync(sampleDir, { recursive: true });
      const wavPath = resolveConfinedPath(
        sampleDir,
        `sample_${crypto.randomUUID().slice(0, 8)}.wav`
      );

      await generateTtsAudio(voice.sampleText, voice.id, wavPath, speed);
      const audioBuf = fs.readFileSync(wavPath);
      fs.rmSync(wavPath, { force: true });

      res.setHeader("Content-Type", "audio/wav");
      res.send(audioBuf);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to synthesize sample";
      res.status(500).json({ error: msg });
    }
  });

  // Upload long-form video
  app.post("/api/upload", upload.single("file"), async (req, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: "No video file uploaded" });
        return;
      }
      const ext = path.extname(req.file.originalname).toLowerCase();
      const allowedExts = [".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v"];
      const safeExt = allowedExts.includes(ext) ? ext : ".mp4";

      const jobId = crypto.randomBytes(4).toString("hex");
      const jobDir = resolveConfinedPath(WORKSPACE_DIR, jobId);
      fs.mkdirSync(jobDir, { recursive: true });

      const videoPath = resolveConfinedPath(jobDir, `source${safeExt}`);
      fs.renameSync(req.file.path, videoPath);

      const info = await getMediaInfo(videoPath);
      const safeName = fixFilenameEncoding(path.basename(req.file.originalname));

      const job: VideoJob = {
        jobId,
        filename: safeName,
        videoPath,
        jobDir,
        width: info.width,
        height: info.height,
        duration: Number(info.duration.toFixed(2)),
        parts: [],
      };
      JOBS.set(jobId, job);
      // Kick a background H.264 preview if the source codec the browser
      // can't play (HEVC etc.) - non-blocking
      void ensureBrowserPreview(jobDir, videoPath);

      res.json({
        jobId,
        filename: job.filename,
        width: job.width,
        height: job.height,
        duration: job.duration,
        videoUrl: `/api/video/${jobId}`,
      });
    } catch (err) {
      if (req.file?.path) fs.rmSync(req.file.path, { force: true });
      const msg = err instanceof Error ? err.message : "Video upload failed";
      res.status(500).json({ error: msg });
    }
  });

  // Generate 1-click Chinese sample drama clip for immediate preview testing
  app.post("/api/sample-video", async (_req, res) => {
    try {
      const jobId = crypto.randomBytes(4).toString("hex");
      const jobDir = resolveConfinedPath(WORKSPACE_DIR, jobId);
      fs.mkdirSync(jobDir, { recursive: true });

      const videoPath = resolveConfinedPath(jobDir, "source.mp4");
      await generateSampleChineseVideo(videoPath);
      const info = await getMediaInfo(videoPath);

      const job: VideoJob = {
        jobId,
        filename: "chinese_drama_sample.mp4",
        videoPath,
        jobDir,
        width: info.width,
        height: info.height,
        duration: Number(info.duration.toFixed(2)),
        parts: [],
      };
      JOBS.set(jobId, job);

      res.json({
        jobId,
        filename: job.filename,
        width: job.width,
        height: job.height,
        duration: job.duration,
        videoUrl: `/api/video/${jobId}`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to generate sample video";
      res.status(500).json({ error: msg });
    }
  });

  // Restore a job's full state (info + parts) so the UI can resume after reload
  app.get("/api/job/:jobId", (req, res) => {
    const { jobId } = req.params;
    if (!isValidJobId(jobId)) {
      res.status(400).json({ error: "Invalid job ID" });
      return;
    }
    const job = JOBS.get(jobId);
    if (!job || !fs.existsSync(job.videoPath)) {
      res.status(404).json({ error: "Job not found" });
      return;
    }
    res.json({
      job: {
        jobId: job.jobId,
        filename: job.filename,
        width: job.width,
        height: job.height,
        duration: job.duration,
        videoUrl: `/api/video/${job.jobId}`,
        logoUrl: job.logoPath
          ? `/api/asset/${job.jobId}/logo?t=${Date.now()}`
          : null,
        gifUrl: job.gifPath
          ? `/api/asset/${job.jobId}/gif?t=${Date.now()}`
          : null,
        gifFilename: job.gifPath ? path.basename(job.gifPath) : null,
        bgmFilename: job.bgmPath ? path.basename(job.bgmPath) : null,
      },
      parts: job.parts,
      merged: job.mergedUrl
        ? {
            url: job.mergedUrl,
            duration: job.mergedDuration ?? 0,
            clipCount: job.parts.filter((p) => p.renderedUrl).length,
          }
        : null,
    });
  });

  // Delete a job and clean up all its workspace files (video, audio, rendered clips, merged MP4)
  app.delete("/api/job/:jobId", (req, res) => {
    try {
      const { jobId } = req.params;
      if (!isValidJobId(jobId)) {
        res.status(400).json({ error: "Invalid job ID" });
        return;
      }

      const job = JOBS.get(jobId);
      const jobDir = job?.jobDir || resolveConfinedPath(WORKSPACE_DIR, jobId);
      if (fs.existsSync(jobDir)) {
        fs.rmSync(jobDir, { recursive: true, force: true });
      }
      JOBS.delete(jobId);
      jobSnapshots.delete(jobId);

      res.json({ ok: true, deletedJobId: jobId });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to delete job workspace";
      res.status(500).json({ error: msg });
    }
  });

  // Wipe EVERYTHING for a fresh start (the Reset / Home button). Deletes all
  // jobs from memory plus every job workspace on disk so nothing is restored
  // on the next server start either. Only called explicitly by the user.
  app.delete("/api/jobs", (_req, res) => {
    try {
      const deleted: string[] = [];
      const failed: string[] = [];

      for (const jobId of [...JOBS.keys()]) {
        const job = JOBS.get(jobId)!;
        try {
          if (fs.existsSync(job.jobDir)) {
            fs.rmSync(job.jobDir, { recursive: true, force: true });
          }
          deleted.push(jobId);
        } catch {
          failed.push(jobId);
        }
        JOBS.delete(jobId);
        jobSnapshots.delete(jobId);
      }

      // Leftover job folders not in memory (e.g. restored-but-stale dirs)
      if (fs.existsSync(WORKSPACE_DIR)) {
        for (const entry of fs.readdirSync(WORKSPACE_DIR)) {
          if (entry === "_uploads" || !isValidJobId(entry)) continue;
          const p = path.join(WORKSPACE_DIR, entry);
          try {
            if (fs.statSync(p).isDirectory()) {
              fs.rmSync(p, { recursive: true, force: true });
              if (!deleted.includes(entry)) deleted.push(entry);
            }
          } catch {
            failed.push(entry);
          }
        }
      }

      // Orphaned upload temp files (nothing references them once jobs are gone)
      const uploadsDir = path.join(WORKSPACE_DIR, "_uploads");
      if (fs.existsSync(uploadsDir)) {
        for (const f of fs.readdirSync(uploadsDir)) {
          try {
            fs.rmSync(path.join(uploadsDir, f), { recursive: true, force: true });
          } catch {
            // in-flight upload handle; ignore
          }
        }
      }

      res.json({ ok: true, deleted, failed });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to reset workspace";
      res.status(500).json({ error: msg });
    }
  });

  // Upload optional channel logo or background music
  app.post(
    "/api/upload-asset/:jobId/:type",
    upload.single("file"),
    (req, res) => {
      try {
        const { jobId, type } = req.params;
        if (
          !isValidJobId(jobId) ||
          (type !== "logo" && type !== "bgm" && type !== "gif")
        ) {
          if (req.file?.path) fs.rmSync(req.file.path, { force: true });
          res.status(400).json({ error: "Invalid job or asset type" });
          return;
        }
        const job = JOBS.get(jobId);
        if (!job || !req.file) {
          if (req.file?.path) fs.rmSync(req.file.path, { force: true });
          res.status(404).json({ error: "Job or file not found" });
          return;
        }

        const defaultExt = type === "logo" ? ".png" : type === "gif" ? ".gif" : ".mp3";
        const ext = path.extname(req.file.originalname).toLowerCase() || defaultExt;
        const destPath = resolveConfinedPath(job.jobDir, `${type}${ext}`);
        fs.renameSync(req.file.path, destPath);

        if (type === "logo") {
          job.logoPath = destPath;
        } else if (type === "gif") {
          job.gifPath = destPath;
        } else {
          job.bgmPath = destPath;
        }

        res.json({
          ok: true,
          assetUrl: `/api/asset/${jobId}/${type}?t=${Date.now()}`,
          filename: path.basename(req.file.originalname),
        });
      } catch (err) {
        if (req.file?.path) fs.rmSync(req.file.path, { force: true });
        const msg = err instanceof Error ? err.message : "Asset upload failed";
        res.status(500).json({ error: msg });
      }
    }
  );

  // Stream uploaded source video. Prefer the browser-playable H.264
  // preview when the original codec (e.g. HEVC) can't play in <video>.
  app.get("/api/video/:jobId", (req, res) => {
    const { jobId } = req.params;
    if (!isValidJobId(jobId)) {
      res.status(400).json({ error: "Invalid job ID" });
      return;
    }
    const job = JOBS.get(jobId);
    if (!job || !fs.existsSync(job.videoPath)) {
      res.status(404).json({ error: "Video not found" });
      return;
    }
    const preview = previewPathFor(job.jobDir);
    const target = fs.existsSync(preview) ? preview : job.videoPath;
    res.sendFile(path.resolve(target));
  });

  // Progress for the frontend "preparing browser preview" overlay:
  // converting / ready / failed + elapsed seconds + tmp size written.
  app.get("/api/preview-status/:jobId", (req, res) => {
    const { jobId } = req.params;
    if (!isValidJobId(jobId)) {
      res.status(400).json({ error: "Invalid job ID" });
      return;
    }
    const job = JOBS.get(jobId);
    if (!job) {
      res.status(404).json({ error: "Job not found" });
      return;
    }
    res.json(previewStatusFor(job.jobDir));
  });

  // Stream logo asset
  app.get("/api/asset/:jobId/:type", (req, res) => {
    const { jobId, type } = req.params;
    if (!isValidJobId(jobId)) {
      res.status(400).json({ error: "Invalid job ID" });
      return;
    }
    const job = JOBS.get(jobId);
    const assetPath =
      type === "logo" ? job?.logoPath : type === "gif" ? job?.gifPath : job?.bgmPath;
    if (!job || !assetPath || !fs.existsSync(assetPath)) {
      res.status(404).json({ error: "Asset not found" });
      return;
    }
    res.sendFile(path.resolve(assetPath));
  });

  // Auto-detect silence cuts and split into dialogue parts
  app.post("/api/split/:jobId", async (req, res) => {
    try {
      const { jobId } = req.params;
      if (!isValidJobId(jobId)) {
        res.status(400).json({ error: "Invalid job ID" });
        return;
      }
      const job = JOBS.get(jobId);
      if (!job) {
        res.status(404).json({ error: "Job not found" });
        return;
      }

      const minSilence = Math.max(0.2, Math.min(5.0, Number(req.body?.minSilence ?? req.body?.minSilenceDuration ?? 0.5)));
      const maxDuration = Math.max(4.0, Math.min(20.0, Number(req.body?.maxDuration ?? 8.0)));
      const breathing = Math.max(0.1, Math.min(1.5, Number(req.body?.breathing ?? 0.25)));

      const parts = await detectDialogueSplits(
        job.videoPath,
        minSilence,
        maxDuration,
        breathing
      );
      job.parts = parts;
      res.json({ parts });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to split video";
      res.status(500).json({ error: msg });
    }
  });

  // Transcription via AssemblyAI (1-pass full audio) or Gemini parallel workers
  app.post("/api/transcribe/:jobId", async (req, res) => {
    try {
      const { jobId } = req.params;
      if (!isValidJobId(jobId)) {
        res.status(400).json({ error: "Invalid job ID" });
        return;
      }
      const job = JOBS.get(jobId);
      if (!job || job.parts.length === 0) {
        res.status(404).json({ error: "No dialogue parts found" });
        return;
      }

      const language = String(req.body?.language || "zh");
      const workers = Math.max(1, Math.min(4, Number(req.body?.workers || 3)));
      const requestedProvider = String(req.body?.provider || "auto").toLowerCase();
      const tmpWavDir = resolveConfinedPath(job.jobDir, "tmp_wav");

      const geminiConfigured = isGeminiConfigured();
      const assemblyConfigured = isAssemblyConfigured();

      if (requestedProvider === "auto" && !assemblyConfigured && !geminiConfigured) {
        res.status(400).json({
          error:
            "No transcription API key found. Add ASSEMBLYAI_API_KEY (or ASSEMBLY_API_KEY) for AssemblyAI, or GEMINI_API_KEY for Gemini, in your .env file.",
        });
        return;
      }

      if (requestedProvider === "assemblyai" && !assemblyConfigured) {
        res.status(400).json({
          error:
            "AssemblyAI API key is not set. Add ASSEMBLYAI_API_KEY (or ASSEMBLY_API_KEY) in your .env file.",
        });
        return;
      }

      if (requestedProvider === "gemini" && !geminiConfigured) {
        res.status(400).json({
          error:
            'GEMINI_API_KEY is not set. Add GEMINI_API_KEY in your .env file, or switch Engine to "AssemblyAI".',
        });
        return;
      }

      let providerUsed: "assemblyai" | "gemini";
      if (requestedProvider === "assemblyai") {
        providerUsed = "assemblyai";
      } else if (requestedProvider === "gemini") {
        providerUsed = "gemini";
      } else {
        providerUsed = assemblyConfigured ? "assemblyai" : "gemini";
      }

      const reqAbort = new AbortController();
      // Use res "close" (not req): in Node 24 req "close" fires as soon as the
      // request body is fully received, which instantly aborted transcription.
      // res "close" with !writableEnded only fires on real client disconnects.
      res.on("close", () => {
        if (!res.writableEnded) {
          reqAbort.abort();
        }
      });

      let results: Record<number, string>;
      if (providerUsed === "assemblyai") {
        try {
          results = await transcribeVideoWithAssemblyAI(
            job.parts,
            job.videoPath,
            tmpWavDir,
            language,
            reqAbort.signal
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const isAuthErr = /API key|401|403|Settings > Secrets/i.test(msg);
          // User cancel / client disconnect: report cancellation directly.
          // Falling through to Gemini here only burns calls on a
          // location-blocked provider and hides what really happened.
          const isCancelled =
            reqAbort.signal.aborted || /cancelled by user/i.test(msg);
          if (isCancelled) {
            res.status(499).json({ error: "Transcription cancelled." });
            return;
          }
          if (requestedProvider === "auto" && geminiConfigured && !isAuthErr) {
            const cause =
              err instanceof Error && err.cause
                ? ((err.cause as { code?: string; message?: string }).code ||
                    (err.cause as { message?: string }).message ||
                    "unknown")
                : null;
            console.warn(
              "[transcribe] AssemblyAI fallback to Gemini:",
              cause ? `${msg} (cause: ${cause})` : msg
            );
            providerUsed = "gemini";
            results = await transcribePartsParallel(
              job.parts,
              job.videoPath,
              tmpWavDir,
              language,
              workers
            );
          } else {
            throw err;
          }
        }
      } else {
        results = await transcribePartsParallel(
          job.parts,
          job.videoPath,
          tmpWavDir,
          language,
          workers
        );
      }

      for (const part of job.parts) {
        if (results[part.id] !== undefined) {
          part.sourceText = results[part.id];
          part.useOriginalSound =
            !part.sourceText.trim() || part.sourceText.includes("(No speech");
        }
      }

      res.json({ parts: job.parts, providerUsed });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Transcription failed";
      res.status(500).json({ error: msg });
    }
  });

  // Build Copy All (+AI) or batch-scoped prompt (?start=1&end=50)
  app.get("/api/copy-prompt/:jobId", (req, res) => {
    const { jobId } = req.params;
    if (!isValidJobId(jobId)) {
      res.status(400).json({ error: "Invalid job ID" });
      return;
    }
    const job = JOBS.get(jobId);
    if (!job) {
      res.status(404).json({ error: "Job not found" });
      return;
    }
    const startId = req.query.start ? Number(req.query.start) : null;
    const endId = req.query.end ? Number(req.query.end) : null;
    const hasRange =
      startId && endId && Number.isFinite(startId) && Number.isFinite(endId);
    const targetParts = hasRange
      ? job.parts.filter((p) => p.id >= startId! && p.id <= endId!)
      : job.parts;
    // Preceding dialogue as context so Gemini/ChatGPT knows the story and
    // gets pronouns right, even when copying a mid-movie range manually.
    const contextParts = hasRange
      ? job.parts.filter((p) => p.id < startId!).slice(-TRANSLATE_CONTEXT_TAIL)
      : [];
    res.json({ prompt: buildTranslationPrompt(targetParts, contextParts) });
  });

  // Parse Paste All translated script
  app.post("/api/paste-translation/:jobId", (req, res) => {
    const { jobId } = req.params;
    if (!isValidJobId(jobId)) {
      res.status(400).json({ error: "Invalid job ID" });
      return;
    }
    const job = JOBS.get(jobId);
    if (!job) {
      res.status(404).json({ error: "Job not found" });
      return;
    }

    const rawText = String(req.body?.rawText || "");
    const parsed = parseTranslatedScript(rawText);
    let matchedCount = 0;

    for (const part of job.parts) {
      if (parsed[part.id]) {
        if (part.translatedText !== parsed[part.id]) {
          part.translatedText = parsed[part.id];
          part.ttsUrl = null;
          part.ttsDuration = undefined;
          part.ttsCacheKey = undefined;
        }
        matchedCount++;
      }
    }

    if (matchedCount === 0) {
      res.status(400).json({
        error: "Could not find any [Part 1], [Part 2]... headers in the pasted text.",
      });
      return;
    }

    res.json({ parts: job.parts, matchedCount });
  });

  // Server-side Auto-Translate via Gemini 4 Hydrogen
  app.post("/api/translate-gemini/:jobId", async (req, res) => {
    try {
      const { jobId } = req.params;
      if (!isValidJobId(jobId)) {
        res.status(400).json({ error: "Invalid job ID" });
        return;
      }
      const job = JOBS.get(jobId);
      if (!job || job.parts.length === 0) {
        res.status(404).json({ error: "No dialogue parts found" });
        return;
      }

      if (!isGeminiConfigured()) {
        res.status(400).json({
          error:
            'Auto-Translate (Myanmar) requires GEMINI_API_KEY in .env (AssemblyAI only handles audio transcription). Use "Copy All (+AI)" and "Paste All" instead, or add GEMINI_API_KEY.',
        });
        return;
      }

      const partIds = Array.isArray(req.body?.partIds)
        ? new Set(req.body.partIds.map(Number))
        : null;
      const targetParts = partIds
        ? job.parts.filter((p) => partIds.has(p.id))
        : job.parts;

      // Give Gemini the preceding dialogue (story + speaker gender) so
      // pronouns like ကျွန်တော်/ကျွန်မ stay correct across the batch.
      const firstId = targetParts[0]?.id;
      const contextParts =
        typeof firstId === "number"
          ? job.parts
              .filter((p) => p.id < firstId)
              .slice(-TRANSLATE_CONTEXT_TAIL)
          : [];

      const { parsed } = await translatePartsWithGemini(targetParts, contextParts);
      // Apply only to the requested parts: context lines must never
      // overwrite real translations if the model echoes them back.
      const targetIds = new Set(targetParts.map((p) => p.id));
      for (const part of job.parts) {
        if (targetIds.has(part.id) && parsed[part.id]) {
          part.translatedText = parsed[part.id];
          part.useOriginalSound = false;
        }
      }
      res.json({ parts: job.parts });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Translation failed";
      res.status(500).json({ error: msg });
    }
  });

  // Update a single part's script text or Original Sound toggle
  app.post("/api/update-part/:jobId/:partId", (req, res) => {
    const { jobId, partId } = req.params;
    if (!isValidJobId(jobId)) {
      res.status(400).json({ error: "Invalid job ID" });
      return;
    }
    const job = JOBS.get(jobId);
    const idNum = Number(partId);
    const part = job?.parts.find((p) => p.id === idNum);
    if (!part) {
      res.status(404).json({ error: "Part not found" });
      return;
    }
    if (typeof req.body?.sourceText === "string") {
      part.sourceText = req.body.sourceText;
    }
    if (typeof req.body?.translatedText === "string") {
      part.translatedText = req.body.translatedText;
    }
    if (typeof req.body?.useOriginalSound === "boolean") {
      part.useOriginalSound = req.body.useOriginalSound;
    }
    if (req.body?.videoSpeed === null) {
      part.videoSpeed = null;
    } else if (typeof req.body?.videoSpeed === "number" && Number.isFinite(req.body.videoSpeed)) {
      part.videoSpeed = Math.max(0.35, Math.min(2.5, Number(req.body.videoSpeed.toFixed(2))));
    }
    res.json({ part });
  });

  // Generate Edge TTS audio for a single part (before rendering)
  app.post("/api/tts-part/:jobId/:partId", async (req, res) => {
    try {
      const { jobId, partId } = req.params;
      if (!isValidJobId(jobId)) {
        res.status(400).json({ error: "Invalid job ID" });
        return;
      }
      const job = JOBS.get(jobId);
      const idNum = Number(partId);
      const part = job?.parts.find((p) => p.id === idNum);
      if (!job || !part) {
        res.status(404).json({ error: "Part not found" });
        return;
      }

      if (typeof req.body?.sourceText === "string") {
        part.sourceText = req.body.sourceText;
      }
      if (typeof req.body?.translatedText === "string") {
        part.translatedText = req.body.translatedText;
      }
      if (typeof req.body?.useOriginalSound === "boolean") {
        part.useOriginalSound = req.body.useOriginalSound;
      }

      const textToSpeak = (part.translatedText || part.sourceText || "").trim();
      if (part.useOriginalSound || !textToSpeak || textToSpeak.includes("(No speech")) {
        res.status(400).json({
          error: `Part #${idNum} is set to Original Sound / no speech and is skipped in voiceover.`,
        });
        return;
      }

      const voice = String(req.body?.voice || "it-IT-GiuseppeMultilingualNeural");
      const speed = Math.max(0.8, Math.min(1.4, Number(req.body?.speed || 1.0)));
      const force = Boolean(req.body?.force);

      const rendersDir = resolveConfinedPath(job.jobDir, "renders");
      fs.mkdirSync(rendersDir, { recursive: true });
      const wavPath = resolveConfinedPath(rendersDir, `tts_part_${idNum}.wav`);
      const expectedKey = `${voice}|${speed}|${textToSpeak}`;

      if (
        !force &&
        part.ttsCacheKey === expectedKey &&
        fs.existsSync(wavPath) &&
        (part.ttsDuration ?? 0) > 0
      ) {
        if (!part.ttsUrl) {
          part.ttsUrl = `/api/tts-audio/${jobId}/${idNum}?t=${Date.now()}`;
        }
        res.json({ part });
        return;
      }

      // Join an already-running generation for this part instead of stacking a
      // second Edge TTS session on top of it (retry-after-timeout scenario).
      const inflightKey = `${jobId}:${idNum}:${expectedKey}`;
      let pendingGen = ttsInflight.get(inflightKey);
      if (!pendingGen) {
        pendingGen = generateTtsAudio(textToSpeak, voice, wavPath, speed);
        ttsInflight.set(inflightKey, pendingGen);
        pendingGen
          .catch(() => undefined)
          .finally(() => ttsInflight.delete(inflightKey));
      }
      const { duration } = await pendingGen;
      part.ttsDuration = Number(duration.toFixed(2));
      part.ttsCacheKey = expectedKey;
      part.ttsUrl = `/api/tts-audio/${jobId}/${idNum}?t=${Date.now()}`;

      res.json({ part });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Edge TTS generation failed";
      console.warn(
        `[tts] part ${req.params.jobId}/${req.params.partId} FAILED after retries: ${msg} (voice=${req.body?.voice ?? "?"}, speed=${req.body?.speed ?? "?"})`
      );
      res.status(500).json({ error: msg });
    }
  });

  // Stream generated Edge TTS WAV for a part
  app.get("/api/tts-audio/:jobId/:partId", (req, res) => {
    const { jobId, partId } = req.params;
    const idNum = Number(partId);
    if (!isValidJobId(jobId) || !Number.isInteger(idNum) || idNum <= 0) {
      res.status(400).json({ error: "Invalid request" });
      return;
    }
    const job = JOBS.get(jobId);
    if (!job) {
      res.status(404).json({ error: "Job not found" });
      return;
    }
    const wavPath = resolveConfinedPath(job.jobDir, "renders", `tts_part_${idNum}.wav`);
    if (!fs.existsSync(wavPath)) {
      res.status(404).json({ error: "Edge TTS audio not generated yet" });
      return;
    }
    res.sendFile(wavPath);
  });

  // Render a single clip with Edge TTS + Audio-Video Auto-Sync + Blur + Auto-Scale Subtitle
  app.post("/api/render-part/:jobId/:partId", async (req, res) => {
    try {
      const { jobId, partId } = req.params;
      if (!isValidJobId(jobId)) {
        res.status(400).json({ error: "Invalid job ID" });
        return;
      }
      const job = JOBS.get(jobId);
      const idNum = Number(partId);
      const part = job?.parts.find((p) => p.id === idNum);
      if (!job || !part) {
        res.status(404).json({ error: "Part not found" });
        return;
      }

      if (typeof req.body?.sourceText === "string") {
        part.sourceText = req.body.sourceText;
      }
      if (typeof req.body?.translatedText === "string") {
        part.translatedText = req.body.translatedText;
      }
      if (typeof req.body?.useOriginalSound === "boolean") {
        part.useOriginalSound = req.body.useOriginalSound;
      }
      if (req.body?.videoSpeed === null) {
        part.videoSpeed = null;
      } else if (typeof req.body?.videoSpeed === "number" && Number.isFinite(req.body.videoSpeed)) {
        part.videoSpeed = Math.max(0.35, Math.min(2.5, Number(req.body.videoSpeed.toFixed(2))));
      }

      const settings = req.body?.settings as StudioSettings;
      if (!settings) {
        res.status(400).json({ error: "Missing studio settings" });
        return;
      }

      const rendersDir = resolveConfinedPath(job.jobDir, "renders");
      const bgmOffsetSec = job.bgmPath ? computeBgmOffsetSec(job, part) : 0;
      if (bgmOffsetSec > 0) {
        console.log(
          `[render] job=${jobId} part #${part.id}: BGM resumes at ${bgmOffsetSec.toFixed(1)}s`
        );
      }
      const subtitleFontSize = settings.enableSubtitles
        ? computeJobSubtitleFontSize(job, settings)
        : undefined;
      const { syncInfo } = await renderDubbedClip(
        job.videoPath,
        part,
        rendersDir,
        settings,
        job.width,
        job.height,
        job.logoPath,
        job.bgmPath,
        bgmOffsetSec,
        subtitleFontSize,
        job.gifPath
      );

      part.syncInfo = syncInfo;
      if (part.ttsDuration && part.ttsDuration > 0 && !part.ttsUrl) {
        part.ttsUrl = `/api/tts-audio/${jobId}/${idNum}?t=${Date.now()}`;
      }
      part.renderedUrl = `/api/download/${jobId}/${idNum}?t=${Date.now()}`;
      res.json({ part });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Clip render failed";
      res.status(500).json({ error: msg });
    }
  });

  // Stream or download rendered clip
  app.get("/api/download/:jobId/:partId", (req, res) => {
    const { jobId, partId } = req.params;
    const idNum = Number(partId);
    if (!isValidJobId(jobId) || !Number.isInteger(idNum) || idNum <= 0) {
      res.status(400).json({ error: "Invalid request" });
      return;
    }
    const job = JOBS.get(jobId);
    if (!job) {
      res.status(404).json({ error: "Job not found" });
      return;
    }

    const filePath = resolveConfinedPath(
      job.jobDir,
      "renders",
      `rendered_part_${idNum}.mp4`
    );
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: "Rendered clip not found" });
      return;
    }

    if (req.query.download === "1") {
      res.download(filePath, `amtrecap_part_${idNum}.mp4`);
    } else {
      res.sendFile(filePath);
    }
  });

  // Manually merge all rendered clips into a single full MP4
  app.post("/api/merge-all/:jobId", async (req, res) => {
    try {
      const { jobId } = req.params;
      if (!isValidJobId(jobId)) {
        res.status(400).json({ error: "Invalid job ID" });
        return;
      }
      const job = JOBS.get(jobId);
      if (!job || job.parts.length === 0) {
        res.status(404).json({ error: "No dialogue parts found" });
        return;
      }

      const rendersDir = resolveConfinedPath(job.jobDir, "renders");
      const sortedParts = [...job.parts].sort((a, b) => a.id - b.id);
      const clipPaths: string[] = [];

      for (const p of sortedParts) {
        const clipPath = resolveConfinedPath(rendersDir, `rendered_part_${p.id}.mp4`);
        if (fs.existsSync(clipPath)) {
          clipPaths.push(clipPath);
        }
      }

      if (clipPaths.length === 0) {
        res.status(400).json({
          error: "No rendered clips available yet. Render your clips first before merging.",
        });
        return;
      }

      const { duration, clipCount } = await mergeRenderedClips(clipPaths, rendersDir);
      const mergedUrl = `/api/download-merged/${jobId}?t=${Date.now()}`;
      job.mergedUrl = mergedUrl;
      job.mergedDuration = duration;
      console.log(`[merge] job=${jobId} done: ${clipCount} clips → ${duration}s`);

      res.json({ mergedUrl, duration, clipCount });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to merge clips";
      console.error(`[merge] job=${req.params.jobId} FAILED:`, msg);
      res.status(500).json({ error: msg });
    }
  });

  // Stream or download merged full MP4
  app.get("/api/download-merged/:jobId", (req, res) => {
    const { jobId } = req.params;
    if (!isValidJobId(jobId)) {
      res.status(400).json({ error: "Invalid request" });
      return;
    }
    const job = JOBS.get(jobId);
    if (!job) {
      res.status(404).json({ error: "Job not found" });
      return;
    }

    const filePath = resolveConfinedPath(job.jobDir, "renders", "merged_full.mp4");
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: "Merged video not found" });
      return;
    }

    if (req.query.download === "1") {
      res.download(filePath, "amtrecap_merged_full.mp4");
    } else {
      res.sendFile(filePath);
    }
  });

  // Vite dev middleware or static dist serving
  if (process.env.NODE_ENV === "production") {
    const distDir = path.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.get("/{*path}", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`AMTrecap Studio running at http://0.0.0.0:${PORT}`);
  });
}

startServer();
