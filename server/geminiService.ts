import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import fs from "fs";
import type { DialoguePart } from "./types.ts";
import { getGeminiApiKey } from "./envConfig.ts";

function getGeminiClient(): GoogleGenAI {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is not set. Add GEMINI_API_KEY in your local .env file (Linux/Termux) or AI Studio Settings > Secrets."
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function extractReadableError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.error?.message) return String(parsed.error.message);
    if (parsed?.message) return String(parsed.message);
  } catch {
    // not raw JSON
  }
  return raw;
}

function normalizeGeminiError(err: unknown): Error {
  const raw = extractReadableError(err);
  if (/API_KEY_INVALID|PERMISSION_DENIED|401|403/i.test(raw)) {
    return new Error(
      "Gemini API key is missing or invalid. Please check GEMINI_API_KEY in your .env file or Settings > Secrets."
    );
  }
  if (/RESOURCE_EXHAUSTED|429/i.test(raw)) {
    return new Error(
      "Gemini API rate limit reached (429). Try fewer parallel workers (1W/2W) or check your key quota."
    );
  }
  if (/503|UNAVAILABLE|high demand/i.test(raw)) {
    return new Error(
      "Gemini transcription model is temporarily busy (503). Please try again in a few seconds."
    );
  }
  return new Error(raw);
}

function formatMmSs(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

let transcribeModelSupported: boolean | null = null;
let transcribeProbeLock: Promise<void> | null = null;

function isTransientGeminiError(msg: string): boolean {
  return /503|429|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|overloaded|timed out|ETIMEDOUT|ECONNRESET|fetch failed|network/i.test(
    msg
  );
}

function isModelNotFoundError(msg: string): boolean {
  return /404|NOT_FOUND|not found for API version|not supported for generateContent/i.test(msg);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function transcribeAudioChunk(
  audioPath: string,
  sourceLanguage = "zh",
  mimeType: "audio/mp3" | "audio/wav" = "audio/mp3"
): Promise<string> {
  const ai = getGeminiClient();
  const audioBuffer = fs.readFileSync(audioPath);
  const base64Audio = audioBuffer.toString("base64");

  const langMap: Record<string, string> = {
    zh: "Chinese (Mandarin)",
    en: "English",
    ja: "Japanese",
    th: "Thai",
    my: "Myanmar (Burmese)",
  };
  const langLabel = langMap[sourceLanguage] || "Chinese";
  const promptText = `Transcribe ONLY the spoken dialogue in ${langLabel} from this audio clip. Return ONLY the clean spoken text with no timestamps, no speaker labels, and no commentary. If there is no speech, return exactly: (No speech detected)`;

  async function callModel(model: string): Promise<string> {
    const config =
      model === "gemini-3.1-flash-lite"
        ? { thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } }
        : model === "gemini-4-hydrogen"
        ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
        : undefined;

    const timeoutMs =
      model === "gemini-3.5-transcribe"
        ? 15000
        : model === "gemini-3.1-flash-lite"
        ? 45000
        : 50000;

    const response = await withTimeout(
      ai.models.generateContent({
        model,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType,
                data: base64Audio,
              },
            },
            { text: promptText },
          ],
        },
        ...(config ? { config } : {}),
      }),
      timeoutMs,
      model
    );
    const text = (response.text ?? "").trim();
    return text || "(No speech detected)";
  }

  // Probe gemini-3.5-transcribe once per process with a lock so parallel workers don't spam 404s
  if (transcribeModelSupported === null) {
    if (transcribeProbeLock) {
      await transcribeProbeLock;
    } else {
      let releaseProbe!: () => void;
      transcribeProbeLock = new Promise<void>((res) => {
        releaseProbe = res;
      });
      try {
        const probeResult = await callModel("gemini-3.5-transcribe");
        transcribeModelSupported = true;
        return probeResult;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/API_KEY_INVALID|PERMISSION_DENIED|401|403/i.test(msg)) {
          throw normalizeGeminiError(err);
        }
        if (isModelNotFoundError(msg)) {
          transcribeModelSupported = false;
        }
      } finally {
        releaseProbe();
        transcribeProbeLock = null;
      }
    }
  }

  const baseModels =
    transcribeModelSupported === true
      ? ["gemini-3.5-transcribe", "gemini-3.1-flash-lite", "gemini-4-hydrogen"]
      : ["gemini-3.1-flash-lite", "gemini-4-hydrogen"];

  let lastError: unknown;
  const maxRounds = 3;

  for (let round = 0; round < maxRounds; round++) {
    for (const model of baseModels) {
      if (model === "gemini-3.5-transcribe" && transcribeModelSupported === false) {
        continue;
      }
      try {
        return await callModel(model);
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        if (/API_KEY_INVALID|PERMISSION_DENIED|401|403/i.test(msg)) {
          throw normalizeGeminiError(err);
        }
        if (model === "gemini-3.5-transcribe" && isModelNotFoundError(msg)) {
          transcribeModelSupported = false;
          continue;
        }
        if (!isTransientGeminiError(msg)) {
          console.warn(`[transcribe] ${model} fallback:`, extractReadableError(err));
        }
      }
    }

    if (round < maxRounds - 1) {
      const jitter = Math.floor(Math.random() * 500);
      await sleep(1200 * (round + 1) + jitter);
    }
  }

  throw normalizeGeminiError(lastError);
}

