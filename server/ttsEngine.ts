import { execFile } from "child_process";
import { promisify } from "util";
import fs from "fs";
import path from "path";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import { formatFfmpegError, getFfmpegBin, getFfprobeBin } from "./ffmpegPath.ts";
import type { VoiceOption } from "./types.ts";

const execFileAsync = promisify(execFile);

export const AVAILABLE_VOICES: VoiceOption[] = [
  {
    id: "my-MM-ThihaNeural",
    name: "မြန်မာ - Thiha (Male)",
    lang: "my-MM",
    gender: "Male",
    provider: "edge",
    sampleText: "မင်္ဂလာပါ၊ ဒီဇာတ်လမ်းလေးကို အတူတူ ကြည့်ရှုလိုက်ကြရအောင်။",
  },
  {
    id: "my-MM-NilarNeural",
    name: "မြန်မာ - Nilar (Female)",
    lang: "my-MM",
    gender: "Female",
    provider: "edge",
    sampleText: "မင်္ဂလာပါရှင်၊ အခုတစ်ခါမှာတော့ စိတ်ဝင်စားစရာ အပိုင်းလေးကို တင်ဆက်ပေးပါမယ်။",
  },
  {
    id: "fr-FR-RemyMultilingualNeural",
    name: "Remy (Multilingual)",
    lang: "Multilingual",
    gender: "Male",
    provider: "edge",
    sampleText: "မင်္ဂလာပါ၊ ကျွန်တော်က Remy ပါ။ စကားပြောအသံ နမူနာ ဖြစ်ပါတယ်။",
  },
  {
    id: "de-DE-FlorianMultilingualNeural",
    name: "Florian (Multilingual)",
    lang: "Multilingual",
    gender: "Male",
    provider: "edge",
    sampleText: "မင်္ဂလာပါ၊ ကျွန်တော်က Florian ပါ။ စကားပြောအသံ နမူနာ ဖြစ်ပါတယ်။",
  },
  {
    id: "it-IT-GiuseppeMultilingualNeural",
    name: "Giuseppe (Multilingual)",
    lang: "Multilingual",
    gender: "Male",
    provider: "edge",
    sampleText: "မင်္ဂလာပါ၊ ကျွန်တော်က Giuseppe ပါ။ သဘာဝကျတဲ့ AI အသံနမူနာ ဖြစ်ပါတယ်။",
  },
  {
    id: "en-US-AndrewMultilingualNeural",
    name: "Andrew (Multilingual)",
    lang: "Multilingual",
    gender: "Male",
    provider: "edge",
    sampleText: "မင်္ဂလာပါ၊ ကျွန်တော်က Andrew ပါ။ စကားပြောအသံ နမူနာ ဖြစ်ပါတယ်။",
  },
  {
    id: "en-US-BrianMultilingualNeural",
    name: "Brian (Multilingual)",
    lang: "Multilingual",
    gender: "Male",
    provider: "edge",
    sampleText: "မင်္ဂလာပါ၊ ကျွန်တော်က Brian ပါ။ စကားပြောအသံ နမူနာ ဖြစ်ပါတယ်။",
  },
  {
    id: "en-US-AvaMultilingualNeural",
    name: "Ava (Multilingual)",
    lang: "Multilingual",
    gender: "Female",
    provider: "edge",
    sampleText: "မင်္ဂလာပါရှင်၊ ကျွန်မက Ava ပါ။ စကားပြောအသံ နမူနာ ဖြစ်ပါတယ်။",
  },
  {
    id: "en-US-EmmaMultilingualNeural",
    name: "Emma (Multilingual)",
    lang: "Multilingual",
    gender: "Female",
    provider: "edge",
    sampleText: "မင်္ဂလာပါရှင်၊ ကျွန်မက Emma ပါ။ စကားပြောအသံ နမူနာ ဖြစ်ပါတယ်။",
  },
  {
    id: "fr-FR-VivienneMultilingualNeural",
    name: "Vivienne (Multilingual)",
    lang: "Multilingual",
    gender: "Female",
    provider: "edge",
    sampleText: "မင်္ဂလာပါရှင်၊ ကျွန်မက Vivienne ပါ။ စကားပြောအသံ နမူနာ ဖြစ်ပါတယ်။",
  },
  {
    id: "de-DE-SeraphinaMultilingualNeural",
    name: "Seraphina (Multilingual)",
    lang: "Multilingual",
    gender: "Female",
    provider: "edge",
    sampleText: "မင်္ဂလာပါရှင်၊ ကျွန်မက Seraphina ပါ။ စကားပြောအသံ နမူနာ ဖြစ်ပါတယ်။",
  },
  {
    id: "en-AU-WilliamMultilingualNeural",
    name: "William (Multilingual)",
    lang: "Multilingual",
    gender: "Male",
    provider: "edge",
    sampleText: "မင်္ဂလာပါ၊ ကျွန်တော်က William ပါ။ စကားပြောအသံ နမူနာ ဖြစ်ပါတယ်။",
  },
  {
    id: "ko-KR-HyunsuMultilingualNeural",
    name: "Hyunsu (Multilingual)",
    lang: "Multilingual",
    gender: "Male",
    provider: "edge",
    sampleText: "မင်္ဂလာပါ၊ ကျွန်တော်က Hyunsu ပါ။ စကားပြောအသံ နမူနာ ဖြစ်ပါတယ်။",
  },
  {
    id: "pt-BR-ThalitaMultilingualNeural",
    name: "Thalita (Multilingual)",
    lang: "Multilingual",
    gender: "Female",
    provider: "edge",
    sampleText: "မင်္ဂလာပါရှင်၊ ကျွန်မက Thalita ပါ။ စကားပြောအသံ နမူနာ ဖြစ်ပါတယ်။",
  },
];

