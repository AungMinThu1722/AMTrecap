import { execFile } from "child_process";
import { promisify } from "util";
import fs from "fs";
import path from "path";
import { getMediaInfo, generateTtsAudio } from "./ttsEngine.ts";
import { createAssSubtitle, createWatermarkAss } from "./subtitleGen.ts";
import { getFontsDir } from "./fontRegistry.ts";
import { transcribeAudioChunk } from "./geminiService.ts";
import { formatFfmpegError, getFfmpegBin, getFfprobeBin } from "./ffmpegPath.ts";
import type { AspectRatioKey, DialoguePart, OutputResolution, StudioSettings } from "./types.ts";

const execFileAsync = promisify(execFile);

const RESOLUTION_SHORT_SIDE: Record<OutputResolution, number> = {
  "480p": 480,
  "720p": 720,
  "1080p": 1080,
};

const ASPECT_RATIO_FRAC: Record<Exclude<AspectRatioKey, "original">, [number, number]> = {
  "9:16": [9, 16],
  "3:4": [3, 4],
  "16:9": [16, 9],
  "1:1": [1, 1],
  "4:5": [4, 5],
};

function ensureEven(n: number): number {
  const r = Math.round(n);
  return r % 2 === 0 ? r : r + 1;
}

/**
 * boxblur string for a box of w×h: the radius is capped by the plane size
 * (r < min(w,h)/2) and chroma planes are half-size, so a single large radius
 * is rejected by ffmpeg ("Invalid chroma_param radius value 17, must be
 * >= 0 and < 15"). Clamp per plane and always spell out the chroma radius.
 */
function boxBlurArgs(w: number, h: number, strength: number, power = 2): string {
  const short = Math.max(2, Math.min(w, h));
  const luma = Math.max(1, Math.min(Math.round(strength), Math.floor(short / 2) - 1));
  const chroma = Math.max(1, Math.min(luma, Math.floor(short / 4) - 1));
  return `boxblur=${luma}:${power}:${chroma}:${power}`;
}

/**
 * Final output canvas for the current settings (aspect ratio + resolution).
 * Shared with server-side subtitle sizing: fonts MUST be computed against this
 * size, not the source size, or renders that upscale (e.g. 478→720 on 9:16)
 * get proportionally tiny subtitles.
 */
export function resolveOutputSize(
  settings: StudioSettings,
  sourceWidth: number,
  sourceHeight: number
): { outW: number; outH: number } {
  const targetShort = RESOLUTION_SHORT_SIDE[settings.resolution || "1080p"] || 1080;
  let outW = ensureEven(sourceWidth);
  let outH = ensureEven(sourceHeight);
  if (settings.aspectRatio !== "original") {
    const [rw, rh] = ASPECT_RATIO_FRAC[settings.aspectRatio];
    if (rw <= rh) {
      outW = ensureEven(targetShort);
      outH = ensureEven((targetShort * rh) / rw);
    } else {
      outH = ensureEven(targetShort);
      outW = ensureEven((targetShort * rw) / rh);
    }
  } else {
    const minSrc = Math.max(1, Math.min(sourceWidth, sourceHeight));
    if (minSrc > targetShort) {
      const ratio = targetShort / minSrc;
      outW = ensureEven(sourceWidth * ratio);
      outH = ensureEven(sourceHeight * ratio);
    }
  }
  return { outW, outH };
}

async function runVocalSilenceDetect(
  videoPath: string,
  noiseDb: number,
  minSilence: number,
  ss?: number,
  dur?: number
): Promise<Array<[number, number]>> {
  const args: string[] = [];
  if (ss !== undefined && dur !== undefined) {
    args.push("-ss", String(ss), "-t", String(dur));
  }
  args.push(
    "-i",
    videoPath,
    "-vn",
    "-af",
    `highpass=f=300,lowpass=f=3200,silencedetect=noise=${noiseDb}dB:d=${minSilence}`,
    "-f",
    "null",
    "-"
  );

  let stderr = "";
  try {
    const res = await execFileAsync(getFfmpegBin(), args, { maxBuffer: 10 * 1024 * 1024 });
    stderr = res.stderr;
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === "ENOENT") throw formatFfmpegError(err);
    const e = err as { stderr?: string };
    stderr = e?.stderr || "";
  }

  const silences: Array<[number, number]> = [];
  let currentStart: number | null = null;
  const offset = ss ?? 0;

  for (const line of stderr.split(/\r?\n/)) {
    const mStart = line.match(/silence_start:\s*([0-9.]+)/);
    const mEnd = line.match(/silence_end:\s*([0-9.]+)/);
    if (mStart) {
      currentStart = offset + Number(mStart[1]);
    } else if (mEnd && currentStart !== null) {
      silences.push([currentStart, offset + Number(mEnd[1])]);
      currentStart = null;
    }
  }
  if (currentStart !== null && dur !== undefined) {
    silences.push([currentStart, offset + dur]);
  }
  return silences;
}

async function getVocalBandMeanDb(videoPath: string): Promise<number> {
  let stderr = "";
  try {
    const res = await execFileAsync(
      getFfmpegBin(),
      [
        "-i",
        videoPath,
        "-vn",
        "-af",
        "highpass=f=300,lowpass=f=3200,volumedetect",
        "-f",
        "null",
        "-",
      ],
      { maxBuffer: 10 * 1024 * 1024 }
    );
    stderr = res.stderr;
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === "ENOENT") throw formatFfmpegError(err);
    const e = err as { stderr?: string };
    stderr = e?.stderr || "";
  }
  const m = stderr.match(/mean_volume:\s*(-?[0-9.]+)\s*dB/);
  return m ? Number(m[1]) : -25;
}

function sliceEvenly(start: number, end: number, maxDur: number): Array<[number, number]> {
  const len = end - start;
  if (len <= maxDur * 1.18) {
    return [[start, end]];
  }
  const count = Math.max(2, Math.ceil(len / maxDur));
  const step = len / count;
  const out: Array<[number, number]> = [];
  for (let i = 0; i < count; i++) {
    const s = start + i * step;
    const e = i === count - 1 ? end : start + (i + 1) * step;
    out.push([s, e]);
  }
  return out;
}

