export type AspectRatioKey = "9:16" | "3:4" | "16:9" | "1:1" | "4:5" | "original";
export type OutputResolution = "480p" | "720p" | "1080p";

export interface StudioSettings {
  aspectRatio: AspectRatioKey;
  resolution: OutputResolution;
  fitMode: "fit" | "fill";
  enableBlur: boolean;
  blurStyle: "box" | "filmstrip";
  blurX: number;
  blurY: number;
  blurW: number;
  blurH: number;
  blurStrength: number;
  enableLogoBlur: boolean;
  logoBlurX: number;
  logoBlurY: number;
  logoBlurW: number;
  logoBlurH: number;
  logoBlurStrength: number;
  voice: string;
  speechSpeed: number;
  enableSubtitles: boolean;
  subOverBlur: boolean;
  autoFontSize: boolean;
  manualFontSize: number;
  fontName: string;
  textColor: string;
  strokeColor: string;
  strokeWidth: number;
  boxOpacity: number;
  mirrorVideo: boolean;
  enableBorder: boolean;
  borderColor: string;
  borderWidth: number;
  borderGap: number;
  borderStyle: "solid" | "blur";
  enableFreezeFrame: boolean;
  freezeInterval: number;
  freezeDuration: number;
  zoomPower: number;
  randomZoom: boolean;
  logoSize: number;
  logoShape: "original" | "circle" | "square";
  logoX: number;
  logoY: number;
  bgmVolume: number;
  enableWatermark: boolean;
  watermarkText: string;
  watermarkOpacity: number;
  watermarkSize: number;
  watermarkX: number;
  watermarkY: number;
}

export const DEFAULT_SETTINGS: StudioSettings = {
  aspectRatio: "9:16",
  resolution: "1080p",
  fitMode: "fit",
  enableBlur: true,
  blurStyle: "box",
  blurX: 8,
  blurY: 74,
  blurW: 84,
  blurH: 15,
  blurStrength: 60,
  enableLogoBlur: false,
  logoBlurX: 68,
  logoBlurY: 4,
  logoBlurW: 28,
  logoBlurH: 8,
  logoBlurStrength: 60,
  voice: "my-MM-ThihaNeural",
  speechSpeed: 1.0,
  enableSubtitles: true,
  subOverBlur: true,
  autoFontSize: true,
  manualFontSize: 40,
  fontName: "Noto Sans Myanmar",
  textColor: "#FFFFFF",
  strokeColor: "#000000",
  strokeWidth: 3.0,
  boxOpacity: 0,
  mirrorVideo: false,
  enableBorder: false,
  borderColor: "#E2E8F0",
  borderWidth: 6,
  borderGap: 14,
  borderStyle: "solid",
  enableFreezeFrame: false,
  freezeInterval: 6,
  freezeDuration: 1,
  zoomPower: 1.25,
  randomZoom: false,
  logoSize: 16,
  logoShape: "circle",
  logoX: 78,
  logoY: 5,
  bgmVolume: 18,
  enableWatermark: false,
  watermarkText: "@AMTrecap",
  watermarkOpacity: 25,
  watermarkSize: 28,
  watermarkX: 50,
  watermarkY: 48,
};

export interface DialoguePart {
  id: number;
  start: number;
  end: number;
  duration: number;
  sourceText: string;
  translatedText: string;
  useOriginalSound?: boolean;
  videoSpeed?: number | null;
  ttsUrl: string | null;
  ttsDuration?: number;
  renderedUrl: string | null;
  syncInfo?: {
    ttsDuration: number;
    finalDuration: number;
    audioTempo: number;
    videoSpeed: number;
  };
}

// Parts that should receive Edge TTS: speech text present and no
// original-sound opt-out. Shared by "Generate All" and "Generate Remaining".
export function isTtsEligible(part: DialoguePart): boolean {
  if (part.useOriginalSound) return false;
  const text = (part.translatedText || part.sourceText || "").trim();
  return Boolean(text) && !text.includes("(No speech");
}

export interface VideoJobInfo {
  jobId: string;
  filename: string;
  width: number;
  height: number;
  duration: number;
  videoUrl: string;
}

export interface FontOption {
  value: string;
  label: string;
  builtin?: boolean;
  url?: string;
}

export interface VoiceOption {
  id: string;
  name: string;
  lang: string;
  gender: "Male" | "Female";
  provider: "edge" | "gemini";
  sampleText: string;
}
