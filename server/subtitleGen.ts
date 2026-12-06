import fs from "fs";

function hexToAssColor(hexColor: string, alpha = 0): string {
  let clean = hexColor.replace("#", "").trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    clean = "FFFFFF";
  }
  const r = clean.slice(0, 2).toUpperCase();
  const g = clean.slice(2, 4).toUpperCase();
  const b = clean.slice(4, 6).toUpperCase();
  const a = Math.max(0, Math.min(255, Math.round(alpha)))
    .toString(16)
    .padStart(2, "0")
    .toUpperCase();
  return `&H${a}${b}${g}${r}`;
}

function formatAssTime(seconds: number): string {
  const safe = Math.max(0, seconds);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  const cs = Math.min(99, Math.round((safe - Math.floor(safe)) * 100));
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

function splitGraphemes(text: string): string[] {
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    const segmenter = new Intl.Segmenter("my", { granularity: "grapheme" });
    return Array.from(segmenter.segment(text), (s) => s.segment);
  }
  return Array.from(text);
}

function wrapMyanmarText(text: string, maxUnitsPerLine: number): string[] {
  const clean = text.replace(/\r?\n/g, " ").replace(/\s+/g, " ").trim();
  if (!clean) return [""];

  const graphemes = splitGraphemes(clean);
  const lines: string[] = [];
  let current = "";
  let currentUnits = 0;

  for (let i = 0; i < graphemes.length; i++) {
    const g = graphemes[i];
    // Myanmar stacked/wide clusters take slightly more width than ASCII spaces
    const unit = g === " " ? 0.5 : 1.0;

    if (currentUnits + unit > maxUnitsPerLine && current.length > 0) {
      // Try breaking at the nearest space if one exists near the end of current line
      const lastSpace = current.lastIndexOf(" ");
      if (lastSpace > current.length * 0.45) {
        lines.push(current.slice(0, lastSpace).trim());
        current = current.slice(lastSpace + 1) + g;
        currentUnits = splitGraphemes(current).length;
      } else {
        lines.push(current.trim());
        current = g === " " ? "" : g;
        currentUnits = g === " " ? 0 : unit;
      }
    } else {
      current += g;
      currentUnits += unit;
    }
  }

  if (current.trim()) {
    lines.push(current.trim());
  }
  return lines.length > 0 ? lines : [clean];
}

function splitByMaxGraphemes(text: string, maxUnits: number): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const graphemes = splitGraphemes(clean);
  if (graphemes.length <= maxUnits) {
    return [clean];
  }

  const parts: string[] = [];
  let current = "";
  let units = 0;

  for (let i = 0; i < graphemes.length; i++) {
    const g = graphemes[i];
    const u = g === " " ? 0.6 : 1.0;
    if (units + u > maxUnits && current.length > 0) {
      const lastSpace = current.lastIndexOf(" ");
      if (lastSpace > current.length * 0.4) {
        parts.push(current.slice(0, lastSpace).trim());
        current = current.slice(lastSpace + 1) + g;
        units = splitGraphemes(current).length;
      } else {
        parts.push(current.trim());
        current = g === " " ? "" : g;
        units = g === " " ? 0 : u;
      }
    } else {
      current += g;
      units += u;
    }
  }
  if (current.trim()) {
    parts.push(current.trim());
  }
  return parts;
}

export function splitMyanmarSubtitleCues(text: string, maxCueGraphemes = 52): string[] {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [""];

  // Split at natural sentence / clause punctuation while retaining punctuation
  const rawChunks: string[] = [];
  for (const line of normalized.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const segments = trimmed
      .split(/(?<=[။၊!?.;])\s*|\s+(?=[—-])/)
      .map((s) => s.trim())
      .filter(Boolean);
    rawChunks.push(...segments);
  }

  // Subdivide any oversized phrase into balanced ~2-line cinema cues
  const bounded: string[] = [];
  for (const chunk of rawChunks) {
    if (splitGraphemes(chunk).length > maxCueGraphemes) {
      bounded.push(...splitByMaxGraphemes(chunk, maxCueGraphemes));
    } else {
      bounded.push(chunk);
    }
  }

  // Merge tiny trailing fragments into adjacent cues when still concise
  const cues: string[] = [];
  for (const item of bounded) {
    const itemLen = splitGraphemes(item).length;
    if (cues.length > 0) {
      const prev = cues[cues.length - 1];
      const prevLen = splitGraphemes(prev).length;
      if ((itemLen <= 14 || prevLen <= 14) && prevLen + 1 + itemLen <= maxCueGraphemes) {
        cues[cues.length - 1] = `${prev} ${item}`.trim();
        continue;
      }
    }
    cues.push(item);
  }

  return cues.length > 0 ? cues : [normalized];
}