export async function detectDialogueSplits(
  videoPath: string,
  minSilence = 0.5,
  maxChunkDuration = 8.0,
  breathing = 0.25
): Promise<DialoguePart[]> {
  const { duration: totalDur } = await getMediaInfo(videoPath);
  if (totalDur <= 0) {
    return [];
  }

  const meanVocalDb = await getVocalBandMeanDb(videoPath);
  const primaryNoiseDb = Math.max(-38, Math.min(-18, Math.round(meanVocalDb - 4)));
  const silences = await runVocalSilenceDetect(videoPath, primaryNoiseDb, minSilence);

  // Build initial speech intervals between primary pauses
  const rawSegments: Array<[number, number]> = [];
  let cursor = 0;

  for (const [sStart, sEnd] of silences) {
    const gap = Math.max(0, sEnd - sStart);
    const pad = Math.min(breathing, gap * 0.4);
    const segEnd = Math.min(totalDur, sStart + pad);
    if (segEnd - cursor >= 1.2) {
      rawSegments.push([cursor, segEnd]);
    }
    cursor = Math.max(cursor, sEnd - pad);
  }

  if (totalDur - cursor >= 1.2) {
    rawSegments.push([cursor, totalDur]);
  }
  if (rawSegments.length === 0) {
    rawSegments.push([0, totalDur]);
  }

  // Subdivide any long segment (> maxChunkDuration * 1.18) using micro-pauses first, then balanced cuts
  const refinedSegments: Array<[number, number]> = [];
  const microNoiseDb = Math.max(-34, Math.min(-15, primaryNoiseDb + 4));

  for (const [segStart, segEnd] of rawSegments) {
    const segDur = segEnd - segStart;
    if (segDur <= maxChunkDuration * 1.18) {
      refinedSegments.push([segStart, segEnd]);
      continue;
    }

    const microSilences = await runVocalSilenceDetect(
      videoPath,
      microNoiseDb,
      0.18,
      segStart,
      segDur
    );

    const cutPoints: number[] = [];
    for (const [ms, me] of microSilences) {
      const mid = (ms + me) / 2;
      if (mid > segStart + 2.0 && mid < segEnd - 2.0) {
        cutPoints.push(mid);
      }
    }

    let subStart = segStart;
    while (segEnd - subStart > maxChunkDuration * 1.18) {
      // Pick the micro-pause cut closest to maxChunkDuration * 0.85 within [3.0 .. maxChunkDuration]
      const ideal = subStart + maxChunkDuration * 0.85;
      const candidates = cutPoints.filter(
        (cp) => cp >= subStart + 3.0 && cp <= subStart + maxChunkDuration * 1.15
      );
      if (candidates.length > 0) {
        candidates.sort((a, b) => Math.abs(a - ideal) - Math.abs(b - ideal));
        const chosen = candidates[0];
        refinedSegments.push([subStart, chosen]);
        subStart = chosen;
      } else {
        // No micro-pause before next cut or end: find next cutPoint if any, else end
        const nextCut = cutPoints.find((cp) => cp > subStart + maxChunkDuration * 1.15);
        const spanEnd = nextCut ?? segEnd;
        const sliced = sliceEvenly(subStart, spanEnd, maxChunkDuration);
        for (const piece of sliced) {
          refinedSegments.push(piece);
        }
        subStart = spanEnd;
      }
    }
    if (segEnd - subStart >= 0.8) {
      refinedSegments.push([subStart, segEnd]);
    }
  }

  // Merge tiny trailing slivers (< 1.8s) into previous segment when reasonable
  const finalSegments: Array<[number, number]> = [];
  for (const [s, e] of refinedSegments) {
    if (
      finalSegments.length > 0 &&
      e - s < 1.8 &&
      e - finalSegments[finalSegments.length - 1][0] <= maxChunkDuration * 1.4
    ) {
      finalSegments[finalSegments.length - 1][1] = e;
    } else if (e - s >= 0.8) {
      finalSegments.push([s, e]);
    }
  }

  return finalSegments.map(([s, e], idx) => ({
    id: idx + 1,
    start: Number(s.toFixed(2)),
    end: Number(e.toFixed(2)),
    duration: Number((e - s).toFixed(2)),
    sourceText: "",
    translatedText: "",
    ttsUrl: null,
    renderedUrl: null,
  }));
}

export async function transcribePartsParallel(
  parts: DialoguePart[],
  videoPath: string,
  workDir: string,
  language: string,
  workers: number
): Promise<Record<number, string>> {
  fs.mkdirSync(workDir, { recursive: true });
  const maxWorkers = Math.max(1, Math.min(4, workers));
  const results: Record<number, string> = {};
  const queue = [...parts];
  const failedParts: DialoguePart[] = [];
  let fatalAuthError: Error | null = null;
  let lastTransientError: Error | null = null;
  let successCount = 0;

  async function processSinglePart(part: DialoguePart): Promise<void> {
    const mp3Path = path.join(workDir, `chunk_${part.id}.mp3`);
    const dur = Math.max(0.4, part.end - part.start);
    try {
      try {
        await execFileAsync(getFfmpegBin(), [
          "-y",
          "-ss",
          String(part.start),
          "-t",
          String(dur),
          "-i",
          videoPath,
          "-vn",
          "-acodec",
          "libmp3lame",
          "-ar",
          "16000",
          "-ac",
          "1",
          "-b:a",
          "64k",
          mp3Path,
        ]);
      } catch (ffErr) {
        throw formatFfmpegError(ffErr);
      }
      const text = await transcribeAudioChunk(mp3Path, language, "audio/mp3");
      results[part.id] = text;
      successCount++;
    } finally {
      fs.rmSync(mp3Path, { force: true });
    }
  }

  async function workerLoop() {
    while (queue.length > 0 && !fatalAuthError) {
      const part = queue.shift();
      if (!part) break;
      try {
        await processSinglePart(part);
      } catch (err) {
        const errorObj = err instanceof Error ? err : new Error(String(err));
        if (/GEMINI_API_KEY|API key|Settings > Secrets/i.test(errorObj.message)) {
          fatalAuthError = errorObj;
        } else {
          lastTransientError = errorObj;
          failedParts.push(part);
        }
      }
    }
  }

  await Promise.all(Array.from({ length: maxWorkers }, () => workerLoop()));

  if (fatalAuthError) {
    throw fatalAuthError;
  }

  // Up to 2 sequential retry passes for any parts that hit transient 503/rate-limit errors
  let remaining = failedParts;
  for (let pass = 0; pass < 2 && remaining.length > 0; pass++) {
    const nextRemaining: DialoguePart[] = [];
    for (const part of remaining) {
      try {
        await new Promise((r) => setTimeout(r, 1000 * (pass + 1)));
        await processSinglePart(part);
      } catch (err) {
        lastTransientError = err instanceof Error ? err : new Error(String(err));
        nextRemaining.push(part);
      }
    }
    remaining = nextRemaining;
  }

  for (const part of remaining) {
    console.warn(`Failed transcribing part ${part.id}:`, lastTransientError?.message || "Unknown error");
    results[part.id] = "";
  }

  if (lastTransientError && successCount === 0) {
    throw lastTransientError;
  }

  return results;
}

// Cached BGM durations (keyed by path + mtime) so per-clip offset math
// never re-probes the same uploaded track for every one of hundreds of clips.
const bgmDurationCache = new Map<string, number>();

// Color grading presets (ffmpeg filter chains). Ids mirror COLOR_PRESETS in
// src/types/studio.ts. Applied to the footage before logo/subtitles/border so
// overlays stay clean; partial intensity blends graded vs original via `blend`.
const COLOR_GRADE_PRESETS: Record<string, string> = {
  vintage: "curves=r='0/0.06 1/0.94':g='0/0.04 1/0.93':b='0/0.11 1/0.86',eq=saturation=0.82:gamma=1.03",
  warm: "colorbalance=rs=0.07:rm=0.05:rh=0.03:bs=-0.07:bm=-0.05,eq=saturation=1.12",
  cool: "colorbalance=rs=-0.05:rm=-0.03:bs=0.07:bm=0.05,eq=saturation=1.05:brightness=0.01",
  punchy: "eq=saturation=1.2,curves=all='0/0 0.25/0.19 0.75/0.83 1/1'",
  matte: "curves=all='0/0.07 1/0.92',eq=saturation=0.88:contrast=0.95,colorbalance=bs=0.04:bm=0.03",
  mono: "hue=s=0,eq=contrast=1.08",
};

async function getBgmDuration(bgmFile: string): Promise<number> {
  try {
    const key = `${bgmFile}|${fs.statSync(bgmFile).mtimeMs}`;
    const cached = bgmDurationCache.get(key);
    if (cached !== undefined) return cached;
    const { duration } = await getMediaInfo(bgmFile);
    if (duration > 0) {
      bgmDurationCache.set(key, duration);
      return duration;
    }
    return 0;
  } catch {
    return 0;
  }
}

