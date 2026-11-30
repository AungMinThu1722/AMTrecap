export type AspectRatioKey = "9:16" | "3:4" | "16:9" | "1:1" | "4:5" | "original";

export interface StudioSettings {
  aspectRatio: AspectRatioKey;
  fitMode: "fit" | "fill";
  enableBlur: boolean;
  blurStyle: "box" | "filmstrip";
  blurX: number;
  blurY: number;
  blurW: number;
  blurH: number;
  blurStrength: number;
  voice: string;
  speechSpeed: number;
  enableSubtitles: boolean;
  subOverBlur: boolean;
  fontName: "Noto Sans Myanmar" | "Noto Serif Myanmar";
  textColor: string;
  strokeColor: string;
  strokeWidth: number;
  boxOpacity: number;
  mirrorVideo: boolean;
  enableBorder: boolean;
  borderColor: string;
  borderWidth: number;
  enableFreezeFrame: boolean;
  freezeInterval: number;
  freezeDuration: number;
  zoomPower: number;
  logoSize: number;
  logoShape: "original" | "circle" | "square";
  logoX: number;
  logoY: number;
  bgmVolume: number;
}

export const DEFAULT_SETTINGS: StudioSettings = {
  aspectRatio: "9:16",
  fitMode: "fit",
  enableBlur: true,
  blurStyle: "box",
  blurX: 8,
  blurY: 74,
  blurW: 84,
  blurH: 15,
  blurStrength: 60,
  voice: "my-MM-ThihaNeural",
  speechSpeed: 1.0,
  enableSubtitles: true,
  subOverBlur: true,
  fontName: "Noto Sans Myanmar",
  textColor: "#FFFFFF",
  strokeColor: "#000000",
  strokeWidth: 3.0,
  boxOpacity: 0,
  mirrorVideo: false,
  enableBorder: false,
  borderColor: "#E2E8F0",
  borderWidth: 4,
  enableFreezeFrame: false,
  freezeInterval: 6,
  freezeDuration: 2,
  zoomPower: 1.15,
  logoSize: 16,
  logoShape: "circle",
  logoX: 78,
  logoY: 5,
  bgmVolume: 18,
};

export interface DialoguePart {
  id: number;
  start: number;
  end: number;
  duration: number;
  sourceText: string;
  translatedText: string;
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

export interface VideoJobInfo {
  jobId: string;
  filename: string;
  width: number;
  height: number;
  duration: number;
  videoUrl: string;
}

export interface VoiceOption {
  id: string;
  name: string;
  lang: string;
  gender: "Male" | "Female";
  provider: "edge" | "gemini";
  sampleText: string;
}