// Conservative width of one Myanmar grapheme cluster as a fraction of the
// font size. Myanmar clusters (base + stacking consonant + asat + metri) run
// wider than Latin glyphs, so we estimate on the wide side: a slightly short
// line beats libass silently wrapping us into an unwanted 3rd line.
const CLUSTER_EM = 0.72;
const LINE_HEIGHT = 1.35;
const TEXT_WIDTH_FRAC = 0.92;

function maxUnitsForLine(fontSize: number, boxWidth: number): number {
  return Math.max(8, Math.floor((boxWidth * TEXT_WIDTH_FRAC) / (fontSize * CLUSTER_EM)));
}

function clampRounded(value: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, Math.round(value)));
}

/** Font size bounds for a given output width (everything scales with the video). */
export function getSubtitleSizeBounds(videoWidth: number): { maxSize: number; minSize: number } {
  const scale = videoWidth / 1080;
  return {
    maxSize: clampRounded(50 * scale, 36, 64),
    minSize: Math.max(16, Math.round(20 * scale)),
  };
}

/**
 * Largest font size (within sane bounds) at which `text` still renders in at
 * most two lines inside the blur box. Replaces the old fixed-bucket sizing
 * (48/42/36/32) whose big jumps made neighbouring clips look wildly
 * different, and whose aggressive height shrink made long cues tiny.
 */
export function computeFitFontSize(
  text: string,
  boxWidth: number,
  boxHeight: number,
  videoWidth: number
): number {
  const { maxSize, minSize } = getSubtitleSizeBounds(videoWidth);
  const clean = text.trim();
  if (!clean) return maxSize;

  // While the font is still "comfortable", prefer sitting inside the blur
  // box; once it would shrink below 85% of max, two lines matter more than
  // perfectly fitting the box.
  const softLimit = Math.round(0.85 * maxSize);
  let size = maxSize;
  while (size > minSize) {
    const lines = wrapMyanmarText(clean, maxUnitsForLine(size, boxWidth));
    const fitsWidth = lines.length <= 2;
    const fitsHeight = lines.length * size * LINE_HEIGHT <= boxHeight;
    if (fitsWidth && (fitsHeight || size <= softLimit)) break;
    size = Math.max(minSize, Math.floor(size * 0.92));
  }
  return size;
}

/** Line count for `text` at `fontSize` inside `boxWidth` (real wrap logic). */
export function countWrappedLines(text: string, fontSize: number, boxWidth: number): number {
  return wrapMyanmarText(text.trim(), maxUnitsForLine(fontSize, boxWidth)).length;
}

export interface UnifiedSubtitleSizeInput {
  texts: string[];
  boxWidth: number;
  boxHeight: number;
  videoWidth: number;
  autoFontSize?: boolean;
  manualFontSize?: number;
}

/**
 * One font size for the WHOLE video: the largest size at which every cue of
 * every part still fits in two lines. This keeps subtitles identical across
 * clips — the old per-clip calculation made short-cue clips render huge and
 * long-cue clips render tiny within the same video. Manual mode honours the
 * slider exactly (scaled to the output canvas); the two-line safety shrink
 * happens later in createAssSubtitle.
 */