export async function renderDubbedClip(
  videoPath: string,
  part: DialoguePart,
  rendersDir: string,
  settings: StudioSettings,
  sourceWidth: number,
  sourceHeight: number,
  logoPath?: string,
  bgmPath?: string,
  bgmOffsetSec = 0,
  /** Job-wide unified subtitle size so every clip uses the same font size. */
  subtitleFontSize?: number,
  /** Animated GIF overlay (e.g. subscribe button), independent of the logo. */
  gifPath?: string
): Promise<{
  outputPath: string;
  syncInfo: DialoguePart["syncInfo"];
}> {
  fs.mkdirSync(rendersDir, { recursive: true });
  const partId = part.id;
  const clipDur = Math.max(0.5, part.end - part.start);

  const ttsCached = path.join(rendersDir, `tts_part_${partId}.wav`);
  const ttsRaw = path.join(rendersDir, `tts_raw_${partId}.wav`);
  const ttsAdj = path.join(rendersDir, `tts_adj_${partId}.wav`);
  const subAss = path.join(rendersDir, `sub_${partId}.ass`);
  const wmAss = path.join(rendersDir, `wm_${partId}.ass`);
  const outMp4 = path.join(rendersDir, `rendered_part_${partId}.mp4`);

  const ttsText = (part.translatedText || part.sourceText || "").trim();
  const hasSpeech =
    !part.useOriginalSound &&
    Boolean(ttsText) &&
    !ttsText.includes("(No speech");
  const expectedKey = `${settings.voice}|${settings.speechSpeed}|${ttsText}`;

  let ttsDur = 0;
  if (hasSpeech) {
    if (
      part.ttsCacheKey === expectedKey &&
      fs.existsSync(ttsCached) &&
      (part.ttsDuration ?? 0) > 0
    ) {
      fs.copyFileSync(ttsCached, ttsRaw);
      ttsDur = part.ttsDuration!;
    } else {
      const res = await generateTtsAudio(
        ttsText,
        settings.voice,
        ttsRaw,
        settings.speechSpeed
      );
      ttsDur = res.duration;
      fs.copyFileSync(ttsRaw, ttsCached);
      part.ttsCacheKey = expectedKey;
      part.ttsDuration = Number(ttsDur.toFixed(2));
    }
  }

  // Calculate Freeze Frame checkpoints early so Auto-Sync accounts for freeze pause time
  const freezeEnabled = Boolean(settings.enableFreezeFrame);
  const freezeInterval = Math.max(2.0, Number(settings.freezeInterval || 6));
  const freezeDuration = Math.max(0.5, Math.min(4.0, Number(settings.freezeDuration || 1)));
  const zoomDelta = Math.max(0.02, Math.min(0.6, (settings.zoomPower || 1.25) - 1));

  const rawFreezeOffsets: number[] = [];
  if (freezeEnabled) {
    // 1. Global timeline checkpoints (k * interval) that fall inside [part.start, part.end]
    const firstK = Math.max(1, Math.ceil((part.start + 0.25) / freezeInterval));
    for (let k = firstK; rawFreezeOffsets.length < 8; k++) {
      const globalT = k * freezeInterval;
      if (globalT > part.end - 0.2) break;
      const offset = globalT - part.start;
      if (offset >= 0.25) {
        rawFreezeOffsets.push(offset);
      }
    }

    // 2. Long standalone clip fallback (if no global multiple landed cleanly inside)
    if (rawFreezeOffsets.length === 0 && clipDur >= freezeInterval + 0.35) {
      for (let t = freezeInterval; t <= clipDur - 0.2 && rawFreezeOffsets.length < 8; t += freezeInterval) {
        rawFreezeOffsets.push(t);
      }
    }

    // 3. Opening / medium standalone clip fallback so enabling Freeze Frame is always visible
    if (
      rawFreezeOffsets.length === 0 &&
      clipDur >= 1.8 &&
      (part.id === 1 || clipDur >= freezeInterval * 0.7)
    ) {
      rawFreezeOffsets.push(Math.min(clipDur - 0.25, Math.max(0.8, clipDur * 0.65)));
    }
  }

  // Deduplicate freeze checkpoints that are too close together (< 1.5s)
  const srcFreezeOffsets: number[] = [];
  for (const t of rawFreezeOffsets.sort((a, b) => a - b)) {
    if (srcFreezeOffsets.length === 0 || t - srcFreezeOffsets[srcFreezeOffsets.length - 1] >= 1.5) {
      srcFreezeOffsets.push(t);
    }
  }
  const freezeAddedTotal = freezeEnabled ? srcFreezeOffsets.length * freezeDuration : 0;

  // Audio-First Video Speed & Length Adjustment (keep audio natural 1.0x, adjust video speed)
  const audioTempo = 1.0;
  const manualVideoSpeed =
    typeof part.videoSpeed === "number" && Number.isFinite(part.videoSpeed) && part.videoSpeed > 0
      ? Math.max(0.35, Math.min(2.5, part.videoSpeed))
      : null;

  let videoPtsFactor = 1.0;
  if (manualVideoSpeed !== null) {
    videoPtsFactor = 1 / manualVideoSpeed;
  } else if (hasSpeech && ttsDur > 0) {
    const motionTarget =
      ttsDur > freezeAddedTotal + 0.5
        ? ttsDur - freezeAddedTotal
        : Math.max(clipDur * 0.55, ttsDur * 0.7);
    const idealPtsFactor = motionTarget / clipDur;
    // Allow slow-motion down to 0.40x (2.5x longer) and speed-up up to 2.22x (0.45x PTS)
    videoPtsFactor = Math.max(0.45, Math.min(2.5, idealPtsFactor));
  }

  const scaledVideoDur = clipDur * videoPtsFactor;
  const videoAfterFreezeDur = scaledVideoDur + freezeAddedTotal;
  const finalDur =
    hasSpeech && ttsDur > 0
      ? Math.max(videoAfterFreezeDur, ttsDur)
      : videoAfterFreezeDur;

  if (hasSpeech && ttsDur > 0) {
    await execFileAsync(getFfmpegBin(), [
      "-y",
      "-i",
      ttsRaw,
      "-filter:a",
      `atempo=${audioTempo.toFixed(4)},apad=whole_dur=${finalDur.toFixed(3)}`,
      "-t",
      finalDur.toFixed(3),
      ttsAdj,
    ]);
  }

  // Output Resolution (480p / 720p / 1080p) — shared with subtitle sizing
  const { outW, outH } = resolveOutputSize(settings, sourceWidth, sourceHeight);

  // Generate Dynamic Auto-Scaled or Manual .ass Myanmar Subtitle
  if (hasSpeech && settings.enableSubtitles) {
    createAssSubtitle({
      text: ttsText,
      duration: finalDur,
      outputPath: subAss,
      videoWidth: outW,
      videoHeight: outH,
      blurX: settings.blurX,
      blurY: settings.blurY,
      blurW: settings.blurW,
      blurH: settings.blurH,
      subOverBlur: settings.subOverBlur,
      autoFontSize: settings.autoFontSize,
      manualFontSize: settings.manualFontSize,
      forcedFontSize: subtitleFontSize,
      fontName: settings.fontName,
      textColor: settings.textColor,
      strokeColor: settings.strokeColor,
      strokeWidth: settings.strokeWidth,
      boxOpacity: settings.boxOpacity,
    });
  }

  // Generate Faint Manual Text Watermark .ass
  if (settings.enableWatermark && settings.watermarkText?.trim()) {
    createWatermarkAss({
      text: settings.watermarkText,
      duration: finalDur,
      outputPath: wmAss,
      videoWidth: outW,
      videoHeight: outH,
      opacity: settings.watermarkOpacity ?? 25,
      fontSize: settings.watermarkSize ?? 28,
      xPct: settings.watermarkX ?? 50,
      yPct: settings.watermarkY ?? 48,
      fontName: settings.fontName || "Noto Sans Myanmar",
    });
  }

  // Build FFmpeg Filter Complex
  const vFilters: string[] = [
    // Rebase to zero before applying the speed factor: sources whose first
    // frame is not at PTS 0 (start_time offsets, edit lists, delayed video
    // streams) would otherwise have every frame pushed past `-t finalDur`,
    // leaving the encoder with zero frames ("Could not open encoder before EOF").
    `setpts=(PTS-STARTPTS)*${videoPtsFactor.toFixed(4)}`,
    "fps=30",
    "setsar=1",
  ];
  if (settings.mirrorVideo) {
    vFilters.push("hflip");
  }

  if (settings.fitMode === "fill" && settings.aspectRatio !== "original") {
    vFilters.push(
      `scale=${outW}:${outH}:force_original_aspect_ratio=increase`,
      `crop=${outW}:${outH}`
    );
  } else {
    vFilters.push(
      `scale=${outW}:${outH}:force_original_aspect_ratio=decrease`,
      `pad=${outW}:${outH}:(ow-iw)/2:(oh-ih)/2:black`
    );
  }
  vFilters.push("format=yuv420p");

  const filterParts: string[] = [`[0:v]${vFilters.join(",")}[base]`];
  let currentLabel = "base";

  // Blur Overlay Mask / Film Strip
  if (settings.enableBlur) {
    const bx = Math.max(0, Math.min(outW - 20, Math.round(outW * (settings.blurX / 100))));
    const by = Math.max(0, Math.min(outH - 20, Math.round(outH * (settings.blurY / 100))));
    const bw = ensureEven(Math.max(24, Math.min(outW - bx, outW * (settings.blurW / 100))));
    const bh = ensureEven(Math.max(24, Math.min(outH - by, outH * (settings.blurH / 100))));

    if (settings.blurStyle === "filmstrip") {
      filterParts.push(
        `[${currentLabel}]drawbox=x=${bx}:y=${by}:w=${bw}:h=${bh}:color=black@0.82:t=fill[after_blur]`
      );
      currentLabel = "after_blur";
    } else {
      const strength = Math.max(4, Math.min(28, Math.round(settings.blurStrength / 3.5)));
      filterParts.push(`[${currentLabel}]split[main_v][blur_src]`);
      filterParts.push(
        `[blur_src]crop=${bw}:${bh}:${bx}:${by},${boxBlurArgs(bw, bh, strength)}[blurred]`
      );
      filterParts.push(`[main_v][blurred]overlay=${bx}:${by}[after_blur]`);
      currentLabel = "after_blur";
    }
  }

  // Independent Logo / Title Blur Box (unrestricted position)
  if (settings.enableLogoBlur) {
    const lbx = Math.max(0, Math.min(outW - 24, Math.round(outW * ((settings.logoBlurX ?? 68) / 100))));
    const lby = Math.max(0, Math.min(outH - 24, Math.round(outH * ((settings.logoBlurY ?? 4) / 100))));
    const lbw = ensureEven(Math.max(24, Math.min(outW - lbx, outW * ((settings.logoBlurW ?? 28) / 100))));
    const lbh = ensureEven(Math.max(24, Math.min(outH - lby, outH * ((settings.logoBlurH ?? 8) / 100))));
    const lStrength = Math.max(4, Math.min(28, Math.round((settings.logoBlurStrength ?? 60) / 3.5)));

    filterParts.push(`[${currentLabel}]split[main_v2][lblur_src]`);
    filterParts.push(
      `[lblur_src]crop=${lbw}:${lbh}:${lbx}:${lby},${boxBlurArgs(lbw, lbh, lStrength)}[lblurred]`
    );
    filterParts.push(`[main_v2][lblurred]overlay=${lbx}:${lby}[after_lblur]`);
    currentLabel = "after_lblur";
  }

  // Fair Use Freeze Frame: pause at calculated checkpoints for freezeDuration (1/2/3s),
  // apply zoom-in ONLY on the frozen frame, then resume seamlessly from that exact frame.
  if (freezeEnabled && srcFreezeOffsets.length > 0) {
    type FreezeSeg =
      | { type: "play"; srcStart: number; srcEnd: number }
      | { type: "freeze"; frameAt: number; dur: number; fx: number; fy: number };

    const specs: FreezeSeg[] = [];
    let cursor = 0;
    let freezeIdx = 0;
    const anchors = [
      [0.5, 0.45],
      [0.42, 0.38],
      [0.58, 0.38],
      [0.5, 0.52],
    ];

    for (const rawOffset of srcFreezeOffsets) {
      const tPlay = Math.max(
        0.15,
        Math.min(Math.max(0.15, scaledVideoDur - 0.16), rawOffset * videoPtsFactor)
      );
      if (tPlay - cursor < 0.12) continue;

      specs.push({ type: "play", srcStart: cursor, srcEnd: tPlay });
      const [fx, fy] = settings.randomZoom
        ? anchors[freezeIdx % anchors.length]
        : [0.5, 0.5];
      specs.push({
        type: "freeze",
        frameAt: Math.max(0.03, tPlay - 0.03),
        dur: freezeDuration,
        fx,
        fy,
      });
      cursor = tPlay;
      freezeIdx++;
    }

    if (specs.length > 0 && scaledVideoDur - cursor > 0.08) {
      specs.push({ type: "play", srcStart: cursor, srcEnd: scaledVideoDur });
    }

    if (specs.length >= 2) {
      const splitLabels = specs.map((_, i) => `[fz_in_${i}]`).join("");
      filterParts.push(`[${currentLabel}]split=${specs.length}${splitLabels}`);
      const outLabels: string[] = [];

      specs.forEach((seg, i) => {
        if (seg.type === "play") {
          filterParts.push(
            `[fz_in_${i}]trim=start=${seg.srcStart.toFixed(3)}:end=${seg.srcEnd.toFixed(3)},setpts=PTS-STARTPTS,fps=30,setsar=1,format=yuv420p[fz_out_${i}]`
          );
        } else {
          const frames = Math.max(15, Math.round(seg.dur * 30));
          const safeStart = Math.max(0.02, Math.min(seg.frameAt, Math.max(0.02, scaledVideoDur - 0.1)));
          // zoompan converts its crop x/y to int (truncation) AND aligns them
          // down to whole chroma blocks: for yuv420p `x &= ~1`, i.e. up to 2
          // input pixels of jump per frame. When the input is at output
          // resolution that is a visible ±1..2px shiver on the frozen frame.
          // Two mitigations: feed zoompan yuv444p (log2_chroma=0 removes the
          // even-align step, leaving only the <=1px truncation) and upscale
          // the single frozen frame first so 1 input px is a fraction of an
          // output px (one frame, so the upscale is cheap).
          const zoomUp = Math.max(2, Math.min(8, Math.floor(8192 / Math.max(outW, outH))));
          const bigW = ensureEven(outW * zoomUp);
          const bigH = ensureEven(outH * zoomUp);
          filterParts.push(
            `[fz_in_${i}]trim=start=${safeStart.toFixed(3)},setpts=PTS-STARTPTS,trim=start_frame=0:end_frame=1,scale=${bigW}:${bigH}:flags=lanczos,format=yuv444p,zoompan=z='1+${zoomDelta.toFixed(3)}*min(1\\,on/${frames})':x='(iw-iw/zoom)*${seg.fx}':y='(ih-ih/zoom)*${seg.fy}':d=${frames}:s=${outW}x${outH}:fps=30,setsar=1,format=yuv420p,setpts=PTS-STARTPTS[fz_out_${i}]`
          );
        }
        outLabels.push(`[fz_out_${i}]`);
      });

      filterParts.push(
        `${outLabels.join("")}concat=n=${specs.length}:v=1:a=0[after_freeze]`
      );
      currentLabel = "after_freeze";
    }
  }

  // If audio is still longer than video + freeze pauses (e.g. >2.5x TTS length or manual speed), hold final frame cleanly
  if (finalDur > videoAfterFreezeDur + 0.04) {
    const extraPad = finalDur - videoAfterFreezeDur;
    filterParts.push(
      `[${currentLabel}]tpad=stop_mode=clone:stop_duration=${extraPad.toFixed(3)}[after_tpad]`
    );
    currentLabel = "after_tpad";
  }

  // Color Grading preset - feeds border/logo/subtitles so overlays stay
  // clean. Full intensity runs the chain directly; partial intensity
  // blends the graded result with the untouched original.
  const gradeFilter = COLOR_GRADE_PRESETS[settings.colorPreset ?? "none"];
  const gradeT = Math.max(0, Math.min(100, settings.colorIntensity ?? 100)) / 100;
  if (gradeFilter && gradeT > 0.001) {
    if (gradeT >= 0.999) {
      filterParts.push(`[${currentLabel}]${gradeFilter}[after_grade]`);
    } else {
      const w = gradeT.toFixed(3);
      filterParts.push(
        `[${currentLabel}]split=2[g_base][g_fx];` +
          `[g_fx]${gradeFilter}[g_grad];` +
          `[g_base][g_grad]blend=all_expr='A*(1-${w})+B*${w}'[after_grade]`
      );
    }
    currentLabel = "after_grade";
  }

  // Video Border Frame (manual thickness, separation gap & color/style).
  // Both styles build the stroke as a rounded-rect mask: drawbox draws a
  // sharp rectangle, then a light boxblur + hard threshold rounds every
  // corner (outer frame edge + inner window edge) by ~0.7x the stroke
  // width. The blur radius must stay below bw/2 or the thin ring gets
  // blurred under the threshold and disappears.
  if (settings.enableBorder) {
    const bw = Math.max(2, Math.round(settings.borderWidth || 6));
    const gap = Math.max(0, Math.min(Math.floor(Math.min(outW, outH) / 6), Math.round(settings.borderGap ?? 14)));
    const radius = Math.max(1, Math.min(12, Math.floor(bw * 0.7)));
    const maskDur = (finalDur + 1).toFixed(2);
    if (settings.borderStyle === "blur") {
      // CapCut "Prisma"-style frosted frame: the stroke itself is a heavily
      // blurred copy of the video instead of a solid color.
      //   blur_src -> downscale (~1/8) + gblur + upscale = smeared colors
      //   mask     -> black frame, white rounded-rect outline, stamped onto
      //              the blur via alphamerge, composited over sharp video.
      const smallW = Math.max(2, Math.floor(outW / 16) * 2);
      const smallH = Math.max(2, Math.floor(outH / 16) * 2);
      filterParts.push(
        `[${currentLabel}]split=2[blur_base][blur_src];` +
          `[blur_src]scale=${smallW}:${smallH}:flags=bilinear,gblur=sigma=12,eq=saturation=1.6:contrast=1.15,scale=${outW}:${outH}:flags=bilinear[blur_layer];` +
          `color=c=black:s=${outW}x${outH}:r=30:d=${maskDur},format=yuv420p,` +
          `drawbox=x=${gap}:y=${gap}:w=iw-${gap * 2}:h=ih-${gap * 2}:color=white:t=${bw}:replace=1,` +
          `boxblur=${radius}:1,lutyuv=y='if(gt(val\\,128)\\,255\\,0)',format=gray[blur_mask];` +
          `[blur_layer][blur_mask]alphamerge[blur_ring];` +
          `[blur_base][blur_ring]overlay=0:0:format=auto[after_border]`
      );
    } else {
      const rawColor = (settings.borderColor || "#E2E8F0").replace("#", "0x");
      // Solid color layer + rounded mask (0.9 alpha baked into the mask),
      // replacing the old sharp-cornered drawbox.
      filterParts.push(
        `color=c=${rawColor}:s=${outW}x${outH}:r=30:d=${maskDur},format=yuv420p[border_col];` +
          `color=c=black:s=${outW}x${outH}:r=30:d=${maskDur},format=yuv420p,` +
          `drawbox=x=${gap}:y=${gap}:w=iw-${gap * 2}:h=ih-${gap * 2}:color=white:t=${bw}:replace=1,` +
          `boxblur=${radius}:1,lutyuv=y='if(gt(val\\,128)\\,230\\,0)',format=gray[border_mask];` +
          `[border_col][border_mask]alphamerge[border_ring];` +
          `[${currentLabel}][border_ring]overlay=0:0:format=auto[after_border]`
      );
    }
    currentLabel = "after_border";
  }

  // Optional Channel Logo Overlay
  // If the part window falls outside the video stream (delayed video track,
  // truncated video, gap), seeking there yields zero frames and the encoder
  // fails with "Could not open encoder before EOF" while audio still works.
  // Fall back to the nearest footage instead of failing the whole part.
  let seekStart = part.start;
  const vWindow = await getVideoStreamWindow(videoPath);
  if (vWindow) {
    const clipEnd = part.start + clipDur;
    const intersects = clipEnd > vWindow.start + 0.05 && part.start < vWindow.end - 0.05;
    if (!intersects) {
      const span = Math.min(clipDur, vWindow.end - vWindow.start);
      seekStart = Math.max(vWindow.start, Math.min(part.start, vWindow.end - span));
      console.warn(
        `[render] part #${partId}: video stream covers ${vWindow.start.toFixed(2)}-${vWindow.end.toFixed(2)}s, ` +
          `part ${part.start.toFixed(2)}-${clipEnd.toFixed(2)}s has no video; using ${seekStart.toFixed(2)}s`
      );
    }
  }
  const inputArgs: string[] = [
    "-y",
    "-ss",
    String(seekStart),
    "-t",
    String(clipDur),
    "-i",
    path.resolve(videoPath),
  ];

  let nextInputIdx = 1;
  const hasTtsFile = hasSpeech && ttsDur > 0 && fs.existsSync(ttsAdj);
  const ttsInputIdx = hasTtsFile ? nextInputIdx++ : -1;
  if (hasTtsFile) {
    inputArgs.push("-i", path.basename(ttsAdj));
  }

  const hasLogo = Boolean(logoPath && fs.existsSync(logoPath));
  const logoInputIdx = hasLogo ? nextInputIdx++ : -1;
  if (hasLogo && logoPath) {
    inputArgs.push("-i", path.resolve(logoPath));
  }

  const bgmResolved = bgmPath && fs.existsSync(bgmPath) ? path.resolve(bgmPath) : null;
  const bgmInputIdx = bgmResolved ? nextInputIdx++ : -1;
  if (bgmResolved) {
    inputArgs.push("-stream_loop", "-1", "-i", bgmResolved);
  }

  // Animated GIF overlay (subscribe button etc). -stream_loop -1 keeps it
  // repeating for the whole clip length.
  const gifResolved = gifPath && fs.existsSync(gifPath) ? path.resolve(gifPath) : null;
  const gifInputIdx = gifResolved ? nextInputIdx++ : -1;
  if (gifResolved) {
    inputArgs.push("-stream_loop", "-1", "-i", gifResolved);
  }

  if (hasLogo) {
    const logoW = ensureEven(Math.max(40, Math.round(outW * (settings.logoSize / 100))));
    const lx = Math.round(outW * (settings.logoX / 100));
    const ly = Math.round(outH * (settings.logoY / 100));
    filterParts.push(`[${logoInputIdx}:v]scale=${logoW}:-1[logo_scaled]`);
    filterParts.push(`[${currentLabel}][logo_scaled]overlay=${lx}:${ly}[after_logo]`);
    currentLabel = "after_logo";
  }

  if (gifResolved) {
    const gifW = ensureEven(Math.max(40, Math.round(outW * ((settings.gifSize ?? 14) / 100))));
    const gx = Math.round(outW * ((settings.gifX ?? 80) / 100));
    const gy = Math.round(outH * ((settings.gifY ?? 8) / 100));
    // yuva420p keeps the GIF's transparent pixels transparent.
    filterParts.push(`[${gifInputIdx}:v]scale=${gifW}:-1,format=yuva420p[gif_scaled]`);
    filterParts.push(`[${currentLabel}][gif_scaled]overlay=${gx}:${gy}[after_gif]`);
    currentLabel = "after_gif";
  }

  // Burn-in Faint Text Watermark.
  // The ffmpeg command runs with cwd=rendersDir, so a relative fontsdir
  // avoids Windows drive-letter colons (D:) that break filter parsing.
  const relFontsDir = path.relative(path.resolve(rendersDir), getFontsDir())
    .replace(/\\/g, "/");
  // Spaces and the drive-letter colon must both be escaped or the filtergraph
  // parser splits the option (e.g. fontsdir=D:/... -> "No option name near").
  // The colon needs a double backslash: one level is eaten by the graph parser.
  const fontsDirOpt = `:fontsdir=${relFontsDir.replace(/ /g, "\\ ").replace(/:/g, "\\\\:")}`;
  if (settings.enableWatermark && settings.watermarkText?.trim() && fs.existsSync(wmAss)) {
    filterParts.push(`[${currentLabel}]ass=${path.basename(wmAss)}${fontsDirOpt}[after_wm]`);
    currentLabel = "after_wm";
  }

  // Burn-in Auto-Scaled or Manual ASS Subtitles
  if (hasSpeech && settings.enableSubtitles && fs.existsSync(subAss)) {
    filterParts.push(`[${currentLabel}]ass=${path.basename(subAss)}${fontsDirOpt}[outv]`);
    currentLabel = "outv";
  }

  // Audio mixing (TTS + optional BGM, or fallback original audio matched to video speed)
  let audioMap = "0:a?";
  if (hasTtsFile && bgmResolved) {
    const bgmVol = Math.max(0.02, Math.min(1.0, settings.bgmVolume / 100));
    let bgmChain = `[${bgmInputIdx}:a]volume=${bgmVol.toFixed(2)}`;
    if (bgmOffsetSec > 0) {
      // The song plays as one continuous track across the whole video: this
      // clip picks the song up where all earlier clips left off (wrapping
      // back to the start once the track runs out) instead of restarting
      // from 0:00 on every clip. The BGM input is looped infinitely, so
      // cutting it at the cumulative offset always has audio to play.
      const bgmDur = await getBgmDuration(bgmResolved);
      const startSec = bgmDur > 0 ? bgmOffsetSec % bgmDur : bgmOffsetSec;
      bgmChain += `,atrim=start=${startSec.toFixed(3)},asetpts=PTS-STARTPTS`;
    }
    filterParts.push(
      `${bgmChain}[bgm_low]`,
      `[${ttsInputIdx}:a][bgm_low]amix=inputs=2:duration=first:dropout_transition=2[outa]`
    );
    audioMap = "[outa]";
  } else if (hasTtsFile) {
    audioMap = `${ttsInputIdx}:a`;
  } else {
    const srcHasAudio = await hasAudioStream(videoPath);
    if (srcHasAudio) {
      const origTempo = 1 / videoPtsFactor;
      const atempoChain: string[] = [];
      let rem = origTempo;
      while (rem < 0.5) {
        atempoChain.push("atempo=0.5");
        rem /= 0.5;
      }
      while (rem > 2.0) {
        atempoChain.push("atempo=2.0");
        rem /= 2.0;
      }
      atempoChain.push(`atempo=${rem.toFixed(4)}`);
      atempoChain.push(`apad=whole_dur=${finalDur.toFixed(3)}`);
      filterParts.push(`[0:a]asetpts=PTS-STARTPTS,${atempoChain.join(",")}[outa_orig]`);
      audioMap = "[outa_orig]";
    }
  }

  const cmdArgs = [
    ...inputArgs,
    "-filter_complex",
    filterParts.join(";"),
    "-map",
    `[${currentLabel}]`,
    "-map",
    audioMap,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "21",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-t",
    finalDur.toFixed(3),
    "-movflags",
    "+faststart",
    path.basename(outMp4),
  ];

  try {
    await execFileAsync(getFfmpegBin(), cmdArgs, {
      cwd: path.resolve(rendersDir),
      maxBuffer: 20 * 1024 * 1024,
    });
  } catch (err) {
    // Keep the exact command in the server log: the UI only shows the tail.
    console.error(
      `[render] part #${partId} ffmpeg failed\n  cmd: ${getFfmpegBin()} ${cmdArgs.join(" ")}`
    );
    throw formatFfmpegError(err);
  }

  // Clean up temporary render intermediates
  fs.rmSync(ttsRaw, { force: true });
  fs.rmSync(ttsAdj, { force: true });
  fs.rmSync(subAss, { force: true });
  fs.rmSync(wmAss, { force: true });

  return {
    outputPath: outMp4,
    syncInfo: {
      ttsDuration: Number(ttsDur.toFixed(2)),
      finalDuration: Number(finalDur.toFixed(2)),
      audioTempo: Number(audioTempo.toFixed(2)),
      videoSpeed: Number((1 / videoPtsFactor).toFixed(2)),
    },
  };
}