export async function getMediaInfo(filePath: string): Promise<{
  duration: number;
  width: number;
  height: number;
}> {
  let stdout = "";
  try {
    const res = await execFileAsync(getFfprobeBin(), [
      "-v",
      "quiet",
      "-print_format",
      "json",
      "-show_format",
      "-show_streams",
      filePath,
    ]);
    stdout = res.stdout;
  } catch (err) {
    throw formatFfmpegError(err);
  }
  const data = JSON.parse(stdout);
  const duration = Number(data?.format?.duration || 0);
  const videoStream = Array.isArray(data?.streams)
    ? data.streams.find((s: { codec_type?: string }) => s.codec_type === "video")
    : undefined;
  return {
    duration: Number.isFinite(duration) ? duration : 0,
    width: Number(videoStream?.width || 1080),
    height: Number(videoStream?.height || 1920),
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`));
    }, ms);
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

export async function generateTtsAudio(
  text: string,
  voiceId: string,
  outputPath: string,
  speedRate = 1.0
): Promise<{ duration: number; engineUsed: string }> {
  const cleanText = text.trim();
  if (!cleanText) {
    return { duration: 0, engineUsed: "none" };
  }

  const outDir = path.dirname(outputPath);
  fs.mkdirSync(outDir, { recursive: true });

  const resolvedVoice = voiceId.startsWith("gemini-")
    ? "it-IT-GiuseppeMultilingualNeural"
    : voiceId;

  const ratePct = Math.round((speedRate - 1) * 100);
  const rateStr = ratePct >= 0 ? `+${ratePct}%` : `${ratePct}%`;

  let lastError: unknown;
  const MAX_ATTEMPTS = 3;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const tempDir = path.join(
      outDir,
      `edge_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    );
    const tts = new MsEdgeTTS({
      connectionTimeoutMs: 12000,
      synthesisTimeoutMs: 22000,
    });

    try {
      fs.mkdirSync(tempDir, { recursive: true });

      const audioFilePath = await withTimeout(
        (async () => {
          await tts.setMetadata(
            resolvedVoice,
            OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3
          );
          const result = await tts.toFile(tempDir, cleanText, {
            rate: rateStr,
          });
          return result.audioFilePath;
        })(),
        45000,
        "Edge TTS synthesis"
      );

      try {
        await execFileAsync(
          getFfmpegBin(),
          [
            "-y",
            "-i",
            audioFilePath,
            "-ar",
            "24000",
            "-ac",
            "1",
            outputPath,
          ],
          { timeout: 20000 }
        );
      } catch (ffErr) {
        throw formatFfmpegError(ffErr);
      }

      const info = await getMediaInfo(outputPath);
      if (info.duration > 0) {
        return { duration: info.duration, engineUsed: "edge-tts" };
      }
      throw new Error("Edge TTS generated an empty audio file.");
    } catch (err) {
      lastError = err;
      const errMsg = err instanceof Error ? err.message : String(err);
      const throttleLike =
        /403|429|too many|rate|throttl|closed|timed out|ECONNRESET|ETIMEDOUT|socket/i.test(
          errMsg
        );
      console.warn(
        `[tts] attempt ${attempt + 1}/${MAX_ATTEMPTS} failed (voice=${resolvedVoice}, ${cleanText.length} chars): ${errMsg}`
      );
      try {
        tts.close();
      } catch {
        // ignore close errors
      }
      if (attempt < MAX_ATTEMPTS - 1) {
        // Throttle-like errors get a longer, jittered cool-down so Edge has time
        // to recover instead of every retry failing instantly again.
        const baseMs = throttleLike ? 3000 : 1200;
        const delayMs =
          Math.min(baseMs * 2 ** attempt, 10000) + Math.round(Math.random() * 500);
        await new Promise((r) => setTimeout(r, delayMs));
      }
    } finally {
      try {
        tts.close();
      } catch {
        // ignore close errors
      }
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch (cleanupErr) {
        // Windows can throw EPERM while an orphaned writer still holds a file
        // handle. Cleanup must never overwrite a successful result or abort the
        // remaining retry attempts — schedule a delayed second try instead.
        const stale = tempDir;
        setTimeout(() => {
          try {
            fs.rmSync(stale, { recursive: true, force: true });
          } catch {
            // give up silently; next run's temp dirs are uniquely named
          }
        }, 3000);
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Edge TTS synthesis failed.");
}