export function computeUnifiedSubtitleFontSize(input: UnifiedSubtitleSizeInput): number {
  const { maxSize } = getSubtitleSizeBounds(input.videoWidth);
  let worst = Infinity;
  for (const text of input.texts) {
    for (const cue of splitMyanmarSubtitleCues(text, 52)) {
      worst = Math.min(
        worst,
        computeFitFontSize(cue, input.boxWidth, input.boxHeight, input.videoWidth)
      );
    }
  }
  if (!Number.isFinite(worst)) worst = maxSize;

  if (input.autoFontSize === false && typeof input.manualFontSize === "number") {
    const scale = input.videoWidth / 1080;
    // Manual wins: never cap it with the auto-fit budget, or moving the
    // slider would have no effect on the rendered output.
    return clampRounded(input.manualFontSize * scale, 16, 96);
  }
  return worst;
}

export interface AssSubtitleOptions {
  text: string;
  duration: number;
  outputPath: string;
  videoWidth: number;
  videoHeight: number;
  blurX: number;
  blurY: number;
  blurW: number;
  blurH: number;
  subOverBlur: boolean;
  autoFontSize?: boolean;
  manualFontSize?: number;
  /** Job-wide unified size (computed once over ALL parts) — keeps every clip identical. */
  forcedFontSize?: number;
  fontName: string;
  textColor: string;
  strokeColor: string;
  strokeWidth: number;
  boxOpacity: number;
}

export function createAssSubtitle(opts: AssSubtitleOptions): void {
  const boxW = Math.max(160, Math.round(opts.videoWidth * (opts.blurW / 100)));
  const boxH = Math.max(80, Math.round(opts.videoHeight * (opts.blurH / 100)));

  const targetY = opts.subOverBlur ? opts.blurY + opts.blurH / 2 : 84;
  const centerX = Math.round(opts.videoWidth * ((opts.blurX + opts.blurW / 2) / 100));
  const centerY = Math.round(opts.videoHeight * (targetY / 100));

  const scale = opts.videoWidth / 1080;
  const { minSize } = getSubtitleSizeBounds(opts.videoWidth);

  // Standard split first; once the font size is decided we may re-split
  // shorter so the chosen size survives (see below).
  let cues = splitMyanmarSubtitleCues(opts.text, 52);

  let unifiedFontSize: number;
  if (typeof opts.forcedFontSize === "number" && opts.forcedFontSize > 0) {
    unifiedFontSize = clampRounded(opts.forcedFontSize, minSize, 120);
  } else if (opts.autoFontSize === false && typeof opts.manualFontSize === "number") {
    unifiedFontSize = clampRounded(opts.manualFontSize * scale, 16, 96);
  } else {
    unifiedFontSize = Math.min(
      ...cues.map((cue) => computeFitFontSize(cue, boxW, boxH, opts.videoWidth))
    );
  }

  // Re-split cues to the CHOSEN font instead of shrinking the font to fit the
  // default 52-grapheme cues: two lines at a larger size hold fewer graphemes,
  // and shrinking silently undoes a manual size increase on long cues.
  // (Auto mode already fits 52-grapheme cues in two lines, so it skips this.)
  const unitsPerLine = maxUnitsForLine(unifiedFontSize, boxW);
  const needsResplit = cues.some(
    (cue) => wrapMyanmarText(cue, unitsPerLine).length > 2
  );
  if (needsResplit) {
    const fitCueLen = Math.max(16, Math.min(52, Math.floor(2 * unitsPerLine)));
    cues = splitMyanmarSubtitleCues(opts.text, fitCueLen);
  }

  // Hard guarantee: shrink until every cue wraps to at most two lines, so a
  // long cue can never spill onto a third line no matter what size was asked
  // for (WrapStyle 2 below means libass will never auto-wrap either).
  while (
    unifiedFontSize > minSize &&
    cues.some((cue) => wrapMyanmarText(cue, maxUnitsForLine(unifiedFontSize, boxW)).length > 2)
  ) {
    unifiedFontSize = Math.max(minSize, Math.floor(unifiedFontSize * 0.92));
  }

  // Wrap at the unified size so line breaks stay crisp and centered
  const wrappedCues = cues.map((cue) =>
    wrapMyanmarText(cue, maxUnitsForLine(unifiedFontSize, boxW)).join("\\N")
  );

  // Allocate display time across cues proportional to spoken character weight
  const totalDur = Math.max(0.5, opts.duration);
  const weights = cues.map((c) => Math.max(6, splitGraphemes(c).length));
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  const primaryCol = hexToAssColor(opts.textColor, 0);
  const outlineCol = hexToAssColor(opts.strokeColor, 0);
  const hasBox = opts.boxOpacity > 0;
  const bgAlpha = Math.round((1 - Math.max(0, Math.min(100, opts.boxOpacity)) / 100) * 255);
  const boxBackCol = hexToAssColor("#000000", bgAlpha);
  const scaleFactor = opts.videoWidth / 1080;
  const outlinePx = Math.max(0, Math.min(12, opts.strokeWidth)) * scaleFactor;
  const boxPadPx = Math.max(8, Math.round(14 * scaleFactor));

  const dialogueLines: string[] = [];
  let cursor = 0;
  for (let i = 0; i < cues.length; i++) {
    const share = (weights[i] / totalWeight) * totalDur;
    const endTime = i === cues.length - 1 ? totalDur : Math.min(totalDur, cursor + share);
    const tStart = formatAssTime(cursor);
    const tEnd = formatAssTime(endTime);
    if (hasBox) {
      dialogueLines.push(
        `Dialogue: 0,${tStart},${tEnd},Box,,0,0,0,,{\\pos(${centerX},${centerY})}${wrappedCues[i]}`
      );
    }
    dialogueLines.push(
      `Dialogue: 1,${tStart},${tEnd},Default,,0,0,0,,{\\pos(${centerX},${centerY})}${wrappedCues[i]}`
    );
    cursor = endTime;
  }

  const boxStyleLine = hasBox
    ? `\nStyle: Box,${opts.fontName},${unifiedFontSize},&HFF000000,&HFF000000,${boxBackCol},${boxBackCol},1,0,0,0,100,100,0,0,3,${boxPadPx},0,5,10,10,10,1`
    : "";

  const content = `[Script Info]
ScriptType: v4.00+
PlayResX: ${opts.videoWidth}
PlayResY: ${opts.videoHeight}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding${boxStyleLine}
Style: Default,${opts.fontName},${unifiedFontSize},${primaryCol},&H000000FF,${outlineCol},&HFF000000,1,0,0,0,100,100,0,0,1,${outlinePx.toFixed(1)},0,5,10,10,10,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${dialogueLines.join("\n")}
`;

  fs.writeFileSync(opts.outputPath, content, "utf-8");
}