/**
 * Generates a realistic 14-second Chinese dialogue test clip (with natural silence gap
 * in the middle) so the user can test the full workflow right away.
 */
export async function generateSampleChineseVideo(outMp4Path: string): Promise<void> {
  const dir = path.dirname(outMp4Path);
  fs.mkdirSync(dir, { recursive: true });
  const tempDir = path.join(dir, "sample_tmp");
  fs.mkdirSync(tempDir, { recursive: true });

  const line1 = "你到底是谁？为什么一直跟着我！";
  const line2 = "别紧张，我只是想告诉你一个关于昨晚的秘密。";

  const a1 = path.join(tempDir, "a1.wav");
  const a2 = path.join(tempDir, "a2.wav");
  await generateTtsAudio(line1, "zh-CN-YunxiNeural", a1, 1.0);
  await generateTtsAudio(line2, "zh-CN-XiaoxiaoNeural", a2, 1.0);

  const d1 = (await getMediaInfo(a1)).duration || 2.8;
  const d2 = (await getMediaInfo(a2)).duration || 3.2;
  const silenceGap = 3.6; // > 3s silence so silencedetect splits cleanly into 2 parts!
  const totalDur = d1 + silenceGap + d2 + 1.0;

  // Create stylized dark cinematic backdrop with bottom Chinese subtitle strip
  const assPath = path.join(tempDir, "sample_zh.ass");
  const t1End = d1 + 0.5;
  const t2Start = d1 + silenceGap + 0.4;
  const t2End = totalDur - 0.2;

  const fmt = (s: number) => {
    const sec = Math.floor(s);
    const cs = Math.min(99, Math.round((s - sec) * 100));
    return `0:${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
  };

  fs.writeFileSync(
    assPath,
    `[Script Info]
ScriptType: v4.00+
PlayResX: 1280
PlayResY: 720

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Unifont,44,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,1,0,0,0,100,100,0,0,1,3,1,2,20,20,52,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,${fmt(0.3)},${fmt(t1End)},Default,,0,0,0,,${line1}
Dialogue: 0,${fmt(t2Start)},${fmt(t2End)},Default,,0,0,0,,${line2}
`,
    "utf-8"
  );

  // Build combined audio track with 3.6s silence gap
  const combinedWav = path.join(tempDir, "combined.wav");
  try {
    await execFileAsync(getFfmpegBin(), [
    "-y",
    "-i",
    a1,
    "-f",
    "lavfi",
    "-t",
    silenceGap.toFixed(2),
    "-i",
    "anullsrc=r=24000:cl=mono",
    "-i",
    a2,
    "-f",
    "lavfi",
    "-t",
    "1.0",
    "-i",
    "anullsrc=r=24000:cl=mono",
    "-filter_complex",
    "[0:a][1:a][2:a][3:a]concat=n=4:v=0:a=1[outa]",
    "-map",
    "[outa]",
    combinedWav,
  ]);

  // Render dark cinematic scene + Chinese caption quickly
    await execFileAsync(
      getFfmpegBin(),
      [
      "-y",
      "-f",
      "lavfi",
      "-t",
      totalDur.toFixed(2),
      "-i",
      "color=c=#131A2A:s=1280x720:r=24",
      "-i",
      "combined.wav",
      "-filter_complex",
      `[0:v]drawbox=x=0:y=0:w=1280:h=90:color=#070A12:t=fill,drawbox=x=0:y=630:w=1280:h=90:color=#070A12:t=fill,drawbox=x=180:y=150:w=920:h=420:color=#1E293B@0.45:t=fill,ass=sample_zh.ass[v]`,
      "-map",
      "[v]",
      "-map",
      "1:a",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-shortest",
      path.resolve(outMp4Path),
    ],
      { cwd: tempDir, maxBuffer: 20 * 1024 * 1024 }
    );
  } catch (err) {
    throw formatFfmpegError(err);
  }

  fs.rmSync(tempDir, { recursive: true, force: true });
}

