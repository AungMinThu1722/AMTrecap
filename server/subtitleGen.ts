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

export function calculateAutoFontAndWrap(
  text: string,
  boxWidth: number,
  boxHeight: number,
  videoWidth: number
): { fontSize: number; assText: string } {
  const cleanText = text.trim();
  const graphemeCount = splitGraphemes(cleanText).length;
  const baseScale = videoWidth / 1080;

  let fontSize = Math.round(50 * baseScale);
  if (graphemeCount > 110) {
    fontSize = Math.round(28 * baseScale);
  } else if (graphemeCount > 65) {
    fontSize = Math.round(34 * baseScale);
  } else if (graphemeCount > 30) {
    fontSize = Math.round(42 * baseScale);
  }

  fontSize = Math.max(22, Math.min(fontSize, 64));

  // Iteratively shrink if wrapped lines exceed blur box height
  let lines: string[] = [];
  for (let attempt = 0; attempt < 6; attempt++) {
    const avgClusterWidth = fontSize * 0.62;
    const maxUnitsPerLine = Math.max(10, Math.floor((boxWidth * 0.88) / avgClusterWidth));
    lines = wrapMyanmarText(cleanText, maxUnitsPerLine);
    const estimatedHeight = lines.length * fontSize * 1.35;
    if (estimatedHeight <= boxHeight * 0.9 || fontSize <= 20) {
      break;
    }
    fontSize = Math.max(20, Math.floor(fontSize * 0.88));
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

  const { fontSize, assText } = calculateAutoFontAndWrap(
    opts.text,
    boxW,
    boxH,
    opts.videoWidth
  );

  const primaryCol = hexToAssColor(opts.textColor, 0);
  const outlineCol = hexToAssColor(opts.strokeColor, 0);
  const bgAlpha = Math.round((1 - Math.max(0, Math.min(100, opts.boxOpacity)) / 100) * 255);
  const backCol = hexToAssColor("#000000", bgAlpha);
  const borderStyle = opts.boxOpacity > 0 ? 3 : 1;

  const content = `[Script Info]
ScriptType: v4.00+
PlayResX: ${opts.videoWidth}
PlayResY: ${opts.videoHeight}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,${opts.fontName},${fontSize},${primaryCol},&H000000FF,${outlineCol},{backColPlaceholder},1,0,0,0,100,100,0,0,${borderStyle},${opts.strokeWidth.toFixed(1)},1,5,10,10,10,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,${formatAssTime(0)},${formatAssTime(opts.duration)},Default,,0,0,0,,{\\pos(${centerX},${centerY})}${assText}
`.replace("{backColPlaceholder}", backCol);

  fs.writeFileSync(opts.outputPath, content, "utf-8");
}
