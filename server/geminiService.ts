import { GoogleGenAI } from "@google/genai";
import fs from "fs";
import type { DialoguePart } from "./types.ts";

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured in the environment.");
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

function formatMmSs(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export async function transcribeAudioChunk(
  wavPath: string,
  sourceLanguage = "zh"
): Promise<string> {
  const ai = getGeminiClient();
  const audioBuffer = fs.readFileSync(wavPath);
  const base64Audio = audioBuffer.toString("base64");

  const langMap: Record<string, string> = {
    zh: "Chinese (Mandarin)",
    en: "English",
    ja: "Japanese",
    th: "Thai",
    my: "Myanmar (Burmese)",
  };
  const langLabel = langMap[sourceLanguage] || "Chinese";

  const response = await ai.models.generateContent({
    model: "gemini-3.5-transcribe",
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: "audio/wav",
            data: base64Audio,
          },
        },
        {
          text: `Transcribe ONLY the spoken dialogue in ${langLabel} from this audio clip. Return ONLY the clean spoken text with no timestamps, no speaker labels, and no commentary. If there is no speech, return exactly: (No speech detected)`,
        },
      ],
    },
  });

  const text = (response.text ?? "").trim();
  return text || "(No speech detected)";
}

export function buildTranslationPrompt(parts: DialoguePart[]): string {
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

[INPUT TRANSCRIPT PARTS TO TRANSLATE]
`;

  const blocks = parts.map((p) => {
    const range = `${formatMmSs(p.start)} - ${formatMmSs(p.end)}`;
    const src = p.sourceText?.trim() || "(No speech detected)";
    return `[Part ${p.id} • ${range}]\n${src}`;
  });

  return header + blocks.join("\n----------------------------------------\n");
}

export function parseTranslatedScript(rawText: string): Record<number, string> {
  const blocks = rawText.split("----------------------------------------");
  const parsed: Record<number, string> = {};

  for (const rawBlock of blocks) {
    const block = rawBlock.trim();
    if (!block) continue;
    const match = block.match(/\[Part\s+(\d+)\s*•[^\]]+\]\s*([\s\S]*)/i);
    if (match) {
      const partId = Number(match[1]);
      const translatedLine = match[2].trim();
      if (Number.isInteger(partId) && translatedLine) {
        parsed[partId] = translatedLine;
      }
    }
  }
  return parsed;
}

export async function translatePartsWithGemini(
  parts: DialoguePart[]
): Promise<{ rawOutput: string; parsed: Record<number, string> }> {
  const ai = getGeminiClient();
  const prompt = buildTranslationPrompt(parts);

  const response = await ai.models.generateContent({
    model: "gemini-4-hydrogen",
    contents: prompt,
  });

  const rawOutput = (response.text ?? "").trim();
  const parsed = parseTranslatedScript(rawOutput);
  return { rawOutput, parsed };
}

export async function synthesizeGeminiTts(
  text: string,
  voiceName = "Kore"
): Promise<Buffer> {
  const ai = getGeminiClient();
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
}