async function hasAudioStream(filePath: string): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync(getFfprobeBin(), [
      "-v",
      "error",
      "-select_streams",
      "a",
      "-show_entries",
      "stream=index",
      "-of",
      "csv=p=0",
      filePath,
    ]);
    return stdout.trim().length > 0;
  } catch {
    return false;
  }
}

/**
 * Time window covered by the first video stream. Some sources start the video
 * track late (or end it early); seeking into a window with no video frames
 * leaves the encoder with nothing to encode while audio still works.
 */
async function getVideoStreamWindow(
  filePath: string
): Promise<{ start: number; end: number } | null> {
  try {
    const { stdout } = await execFileAsync(getFfprobeBin(), [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=start_time,duration",
      "-of",
      "json",
      filePath,
    ]);
    const stream = JSON.parse(stdout)?.streams?.[0];
    if (!stream) return null;
    const start = Number(stream.start_time ?? 0);
    const dur = Number(stream.duration ?? 0);
    if (!Number.isFinite(start) || !Number.isFinite(dur) || dur <= 0.2) return null;
    return { start, end: start + dur };
  } catch {
    return null;
  }
}

// Windows caps process command lines at ~32K chars; a single filter_complex
// holding every clip's scale/pad/aresample chains blows past that around
// ~150 clips (spawn ENAMETOOLONG). Two-stage strategy:
//   1. Fast path — if every clip shares identical stream params (the normal
//      case: all clips come from one render pipeline), join them with a
//      demuxer concat + stream copy. Seconds instead of a full re-encode
//      (re-encoding a 42-min / 335-clip job took ~36 min).
//   2. Fallback — normalize+concat in bounded batches, then stream-copy the
//      uniform intermediates together.
// Batch size kept small: one ffmpeg holds every batch's decoders + scale
// filters in memory at once, and 30 inputs OOM-killed ffmpeg on a 7.8 GB
// machine with ~2 GB free. 8 inputs keeps peak RSS roughly 4x lower.
const MERGE_BATCH_SIZE = 8;