export function buildTranslationPrompt(
  parts: DialoguePart[],
  contextParts: DialoguePart[] = []
): string {
  const header = `[INSTRUCTION FOR AI TRANSLATOR / GEMINI / CHATGPT]
Please translate each of the numbered video dialogue parts below into မြန်မာ (Myanmar).
CRITICAL: These numbered parts are individual character spoken dialogues / conversational turns (ဇာတ်လမ်းဇာတ်ကွက် စကားပြော အပြန်အလှန်များ).
Translate each part into natural, realistic spoken character dialogue (စကားပြောဟန် / dramatic character dialogue acting style — NOT a documentary or recap narrator voice).

CRITICAL DUBBING & DIALOGUE RULES:
1. DRAMATIC COHESION ACROSS TURNS (စကားပြော အချိတ်အဆက်မိစေရန်):
   - Maintain natural dialogue flow, emotional tone, and seamless call-and-response conversational cohesion between sequential parts.
   - Use natural spoken particles, conversational intonation, and dramatic expression appropriate to the scene.
2. STRICT SEPARATION — NEVER MERGE PARTS (အပိုင်းတစ်ခုနှင့်တစ်ခု လုံးဝမရောရ):
   - NEVER combine, merge, or bleed lines from one Part into another.
   - Each [Part X] must contain ONLY the translated dialogue corresponding to that exact part.
3. 100% မြန်မာ (Myanmar) SCRIPT ONLY — ZERO UNTRANSLATED ENGLISH WORDS:
   - Every single word must be written in မြန်မာ (Myanmar) script.
   - Do NOT leave English words in English or in ALL-CAPS.
   - Everyday words MUST be translated; untranslatable modern terms MUST be written in natural phonetic transliteration in မြန်မာ (Myanmar) script.
4. CLEAN DIALOGUE SCRIPT OUTPUT — NO MARKDOWN, NO SPEAKER LABELS, NO NOTES:
   - DO NOT include markdown headers, bold (**), italics (*), or bullets.
   - DO NOT include speaker names or tags (e.g. do NOT write 'Man:', 'Woman:', 'John:'). Write ONLY the clean spoken line.
   - DO NOT include stage directions or notes in parentheses (e.g. no '(angrily)', no '(sighs)').
   - DO NOT include greetings or chat filler (e.g. no 'Here is the dialogue translation:').
5. STRICT DELIMITER & PART FORMAT:
   - Keep the exact [Part X • 00:00 - 00:00] header line for each part.
   - Directly underneath, write ONLY the spoken dialogue lines for that part.
   - Separate each part with the exact delimiter line: ----------------------------------------
   - Return ONLY the translated parts with their exact headers and delimiter lines.
6. CONTEXT LINES (ဇာတ်လမ်းနောက်ခံ သိရှိရန်):
   - Lines labeled [CONTEXT ONLY — Part X ...] are PRECEDING dialogue given ONLY so you know the story, who is speaking, relationships, and each speaker's gender.
   - NEVER translate, copy, or output any [CONTEXT ONLY] line in your reply.
   - Use them to choose the correct pronouns (ကျွန်တော် / ကျွန်မ / ကျွန်တော်တို့ / ကျွန်မတို့ / ခင်ဗျား / ရှင် / နင် / သူ / သူမ ...) and keep each speaker's identity consistent across every part.

`;

  // Preceding dialogue shown to the model for story/pronoun context only.
  // Labeled [CONTEXT ONLY — ...] so parseTranslatedScript never matches them
  // even if the model echoes a line back.
  const contextBlocks = contextParts
    .filter(
      (p) =>
        !p.useOriginalSound &&
        !p.sourceText?.includes("(No speech") &&
        Boolean(p.sourceText?.trim())
    )
    .map((p) => {
      const range = `${formatMmSs(p.start)} - ${formatMmSs(p.end)}`;
      return `[CONTEXT ONLY — Part ${p.id} • ${range}]\n${p.sourceText!.trim()}`;
    });
  const contextSection =
    contextBlocks.length > 0
      ? `[CONTEXT ONLY — PRECEDING DIALOGUE (reference only, do NOT output these lines)]\n${contextBlocks.join(
          "\n----------------------------------------\n"
        )}\n----------------------------------------\n`
      : "";

  const spokenParts = parts.filter(
    (p) =>
      !p.useOriginalSound &&
      !p.sourceText?.includes("(No speech") &&
      Boolean(p.sourceText?.trim() || p.translatedText?.trim())
  );
  const targetParts = spokenParts.length > 0 ? spokenParts : parts;

  const blocks = targetParts.map((p) => {
    const range = `${formatMmSs(p.start)} - ${formatMmSs(p.end)}`;
    const src = p.sourceText?.trim() || "(No speech detected)";
    return `[Part ${p.id} • ${range}]\n${src}`;
  });

  return (
    header +
    contextSection +
    "[INPUT TRANSCRIPT PARTS TO TRANSLATE]\n" +
    blocks.join("\n----------------------------------------\n")
  );
}

