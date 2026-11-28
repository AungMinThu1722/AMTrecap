import { execFile } from "child_process";
import { promisify } from "util";
import fs from "fs";
import path from "path";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import { synthesizeGeminiTts } from "./geminiService.ts";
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
    id: "gemini-Kore",
    name: "Gemini Neural - Kore (Female)",
    lang: "my-MM",
    gender: "Female",
    provider: "gemini",
    sampleText: "မင်္ဂလာပါ၊ ဇာတ်ကွက်အသံသွင်း စမ်းသပ်မှု ဖြစ်ပါတယ်။",
  },
  {
    id: "gemini-Charon",
    name: "Gemini Neural - Charon (Male)",
    lang: "my-MM",
    gender: "Male",
    provider: "gemini",
    sampleText: "မင်္ဂလာပါ၊ ဇာတ်ကွက်အသံသွင်း စမ်းသပ်မှု ဖြစ်ပါတယ်။",
  },
  {
    id: "fr-FR-RemyMultilingualNeural",
    name: "Remy (Multilingual Male)",
    lang: "Multi",
    gender: "Male",
    provider: "edge",
    sampleText: "မင်္ဂလာပါ၊ စကားပြောအသံ နမူနာ ဖြစ်ပါတယ်။",
  },
  {
    id: "de-DE-FlorianMultilingualNeural",
    name: "Florian (Multilingual Male)",
    lang: "Multi",
    gender: "Male",
    provider: "edge",
    sampleText: "မင်္ဂလာပါ၊ စကားပြောအသံ နမူနာ ဖြစ်ပါတယ်။",
  },
];

export async function getMediaInfo(filePath: string): Promise<{
  duration: number;
  width: number;
  height: number;
}> {
  const { stdout } = await execFileAsync("ffprobe", [
    "-v",
    "quiet",
    "-print_format",
    "json",
    "-show_format",
    "-show_streams",
    filePath,
  ]);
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

  const isGeminiVoice = voiceId.startsWith("gemini-");

  if (!isGeminiVoice) {
    try {
      const tts = new MsEdgeTTS({
        connectionTimeoutMs: 6000,
        synthesisTimeoutMs: 8000,
      });
      await tts.setMetadata(
        voiceId,
        OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3
      );
      const ratePct = Math.round((speedRate - 1) * 100);
      const rateStr = ratePct >= 0 ? `+${ratePct}%` : `${ratePct}%`;

      const tempDir = path.join(outDir, `edge_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      fs.mkdirSync(tempDir, { recursive: true });
      const { audioFilePath } = await tts.toFile(tempDir, cleanText, {
        rate: rateStr,
      });

      // Convert MP3 to WAV for reliable FFmpeg mixing
      await execFileAsync("ffmpeg", [
        "-y",
        "-i",
        audioFilePath,
        "-ar",
        "24000",
        "-ac",
        "1",
        outputPath,
      ]);
      fs.rmSync(tempDir, { recursive: true, force: true });
      tts.close();

      const info = await getMediaInfo(outputPath);
      if (info.duration > 0) {
        return { duration: info.duration, engineUsed: "edge-tts" };
      }
    } catch (err) {
      console.warn("Edge TTS failed, falling back to Gemini TTS:", err);
    }
  }

  // Gemini TTS primary (if gemini-* selected) or automatic fallback
  const geminiVoiceName = isGeminiVoice ? voiceId.replace("gemini-", "") : "Kore";
  const wavBuffer = await synthesizeGeminiTts(cleanText, geminiVoiceName);
  const rawWav = outputPath + ".raw.wav";
  fs.writeFileSync(rawWav, wavBuffer);

  if (Math.abs(speedRate - 1.0) > 0.02) {
    const safeSpeed = Math.max(0.5, Math.min(2.0, speedRate));
    await execFileAsync("ffmpeg", [
      "-y",
      "-i",
      rawWav,
      "-filter:a",
      `atempo=${safeSpeed.toFixed(3)}`,
      outputPath,
    ]);
    fs.rmSync(rawWav, { force: true });
  } else {
    fs.renameSync(rawWav, outputPath);
  }

  const info = await getMediaInfo(outputPath);
  return { duration: info.duration, engineUsed: "gemini-tts" };
}