async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      for (;;) {
        const i = next++;
        if (i >= items.length) return;
        results[i] = await fn(items[i]);
      }
    })
  );
  return results;
}

async function probeClipForConcat(
  file: string
): Promise<{
  signature: string;
  videoSig: string;
  audioSig: string;
  hasAudio: boolean;
  duration: number;
  width: number;
  height: number;
}> {
  const { stdout } = await execFileAsync(
    getFfprobeBin(),
    [
      "-v",
      "error",
      "-show_entries",
      "stream=codec_type,codec_name,width,height,pix_fmt,avg_frame_rate,time_base,sample_rate,channels,channel_layout",
      "-show_entries",
      "format=duration",
      "-of",
      "json",
      file,
    ],
    { maxBuffer: 4 * 1024 * 1024 }
  );
  const data = JSON.parse(stdout) as {
    streams?: Array<{ codec_type?: string; width?: number; height?: number }>;
    format?: { duration?: string };
  };
  const streams = data.streams ?? [];
  const video = streams.find((s) => s.codec_type === "video");
  const audio = streams.find((s) => s.codec_type === "audio");
  return {
    signature: JSON.stringify(streams),
    videoSig: JSON.stringify(video ?? null),
    audioSig: JSON.stringify(audio ?? null),
    hasAudio: Boolean(audio),
    duration: Number(data.format?.duration || 0),
    width: video?.width || 0,
    height: video?.height || 0,
  };
}