export interface WatermarkAssOptions {
  text: string;
  duration: number;
  outputPath: string;
  videoWidth: number;
  videoHeight: number;
  opacity: number; // 10 - 70%
  fontSize: number; // px on 1080p scale
  xPct: number; // 0 - 100
  yPct: number; // 0 - 100
  fontName: string;
}

export function createWatermarkAss(opts: WatermarkAssOptions): void {
  const cleanText = opts.text.replace(/\r?\n/g, " ").trim();
  if (!cleanText) return;

  const safeOpacity = Math.max(5, Math.min(90, opts.opacity));
  const alphaByte = Math.round((1 - safeOpacity / 100) * 255);
  const shadowAlpha = Math.min(255, alphaByte + 45);

  const primaryCol = hexToAssColor("#FFFFFF", alphaByte);
  const outlineCol = hexToAssColor("#000000", shadowAlpha);

  const scale = opts.videoWidth / 1080;
  const scaledSize = Math.max(16, Math.min(72, Math.round(opts.fontSize * scale)));
  const posX = Math.round(opts.videoWidth * (Math.max(5, Math.min(95, opts.xPct)) / 100));
  const posY = Math.round(opts.videoHeight * (Math.max(5, Math.min(95, opts.yPct)) / 100));

  const content = `[Script Info]
ScriptType: v4.00+
PlayResX: ${opts.videoWidth}
PlayResY: ${opts.videoHeight}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Watermark,${opts.fontName},${scaledSize},${primaryCol},&H000000FF,${outlineCol},&HFF000000,1,0,0,0,100,100,0,0,1,1.2,0,5,10,10,10,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,${formatAssTime(0)},${formatAssTime(Math.max(0.5, opts.duration))},Watermark,,0,0,0,,{\\pos(${posX},${posY})}${cleanText}
`;

  fs.writeFileSync(opts.outputPath, content, "utf-8");
}