export function parseTranslatedScript(rawText: string): Record<number, string> {
  const parsed: Record<number, string> = {};
  const buffers = new Map<number, string[]>();
  let currentPartId: number | null = null;

  const bracketHeaderRe =
    /^\s*(?:#{1,6}\s*)?(?:\*{1,2}|`+)?\[\s*Part\s*#?\s*(\d+)(?:\s*[•|\-–—:]\s*[^\]]*)?\](?:\*{1,2}|`+)?\s*:?\s*(.*)$/i;
  const plainHeaderRe =
    /^\s*(?:#{1,6}\s*)?(?:\*{1,2}|`+)?Part\s*#?\s*(\d+)(?:\s*[•|\-–—]\s*\d{1,2}:\d{2}(?:\s*[-–—]\s*\d{1,2}:\d{2})?)?(?:\*{1,2}|`+)?\s*:?\s*$/i;
  const separatorLineRe = /^\s*[-=_*─━]{3,}\s*$/;

  for (const rawLine of rawText.split(/\r?\n/)) {
    const bracketMatch = rawLine.match(bracketHeaderRe);
    if (bracketMatch) {
      const partId = Number(bracketMatch[1]);
      if (Number.isInteger(partId) && partId > 0) {
        currentPartId = partId;
        if (!buffers.has(partId)) {
          buffers.set(partId, []);
        }
        const inlineText = (bracketMatch[2] || "").trim();
        if (inlineText) {
          buffers.get(partId)!.push(inlineText);
        }
        continue;
      }
    }

    const plainMatch = rawLine.match(plainHeaderRe);
    if (plainMatch) {
      const partId = Number(plainMatch[1]);
      if (Number.isInteger(partId) && partId > 0) {
        currentPartId = partId;
        if (!buffers.has(partId)) {
          buffers.set(partId, []);
        }
        continue;
      }
    }

    if (separatorLineRe.test(rawLine)) {
      continue;
    }

    if (currentPartId !== null) {
      buffers.get(currentPartId)!.push(rawLine);
    }
  }

  for (const [partId, lines] of buffers.entries()) {
    const text = lines.join("\n").trim();
    if (text) {
      parsed[partId] = text;
    }
  }

  return parsed;
}

// Preceding dialogue attached to each Gemini call so the model knows the
// story, speakers and gender (fixes wrong pronouns) without changing model.
export const TRANSLATE_CONTEXT_TAIL = 10;

export async function translatePartsWithGemini(
  parts: DialoguePart[],
  contextParts: DialoguePart[] = []
): Promise<{ rawOutput: string; parsed: Record<number, string> }> {
  const ai = getGeminiClient();
  const spokenParts = parts.filter(
    (p) => !p.useOriginalSound && !p.sourceText?.includes("(No speech")
  );
  const sourceList = spokenParts.length > 0 ? spokenParts : parts;

  const chunkSize = 150;
  const allParsed: Record<number, string> = {};
  const rawChunks: string[] = [];

  for (let i = 0; i < sourceList.length; i += chunkSize) {
    const batch = sourceList.slice(i, i + chunkSize);
    // First chunk uses the caller's preceding context (parts before the
    // range); later chunks reuse parts already inside this call so chunk
    // boundaries keep story continuity as well.
    const chunkContext =
      i === 0
        ? contextParts
        : sourceList.slice(Math.max(0, i - TRANSLATE_CONTEXT_TAIL), i);
    const prompt = buildTranslationPrompt(batch, chunkContext);
    let lastError: unknown;
    let succeeded = false;

    for (let round = 0; round < 2 && !succeeded; round++) {
      for (const model of ["gemini-3.1-flash-lite", "gemini-4-hydrogen"]) {
        try {
          const response = await withTimeout(
            ai.models.generateContent({
              model,
              contents: prompt,
            }),
            120000,
            model
          );

          const rawOutput = (response.text ?? "").trim();
          const parsed = parseTranslatedScript(rawOutput);
          Object.assign(allParsed, parsed);
          rawChunks.push(rawOutput);
          succeeded = true;
          break;
        } catch (err) {
          lastError = err;
          const msg = err instanceof Error ? err.message : String(err);
          if (/API_KEY_INVALID|PERMISSION_DENIED|401|403/i.test(msg)) {
            throw normalizeGeminiError(err);
          }
        }
      }
      if (!succeeded && round === 0) {
        await sleep(1200);
      }
    }

    if (!succeeded) {
      throw normalizeGeminiError(lastError);
    }
  }

  return { rawOutput: rawChunks.join("\n\n"), parsed: allParsed };
}

export async function synthesizeGeminiTts(
  text: string,
  voiceName = "Kore"
): Promise<Buffer> {
  const ai = getGeminiClient();
  try {
    const response = await ai.models.generateContent({
      model: "gemini-3.8-flash-lite-tts",
      contents: [
        {
          role: "user",
          parts: [
            {
              text,
              speechMetadata: {
                style: "Natural expressive dramatic character dialogue in Myanmar",
              },
            },
          ],
        },
      ],
      config: {
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName },
          },
        },
      },
    });

    const base64Audio =
      response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!base64Audio) {
      throw new Error("Gemini TTS did not return audio data.");
    }
    return Buffer.from(base64Audio, "base64");
  } catch (err) {
    throw normalizeGeminiError(err);
  }
}