// Re-encode ONLY the audio of a clip to match the majority's audio params
// (the video stream is copied, so this takes ~100ms instead of a full
// re-encode). Used by tryStreamCopyConcat when every clip shares the same
// video stream but audio sample rates differ (e.g. 24kHz Edge-TTS mixes vs
// 48kHz clips that fell back to the source video's audio).
async function normalizeClipAudio(
  src: string,
  out: string,
  targetAudio: {
    sample_rate?: string;
    channels?: number;
    channel_layout?: string;
  } | null,
  probe: { duration: number; hasAudio: boolean }
): Promise<void> {
  const opts = { maxBuffer: 4 * 1024 * 1024 };
  if (!targetAudio) {
    // Majority has no audio at all -> strip it from this clip.
    await execFileAsync(
      getFfmpegBin(),
      ["-y", "-i", src, "-map", "0:v:0", "-c:v", "copy", "-movflags", "+faststart", out],
      opts
    );
    return;
  }
  const sr = targetAudio.sample_rate || "48000";
  const ch = String(targetAudio.channels || 1);
  const layout =
    targetAudio.channel_layout || (Number(ch) === 1 ? "mono" : "stereo");
  if (probe.hasAudio) {
    await execFileAsync(
      getFfmpegBin(),
      [
        "-y", "-i", src,
        "-map", "0:v:0", "-map", "0:a:0",
        "-c:v", "copy", "-c:a", "aac",
        "-ar", sr, "-ac", ch,
        "-movflags", "+faststart", out,
      ],
      opts
    );
  } else {
    // Clip is silent but the majority has audio -> add silence of the same length.
    await execFileAsync(
      getFfmpegBin(),
      [
        "-y", "-i", src,
        "-f", "lavfi", "-i", `anullsrc=r=${sr}:cl=${layout}`,
        "-map", "0:v:0", "-map", "1:a:0",
        "-c:v", "copy", "-c:a", "aac",
        "-ar", sr, "-ac", ch,
        "-shortest",
        "-movflags", "+faststart", out,
      ],
      opts
    );
  }
}

