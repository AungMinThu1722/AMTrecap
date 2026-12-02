import fs from "fs";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import { getFfmpegBin, formatFfmpegError } from "./ffmpegPath.ts";
import type { DialoguePart } from "./types.ts";

const execFileAsync = promisify(execFile);

const ASSEMBLYAI_BASE_URL = "https://api.assemblyai.com/v2";

interface AssemblyWord {
  text: string;
  start: number; // milliseconds
  end: number; // milliseconds
  confidence?: number;
}

interface AssemblyTranscriptResponse {
  id: string;
  status: "queued" | "processing" | "completed" | "error";
  text?: string;
  words?: AssemblyWord[];
  error?: string;
}

export function getAssemblyApiKey(): string {
  const key = process.env.ASSEMBLYAI_API_KEY?.trim() || "";
  if (!key || key === "MY_ASSEMBLYAI_API_KEY") {
    return "";
  }
  return key;
}

export function isAssemblyConfigured(): boolean {
  return Boolean(getAssemblyApiKey());
}

function normalizeAssemblyError(status: number, rawBody: string): Error {
  let detail = rawBody;
  try {
    const parsed = JSON.parse(rawBody);
    if (parsed?.error) detail = String(parsed.error);
  } catch {
    // plain text
  }

  if (status === 401 || status === 403 || /invalid.*api.*key|unauthorized/i.test(detail)) {
    return new Error(
      "AssemblyAI API key is missing or invalid. Please check ASSEMBLYAI_API_KEY in your .env file or Settings > Secrets."
    );
  }
  if (status === 429 || /rate limit|too many requests/i.test(detail)) {
    return new Error("AssemblyAI rate limit reached (429). Please wait a few seconds and retry.");
  }
  return new Error(`AssemblyAI error (${status}): ${detail || "Request failed"}`);
}

function joinTokensForLanguage(tokens: string[], sourceLanguage: string): string {
  if (tokens.length === 0) return "";
  const isCjk = sourceLanguage === "zh" || sourceLanguage === "ja";
  if (!isCjk) {
    return tokens.join(" ").replace(/\s+([,.!?;:)\]】」』])/g, "$1").trim();
  }

  // Smart CJK token joiner: avoid artificial spaces between Chinese/Japanese characters
  // while keeping spaces between consecutive ASCII alphanumeric tokens.
  const cjkOrPunctRe = /[\u4e00-\u9fff\u3040-\u30ff\u3000-\u303f\uff00-\uffef.,!?;:'"()\-]/;
  let out = "";
  for (const raw of tokens) {
    const tok = raw.trim();
    if (!tok) continue;
    if (!out) {
      out = tok;
      continue;
    }
    const prevChar = out[out.length - 1];
    const nextChar = tok[0];
    if (cjkOrPunctRe.test(prevChar) || cjkOrPunctRe.test(nextChar)) {
      out += tok;
    } else {
      out += " " + tok;
    }
  }
  return out.trim();
}

function mapWordsToParts(
  words: AssemblyWord[],
  parts: DialoguePart[],
  sourceLanguage: string
): Record<number, string> {
  const buckets = new Map<number, string[]>();
  for (const part of parts) {
    buckets.set(part.id, []);
  }

  for (const word of words) {
    const txt = (word.text || "").trim();
    if (!txt) continue;

    const wStart = Number(word.start || 0) / 1000;
    const wEnd = Number(word.end || word.start || 0) / 1000;
    const mid = (wStart + wEnd) / 2;

    // 1. Exact containment match
    let matched: DialoguePart | undefined = parts.find(
      (p) => mid >= p.start && mid <= p.end
    );

    // 2. Small boundary tolerance (0.18s) picking closest segment midpoint
    if (!matched) {
      let bestDist = Infinity;
      for (const p of parts) {
        if (mid >= p.start - 0.18 && mid <= p.end + 0.18) {
          const dist =
            mid < p.start
              ? p.start - mid
              : mid > p.end
              ? mid - p.end
              : 0;
          if (dist < bestDist) {
            bestDist = dist;
            matched = p;
          }
        }
      }
    }

    if (matched) {
      buckets.get(matched.id)!.push(txt);
    }
  }

  const results: Record<number, string> = {};
  for (const part of parts) {
    const joined = joinTokensForLanguage(buckets.get(part.id) || [], sourceLanguage);
    results[part.id] = joined || "(No speech detected)";
  }
  return results;
}

