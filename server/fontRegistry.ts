// Discovers the Myanmar fonts bundled in server/fonts/ and reads each file's
// real family name out of the TTF 'name' table (libass matches fonts by
// family name, not by filename — so the name table is what matters for the
// ASS Fontname field). Results are cached per directory scan.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

export interface FontEntry {
  /** Family name used both in the UI and as the ASS Fontname value. */
  value: string;
  /** Human-readable label for the selector. */
  label: string;
  /** File name inside the fonts dir (ASCII-safe); absent for built-ins. */
  file?: string;
  /** Browser-preview URL path (served via /fonts static mount). */
  url?: string;
  /** Built-in system fonts that need no file. */
  builtin?: boolean;
  format?: "truetype" | "opentype";
}

const FONTS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "fonts");
const MANIFEST_PATH = path.join(FONTS_DIR, "manifest.json");

export function getFontsDir(): string {
  return FONTS_DIR;
}

function decodeUtf16Be(buf: Buffer, start: number, len: number): string {
  let out = "";
  for (let i = 0; i + 1 < len; i += 2) {
    out += String.fromCharCode(buf.readUInt16BE(start + i));
  }
  return out;
}

/** Reads the best-match family name (nameID 1 / 16) from a TTF/OTF buffer. */
export function readTtfFamily(buf: Buffer): { family: string; format: "truetype" | "opentype" } | null {
  if (buf.length < 12) return null;
  const scaler = buf.readUInt32BE(0);
  const isTtf = scaler === 0x00010000 || scaler === 0x74727565; // \x00\x01\x00\x00 | 'true'
  const isOtf = scaler === 0x4f54544f; // 'OTTO' (CFF outlines)
  if (!isTtf && !isOtf) return null;

  const numTables = buf.readUInt16BE(4);
  let nameOffset = -1;
  let nameLength = 0;
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    if (rec + 16 > buf.length) break;
    if (buf.toString("ascii", rec, rec + 4) === "name") {
      nameOffset = buf.readUInt32BE(rec + 8);
      nameLength = buf.readUInt32BE(rec + 12);
      break;
    }
  }
  if (nameOffset < 0 || nameOffset + 6 > buf.length) return null;
  const nameEnd = Math.min(buf.length, nameOffset + nameLength);

  const count = buf.readUInt16BE(nameOffset + 2);
  const stringBase = nameOffset + buf.readUInt16BE(nameOffset + 4);

  let best: { score: number; value: string } | null = null;
  for (let i = 0; i < count; i++) {
    const rec = nameOffset + 6 + i * 12;
    if (rec + 12 > nameEnd) break;
    const platformId = buf.readUInt16BE(rec);
    const encodingId = buf.readUInt16BE(rec + 2);
    const languageId = buf.readUInt16BE(rec + 4);
    const nameId = buf.readUInt16BE(rec + 6);
    const len = buf.readUInt16BE(rec + 8);
    const off = buf.readUInt16BE(rec + 10);
    if (nameId !== 1 && nameId !== 16) continue;
    const start = stringBase + off;
    if (start + len > nameEnd || len === 0) continue;

    let value: string;
    if (platformId === 3 || platformId === 0) {
      // Windows/Unicode: UTF-16BE
      value = decodeUtf16Be(buf, start, len);
    } else if (platformId === 1) {
      // Classic Mac: bytes are effectively ASCII for family names
      value = buf.toString("latin1", start, start + len);
    } else {
      continue;
    }
    value = value.replace(/\0/g, "").trim();
    if (!value) continue;

    // Prefer Windows en-US family names, then typographic family, then the rest
    let score = 0;
    if (platformId === 3 && languageId === 0x0409 && nameId === 1) score = 100;
    else if (platformId === 3 && nameId === 1) score = 90;
    else if (platformId === 3 && nameId === 16) score = 80;
    else if (platformId === 0) score = 70;
    else if (platformId === 1 && nameId === 1) score = 60;
    else score = 40;
    if (encodingId === 1 && platformId === 3) score += 5;

    if (!best || score > best.score) best = { score, value };
  }
  if (!best) return null;
  return { family: best.value, format: isOtf ? "opentype" : "truetype" };
}

const BUILTIN_FONTS: FontEntry[] = [
  { value: "Noto Sans Myanmar", label: "Noto Sans Myanmar (Clean)", builtin: true },
  { value: "Noto Serif Myanmar", label: "Noto Serif Myanmar (Drama)", builtin: true },
];

let cache: FontEntry[] | null = null;

export function listFonts(): FontEntry[] {
  if (cache) return cache;

  let manifest: Record<string, string> = {};
  try {
    manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8")) as Record<string, string>;
  } catch {
    // No manifest: fall back to file names for labels.
  }

  const entries: FontEntry[] = [...BUILTIN_FONTS];
  const seen = new Set(BUILTIN_FONTS.map((f) => f.value));
  let files: string[] = [];
  try {
    files = fs
      .readdirSync(FONTS_DIR)
      .filter((f) => f.toLowerCase().endsWith(".ttf") || f.toLowerCase().endsWith(".otf"))
      .sort();
  } catch {
    // Fonts dir missing: built-ins only.
  }

  for (const file of files) {
    try {
      const parsed = readTtfFamily(fs.readFileSync(path.join(FONTS_DIR, file)));
      const family = parsed?.family || manifest[file] || path.basename(file, path.extname(file));
      if (seen.has(family)) continue; // libass can't tell same-family files apart
      seen.add(family);
      entries.push({
        value: family,
        label: family,
        file,
        url: `/fonts/${encodeURIComponent(file)}`,
        format: parsed?.format ?? "truetype",
      });
    } catch {
      // Unreadable font file: skip it.
    }
  }

  cache = entries;
  return entries;
}

export function clearFontCache(): void {
  cache = null;
}
