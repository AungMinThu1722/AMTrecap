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

export function calculateAutoFontAndWrap(
  text: string,
  boxWidth: number,
  boxHeight: number,
  videoWidth: number
): { fontSize: number; assText: string } {
  const cleanText = text.trim();
  const graphemeCount = splitGraphemes(cleanText).length;
  const baseScale = videoWidth / 1080;

  let fontSize = Math.round(48 * baseScale);
  if (graphemeCount > 90) {
    fontSize = Math.round(32 * baseScale);
  } else if (graphemeCount > 52) {
    fontSize = Math.round(36 * baseScale);
  } else if (graphemeCount > 26) {
    fontSize = Math.round(42 * baseScale);
  }

  fontSize = Math.max(24, Math.min(fontSize, 58));

  // Iteratively shrink if wrapped lines exceed 2 lines or blur box height
  let lines: string[] = [];
  for (let attempt = 0; attempt < 6; attempt++) {
    const avgClusterWidth = fontSize * 0.62;
    const maxUnitsPerLine = Math.max(12, Math.floor((boxWidth * 0.88) / avgClusterWidth));
    lines = wrapMyanmarText(cleanText, maxUnitsPerLine);
    const estimatedHeight = lines.length * fontSize * 1.35;
    if (lines.length <= 2 && estimatedHeight <= boxHeight * 0.9 || fontSize <= 22) {
      break;
    }
    fontSize = Math.max(22, Math.floor(fontSize * 0.88));
  }

  return {
    fontSize,
    assText: lines.join("\\N"),
  };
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

  const cues = splitMyanmarSubtitleCues(opts.text, 52);
  let unifiedFontSize: number;

  if (opts.autoFontSize === false && typeof opts.manualFontSize === "number") {
    const scale = opts.videoWidth / 1080;
    unifiedFontSize = Math.max(18, Math.min(72, Math.round(opts.manualFontSize * scale)));
  } else {
    const measured = cues.map((cue) =>
      calculateAutoFontAndWrap(cue, boxW, boxH, opts.videoWidth)
    );
    // Keep font size consistent across cues in the same clip
    unifiedFontSize = Math.max(
      24,
      Math.min(...measured.map((m) => m.fontSize))
    );
  }

  // Re-wrap using unifiedFontSize so line breaks stay crisp and centered
  const baseClusterWidth = unifiedFontSize * 0.62;
  const unifiedMaxUnits = Math.max(10, Math.floor((boxW * 0.88) / baseClusterWidth));
  const wrappedCues = cues.map((cue) =>
    wrapMyanmarText(cue, unifiedMaxUnits).join("\\N")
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
WrapStyle: 0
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