async function createTranscriptJob(
  apiKey: string,
  audioUrl: string,
  languageCode: string
): Promise<string> {
  const candidatePayloads = [
    {
      audio_url: audioUrl,
      language_code: languageCode,
      speech_models: ["universal-3-pro", "universal-2"],
      punctuate: true,
    },
    {
      audio_url: audioUrl,
      language_code: languageCode,
      speech_models: ["universal-2"],
      punctuate: true,
    },
    {
      audio_url: audioUrl,
      language_code: languageCode,
      punctuate: true,
    },
  ];

  let lastError: Error | null = null;
  for (const payload of candidatePayloads) {
    const res = await fetch(`${ASSEMBLYAI_BASE_URL}/transcript`, {
      method: "POST",
      headers: {
        authorization: apiKey,
        "content-type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    const text = await res.text();
    if (res.ok) {
      const parsed = JSON.parse(text) as { id?: string };
      if (!parsed.id) {
        throw new Error("AssemblyAI did not return a transcript ID.");
      }
      return parsed.id;
    }

    const err = normalizeAssemblyError(res.status, text);
    if (res.status === 401 || res.status === 403 || res.status === 429) {
      throw err;
    }
    lastError = err;
    if (!/speech_model|model|invalid/i.test(err.message)) {
      throw err;
    }
  }

  throw lastError || new Error("Failed to start AssemblyAI transcription job.");
}

export async function transcribeVideoWithAssemblyAI(
  parts: DialoguePart[],
  videoPath: string,
  workDir: string,
  sourceLanguage = "zh",
  signal?: AbortSignal
): Promise<Record<number, string>> {
  const apiKey = getAssemblyApiKey();
  if (!apiKey) {
    throw new Error(
      "ASSEMBLYAI_API_KEY is not set. Add ASSEMBLYAI_API_KEY in a local .env file (Linux/Termux) or AI Studio Settings > Secrets, then restart the server."
    );
  }

  fs.mkdirSync(workDir, { recursive: true });
  const fullAudioPath = path.join(workDir, "assembly_full_audio.mp3");

  try {
    // 1. Extract lightweight mono 16kHz MP3 track once for the entire long-form video
    try {
      await execFileAsync(getFfmpegBin(), [
        "-y",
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
        fullAudioPath,
      ]);
    } catch (ffErr) {
      throw formatFfmpegError(ffErr);
    }

    if (signal?.aborted) {
      throw new Error("Transcription cancelled by user.");
    }

    const audioBuffer = fs.readFileSync(fullAudioPath);

    // 2. Upload audio binary once to AssemblyAI
    const uploadRes = await fetch(`${ASSEMBLYAI_BASE_URL}/upload`, {
      method: "POST",
      headers: {
        authorization: apiKey,
        "content-type": "application/octet-stream",
      },
      body: audioBuffer,
      signal,
    });

    const uploadText = await uploadRes.text();
    if (!uploadRes.ok) {
      throw normalizeAssemblyError(uploadRes.status, uploadText);
    }
    const uploadJson = JSON.parse(uploadText) as { upload_url?: string };
    if (!uploadJson.upload_url) {
      throw new Error("AssemblyAI upload did not return an upload_url.");
    }

    // 3. Submit transcription job
    const langMap: Record<string, string> = {
      zh: "zh",
      en: "en",
      ja: "ja",
      th: "th",
      my: "my",
    };
    const langCode = langMap[sourceLanguage] || "zh";
    const transcriptId = await createTranscriptJob(apiKey, uploadJson.upload_url, langCode);

    // 4. Poll until completed (up to ~15 minutes for extra-long videos)
    const maxAttempts = 450;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (signal?.aborted) {
        throw new Error("Transcription cancelled by user.");
      }
      await new Promise((r) => setTimeout(r, attempt < 3 ? 1000 : 2000));
      if (signal?.aborted) {
        throw new Error("Transcription cancelled by user.");
      }

      const pollRes = await fetch(`${ASSEMBLYAI_BASE_URL}/transcript/${transcriptId}`, {
        headers: { authorization: apiKey },
        signal,
      });
      const pollText = await pollRes.text();
      if (!pollRes.ok) {
        if (pollRes.status >= 500 && attempt < maxAttempts - 1) {
          continue;
        }
        throw normalizeAssemblyError(pollRes.status, pollText);
      }

      const data = JSON.parse(pollText) as AssemblyTranscriptResponse;
      if (data.status === "completed") {
        const words = Array.isArray(data.words) ? data.words : [];
        if (words.length > 0) {
          return mapWordsToParts(words, parts, sourceLanguage);
        }
        // Fallback if provider returned text without word timestamps on a very short single-part clip
        const cleanText = (data.text || "").trim();
        const fallback: Record<number, string> = {};
        if (parts.length === 1) {
          fallback[parts[0].id] = cleanText || "(No speech detected)";
        } else {
          for (const p of parts) {
            fallback[p.id] = "(No speech detected)";
          }
        }
        return fallback;
      }

      if (data.status === "error") {
        throw new Error(`AssemblyAI transcription failed: ${data.error || "Unknown error"}`);
      }
    }

    throw new Error("AssemblyAI transcription timed out while waiting for completion.");
  } finally {
    fs.rmSync(fullAudioPath, { force: true });
  }
}
