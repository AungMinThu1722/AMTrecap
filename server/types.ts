export type AspectRatioKey = "9:16" | "3:4" | "16:9" | "1:1" | "4:5" | "original";
export type OutputResolution = "480p" | "720p" | "1080p";

export interface StudioSettings {
  aspectRatio: AspectRatioKey;
  resolution: OutputResolution;
  fitMode: "fit" | "fill";
  enableBlur: boolean;
  blurStyle: "box" | "filmstrip";
  blurX: number; // % 0-80
  blurY: number; // % 0-90
  blurW: number; // % 20-100
  blurH: number; // % 5-40
  blurStrength: number; // 0-100
  enableLogoBlur: boolean;
  logoBlurX: number; // % 0-90
  logoBlurY: number; // % 0-90
  logoBlurW: number; // % 8-60
  logoBlurH: number; // % 4-30
  logoBlurStrength: number; // 15-100
  voice: string;
  speechSpeed: number; // 0.8 - 1.4
  enableSubtitles: boolean;
  subOverBlur: boolean;
  autoFontSize: boolean;
  manualFontSize: number; // 20 - 64
  fontName: string;
  textColor: string;
  strokeColor: string;
  strokeWidth: number;
  boxOpacity: number; // 0 - 100
  mirrorVideo: boolean;
  enableBorder: boolean;
  borderColor: string;
  borderWidth: number;
  borderGap: number; // px 0 - 48
  borderStyle: "solid" | "blur"; // solid color stroke vs frosted video blur (Prisma)
  colorPreset: "none" | "vintage" | "warm" | "cool" | "punchy" | "matte" | "mono";
  colorIntensity: number; // 0 - 100
  enableFreezeFrame: boolean;
  freezeInterval: number; // seconds (4, 6, 10, 20)
  freezeDuration: number; // seconds (1, 2, 3)
  zoomPower: number; // 1.0 - 1.5
  randomZoom?: boolean;
  logoSize: number; // % 5 - 35
  logoShape: "original" | "circle" | "square";
  logoX: number; // % 0 - 90
  logoY: number; // % 0 - 90
  /** Animated GIF overlay (e.g. subscribe button). Optional: absent = no GIF. */
  gifSize?: number; // % of frame width 4 - 40
  gifX?: number; // % 0 - 94
  gifY?: number; // % 0 - 94
  bgmVolume: number; // 0 - 100
  enableWatermark: boolean;
  watermarkText: string;
  watermarkOpacity: number; // % 10 - 70
  watermarkSize: number; // 18 - 64
  watermarkX: number; // % 0 - 90
  watermarkY: number; // % 0 - 90
}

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
  /** Animated GIF overlay (e.g. subscribe button), independent of the logo. */
  gifPath?: string;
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