async function tryStreamCopyConcat(
  clipPaths: string[],
  outMp4: string,
  rendersDir: string
): Promise<{ duration: number; clipCount: number } | { mixedDimensions: string } | null> {
  let attempted = false;
  const tempFiles: string[] = [];
  try {
    let paths = clipPaths;
    const probes = await mapLimit(clipPaths, 8, probeClipForConcat);
    const first = probes[0].signature;
    // Mixed stream params (resolution, fps, audio layout...) need the
    // normalizing fallback instead of a raw stream copy.
    if (!probes.every((p) => p.signature === first)) {
      // Mixed resolutions are refused instead of normalized: silently
      // re-encoding the whole video adds black bars and takes tens of
      // minutes. The caller must ask the user to re-render instead.
      const dims = new Set(probes.map((p) => `${p.width}x${p.height}`));
      if (dims.size > 1) {
        const counts = new Map<string, number>();
        for (const p of probes) {
          const key = `${p.width}x${p.height}`;
          counts.set(key, (counts.get(key) || 0) + 1);
        }
        const summary = [...counts.entries()]
          .map(([dim, n]) => `${n} clip(s) at ${dim}`)
          .join(", ");
        return { mixedDimensions: summary };
      }
      // Video streams are identical but audio params differ (typical:
      // TTS clips at 24kHz vs original-audio clips at 48kHz). Re-encoding
      // every clip just for that would take tens of minutes, so normalize
      // ONLY the odd clips' audio (audio-only transcode) and stream-copy
      // concat everything afterwards.
      const vFirst = probes[0].videoSig;
      if (!probes.every((p) => p.videoSig === vFirst)) {
        return null; // video params differ too -> normalizing fallback
      }
      const audioCounts = new Map<string, number>();
      for (const p of probes) {
        audioCounts.set(p.audioSig, (audioCounts.get(p.audioSig) || 0) + 1);
      }
      let targetSig = "null";
      let targetCount = -1;
      for (const [sig, n] of audioCounts) {
        if (n > targetCount) {
          targetSig = sig;
          targetCount = n;
        }
      }
      const targetAudio =
        targetSig === "null"
          ? null
          : (JSON.parse(targetSig) as {
              sample_rate?: string;
              channels?: number;
              channel_layout?: string;
            });
      const oddIdx: number[] = [];
      probes.forEach((p, i) => {
        if (p.audioSig !== targetSig) oddIdx.push(i);
      });
      console.log(
        `[merge] audio-only mismatch: normalizing ${oddIdx.length}/${probes.length} clip(s) to ${
          targetAudio?.sample_rate ?? "no audio"
        } before stream copy`
      );
      const fixed = await mapLimit(oddIdx, 4, async (i) => {
        const out = path.join(rendersDir, `_merge_audiofix_${i}.mp4`);
        await normalizeClipAudio(clipPaths[i], out, targetAudio, probes[i]);
        tempFiles.push(out);
        return { i, out };
      });
      const fixMap = new Map(fixed.map((f) => [f.i, f.out]));
      paths = clipPaths.map((p, i) => fixMap.get(i) ?? p);
    }

    const listFile = path.join(rendersDir, "_merge_list.txt");
    fs.writeFileSync(
      listFile,
      paths
        .map((f) => `file '${path.resolve(f).replace(/\\/g, "/")}'`)
        .join("\n") + "\n",
      "utf8"
    );
    attempted = true;
    try {
      await execFileAsync(
        getFfmpegBin(),
        [
          "-y",
          "-f",
          "concat",
          "-safe",
          "0",
          "-i",
          listFile,
          "-c",
          "copy",
          "-movflags",
          "+faststart",
          outMp4,
        ],
        { cwd: path.resolve(rendersDir), maxBuffer: 40 * 1024 * 1024 }
      );
    } finally {
      fs.rmSync(listFile, { force: true });
    }

    const expected = probes.reduce((sum, p) => sum + p.duration, 0);
    const actual = (await getMediaInfo(outMp4)).duration;
    // Reject truncated/gappy output: allow1% or 2s drift, whichever is bigger
    if (Math.abs(actual - expected) > Math.max(2, expected * 0.01)) {
      fs.rmSync(outMp4, { force: true });
      return null;
    }
    return { duration: Number(actual.toFixed(2)), clipCount: clipPaths.length };
  } catch {
    if (attempted) fs.rmSync(outMp4, { force: true });
    return null;
  } finally {
    // Audio-normalized intermediates are only needed until concat finishes.
    for (const f of tempFiles) fs.rmSync(f, { force: true });
  }
}

async function runNormalizeConcat(
  clips: string[],
  outPath: string,
  targetW: number,
  targetH: number
): Promise<void> {
  const inputArgs: string[] = ["-y"];
  const filterParts: string[] = [];
  const concatInputs: string[] = [];

  const metas = await Promise.all(
    clips.map(async (clip) => ({
      info: await getMediaInfo(clip),
      audioPresent: await hasAudioStream(clip),
    }))
  );

  for (let i = 0; i < clips.length; i++) {
    inputArgs.push("-i", path.basename(clips[i]));
    const { info, audioPresent } = metas[i];

    filterParts.push(
      `[${i}:v]scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease,pad=${targetW}:${targetH}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=30,format=yuv420p[v${i}]`
    );

    if (audioPresent) {
      filterParts.push(
        `[${i}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`
      );
    } else {
      const dur = Math.max(0.2, info.duration || 1.0);
      filterParts.push(
        `anullsrc=r=48000:cl=stereo,atrim=duration=${dur.toFixed(3)}[a${i}]`
      );
    }
    concatInputs.push(`[v${i}][a${i}]`);
  }

  filterParts.push(
    `${concatInputs.join("")}concat=n=${clips.length}:v=1:a=1[outv][outa]`
  );

  await execFileAsync(
    getFfmpegBin(),
    [
      ...inputArgs,
      "-filter_complex",
      filterParts.join(";"),
      "-map",
      "[outv]",
      "-map",
      "[outa]",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "20",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-movflags",
      "+faststart",
      path.basename(outPath),
    ],
    { cwd: path.resolve(path.dirname(outPath)), maxBuffer: 40 * 1024 * 1024 }
  );
}

export async function mergeRenderedClips(
  clipPaths: string[],
  rendersDir: string
): Promise<{ outputPath: string; duration: number; clipCount: number }> {
  if (clipPaths.length === 0) {
    throw new Error("No rendered clips available to merge.");
  }

  fs.mkdirSync(rendersDir, { recursive: true });
  const outMp4 = path.join(rendersDir, "merged_full.mp4");

  if (clipPaths.length === 1) {
    fs.copyFileSync(clipPaths[0], outMp4);
    const info = await getMediaInfo(outMp4);
    return {
      outputPath: outMp4,
      duration: Number(info.duration.toFixed(2)),
      clipCount: 1,
    };
  }

  const firstInfo = await getMediaInfo(clipPaths[0]);
  const targetW = ensureEven(firstInfo.width || 1080);
  const targetH = ensureEven(firstInfo.height || 1920);

  // Remove stale intermediates from a previously interrupted merge
  for (const f of fs.readdirSync(rendersDir)) {
    if (
      f.startsWith("_merge_batch_") ||
      f.startsWith("_merge_audiofix_") ||
      f === "_merge_list.txt"
    ) {
      fs.rmSync(path.join(rendersDir, f), { force: true });
    }
  }

  // Fast path: identical stream params → stream-copy concat (seconds)
  const fast = await tryStreamCopyConcat(clipPaths, outMp4, rendersDir);
  if (fast && "mixedDimensions" in fast) {
    throw new Error(
      `Merge blocked: rendered clips have mixed resolutions (${fast.mixedDimensions}). ` +
        `Re-render the clips that differ (set the correct aspect ratio/resolution, then "Render All Clips") and merge again.`
    );
  }
  if (fast) {
    console.log(
      `[merge] fast path: ${fast.clipCount} clips joined by stream copy in ${fast.duration}s output`
    );
    return {
      outputPath: outMp4,
      duration: fast.duration,
      clipCount: fast.clipCount,
    };
  }

  const intermediates: string[] = [];
  try {
    if (clipPaths.length <= MERGE_BATCH_SIZE) {
      await runNormalizeConcat(clipPaths, outMp4, targetW, targetH);
    } else {
      // Stage 1: bounded batches → uniform normalized intermediates
      const batchTotal = Math.ceil(clipPaths.length / MERGE_BATCH_SIZE);
      for (let start = 0, idx = 0; start < clipPaths.length; start += MERGE_BATCH_SIZE, idx++) {
        const batch = clipPaths.slice(start, start + MERGE_BATCH_SIZE);
        const inter = path.join(rendersDir, `_merge_batch_${idx}.mp4`);
        console.log(
          `[merge] normalize batch ${idx + 1}/${batchTotal} (${batch.length} clips)`
        );
        await runNormalizeConcat(batch, inter, targetW, targetH);
        intermediates.push(inter);
      }

      // Stage 2: all intermediates share identical codec params, so a
      // demuxer concat with -c copy finishes the merge without re-encoding.
      const listFile = path.join(rendersDir, "_merge_list.txt");
      fs.writeFileSync(
        listFile,
        intermediates.map((f) => `file '${path.basename(f)}'`).join("\n") + "\n",
        "utf8"
      );
      try {
        await execFileAsync(
          getFfmpegBin(),
          [
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            path.basename(listFile),
            "-c",
            "copy",
            "-movflags",
            "+faststart",
            path.basename(outMp4),
          ],
          { cwd: path.resolve(rendersDir), maxBuffer: 40 * 1024 * 1024 }
        );
      } finally {
        fs.rmSync(listFile, { force: true });
      }
    }
  } catch (err) {
    throw formatFfmpegError(err);
  } finally {
    for (const f of intermediates) fs.rmSync(f, { force: true });
  }

  const mergedInfo = await getMediaInfo(outMp4);
  return {
    outputPath: outMp4,
    duration: Number(mergedInfo.duration.toFixed(2)),
    clipCount: clipPaths.length,
  };
}

