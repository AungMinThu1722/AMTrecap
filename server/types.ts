export type AspectRatioKey = "9:16" | "3:4" | "16:9" | "1:1" | "4:5" | "original";

export interface StudioSettings {
  aspectRatio: AspectRatioKey;
  fitMode: "fit" | "fill";
  enableBlur: boolean;
  blurStyle: "box" | "filmstrip";
  blurX: number; // % 0-80
  blurY: number; // % 0-90
  blurW: number; // % 20-100
  blurH: number; // % 5-40
  blurStrength: number; // 0-100
  voice: string;
  speechSpeed: number; // 0.8 - 1.4
  enableSubtitles: boolean;
  subOverBlur: boolean;
  fontName: "Noto Sans Myanmar" | "Noto Serif Myanmar";
  textColor: string;
  strokeColor: string;
  strokeWidth: number;
  boxOpacity: number; // 0 - 100
  mirrorVideo: boolean;
  enableBorder: boolean;
  borderColor: string;
  borderWidth: number;
  enableFreezeFrame: boolean;
  freezeInterval: number; // seconds
  freezeDuration: number; // seconds
  zoomPower: number; // 1.0 - 1.5
  logoSize: number; // % 5 - 35
  logoShape: "original" | "circle" | "square";
  logoX: number; // % 0 - 90
  logoY: number; // % 0 - 90
  bgmVolume: number; // 0 - 100
}

export interface DialoguePart {
  id: number;
  start: number;
  end: number;
  duration: number;
  sourceText: string;
  translatedText: string;
  ttsUrl: string | null;
  ttsDuration?: number;
  ttsCacheKey?: string;
  renderedUrl: string | null;
  syncInfo?: {
    ttsDuration: number;
    finalDuration: number;
    audioTempo: number;
    videoSpeed: number;
  };
}

export interface VideoJob {
  jobId: string;
  filename: string;
  videoPath: string;
  jobDir: string;
  width: number;
  height: number;
  duration: number;
  logoPath?: string;
  bgmPath?: string;
  parts: DialoguePart[];
  mergedUrl?: string | null;
  mergedDuration?: number;
}

export interface VoiceOption {
  id: string;
  name: string;
  lang: string;
  gender: "Male" | "Female";
  provider: "edge" | "gemini";
  sampleText: string;
}
