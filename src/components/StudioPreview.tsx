import React, { useRef, useState } from "react";
import { Upload, Film, Loader2 } from "lucide-react";
import type { AspectRatioKey, StudioSettings, VideoJobInfo } from "../types/studio";

interface StudioPreviewProps {
  job: VideoJobInfo | null;
  logoUrl: string | null;
  settings: StudioSettings;
  onUpdateSetting: <K extends keyof StudioSettings>(
    key: K,
    value: StudioSettings[K]
  ) => void;
  onUploadVideo: (file: File) => void;
  onLoadSampleVideo: () => void;
  isBusy: boolean;
}

const ASPECT_CONTAINER_CLASS: Record<AspectRatioKey, string> = {
  "9:16": "aspect-[9/16] h-[540px] max-w-full",
  "3:4": "aspect-[3/4] h-[520px] max-w-full",
  "16:9": "aspect-video w-full max-w-[720px]",
  "1:1": "aspect-square h-[480px] max-w-full",
  "4:5": "aspect-[4/5] h-[510px] max-w-full",
  original: "aspect-video w-full max-w-[720px]",
};

export function StudioPreview({
  job,
  logoUrl,
  settings,
  onUpdateSetting,
  onUploadVideo,
  onLoadSampleVideo,
  isBusy,
}: StudioPreviewProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [draggingBlur, setDraggingBlur] = useState(false);
  const [previewSampleText, setPreviewSampleText] = useState(
    "မင်းဘာလို့ ငါ့နောက်ကို တောက်လျှောက် လိုက်နေတာလဲ!"
  );

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingBlur || !frameRef.current) return;
    const rect = frameRef.current.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * 100 - settings.blurW / 2;
    const relY = ((e.clientY - rect.top) / rect.height) * 100 - settings.blurH / 2;
    onUpdateSetting("blurX", Math.round(Math.max(0, Math.min(100 - settings.blurW, relX))));
    onUpdateSetting("blurY", Math.round(Math.max(0, Math.min(100 - settings.blurH, relY))));
  };

  // Dynamic font size preview proportional to blur box width & text length
  const charLen = previewSampleText.trim().length;
  const previewFontSize =
    charLen > 85 ? 11 : charLen > 50 ? 13 : charLen > 24 ? 15 : 17;

  if (!job) {
    return (
      <div className="bg-[#111724] border border-slate-800/80 rounded-xl p-8 flex flex-col items-center justify-center min-h-[580px]">
        <label className="w-full max-w-lg border border-dashed border-slate-700 hover:border-indigo-500/70 bg-[#0D121C] rounded-xl p-10 flex flex-col items-center text-center cursor-pointer transition-colors">
          <div className="w-12 h-12 rounded-xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center mb-4">
            <Upload className="w-6 h-6 text-indigo-400" />
          </div>
          <h2 className="text-base font-semibold text-slate-100">
            Select Long-Form Chinese Video
          </h2>
          <p className="text-sm text-slate-400 mt-1.5 max-w-xs">
            Drop an MP4, MOV, MKV, or WebM drama clip here to open the live dubbing canvas.
          </p>
          <span className="mt-5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-medium text-white transition-colors whitespace-nowrap">
            Choose Video File
          </span>
          <input
            type="file"
            accept="video/*"
            disabled={isBusy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onUploadVideo(f);
            }}
            className="hidden"
          />
        </label>

        <div className="mt-6 flex flex-col items-center gap-2">
          <span className="text-xs text-slate-500">Or try immediately with a generated Chinese dialogue sample</span>
          <button
            type="button"
            disabled={isBusy}
            onClick={onLoadSampleVideo}
            className="px-4 py-2 rounded-lg bg-slate-800/90 hover:bg-slate-700/90 border border-slate-700 text-xs font-medium text-slate-200 flex items-center gap-2 transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            {isBusy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Film className="w-3.5 h-3.5 text-indigo-400" />
            )}
            Load Sample Chinese Drama Clip (14s)
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-[#111724] border border-slate-800/80 rounded-xl p-5 flex flex-col gap-4">
      {/* Clean unboxed metadata strip */}
      <div className="flex items-center justify-between gap-4 border-b border-slate-800/80 pb-3">
        <div className="flex items-center gap-2 text-xs text-slate-400 min-w-0">
          <span className="font-medium text-slate-200 truncate max-w-[260px]">
            {job.filename}
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">
            {job.width}×{job.height}
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">{job.duration}s</span>
        </div>
        <label className="text-xs font-medium text-indigo-400 hover:text-indigo-300 cursor-pointer whitespace-nowrap shrink-0">
          Replace Video
          <input
            type="file"
            accept="video/*"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onUploadVideo(f);
            }}
            className="hidden"
          />
        </label>
      </div>

      {/* Centered Preview Frame */}
      <div className="flex items-center justify-center bg-[#090D14] rounded-lg p-4 min-h-[520px] border border-slate-800/60">
        <div
          ref={frameRef}
          onPointerMove={handlePointerMove}
          onPointerUp={() => setDraggingBlur(false)}
          onPointerLeave={() => setDraggingBlur(false)}
          style={
            settings.enableBorder
              ? {
                  boxShadow: `inset 0 0 0 ${settings.borderWidth}px ${settings.borderColor}`,
                }
              : undefined
          }
          className={`relative bg-black overflow-hidden rounded-lg shadow-2xl flex items-center justify-center select-none ${
            ASPECT_CONTAINER_CLASS[settings.aspectRatio]
          }`}
        >
          <video
            key={job.videoUrl}
            src={job.videoUrl}
            controls
            className={`w-full h-full ${
              settings.fitMode === "fill" ? "object-cover" : "object-contain"
            } ${settings.mirrorVideo ? "-scale-x-100" : ""}`}
            style={
              settings.enableFreezeFrame
                ? { transform: `${settings.mirrorVideo ? "scaleX(-1) " : ""}scale(${settings.zoomPower})` }
                : undefined
            }
          />

          {/* Channel Logo Overlay */}
          {logoUrl && (
            <img
              src={logoUrl}
              alt="Channel Logo"
              style={{
                left: `${settings.logoX}%`,
                top: `${settings.logoY}%`,
                width: `${settings.logoSize}%`,
              }}
              className={`absolute pointer-events-none object-cover shadow-md ${
                settings.logoShape === "circle"
                  ? "rounded-full aspect-square"
                  : settings.logoShape === "square"
                  ? "rounded-md aspect-square"
                  : ""
              }`}
            />
          )}

          {/* Draggable Blur Overlay Mask */}
          {settings.enableBlur && (
            <div
              onPointerDown={(e) => {
                e.stopPropagation();
                setDraggingBlur(true);
              }}
              title="Drag to reposition Blur Box"
              style={{
                left: `${settings.blurX}%`,
                top: `${settings.blurY}%`,
                width: `${settings.blurW}%`,
                height: `${settings.blurH}%`,
                backdropFilter:
                  settings.blurStyle === "box"
                    ? `blur(${Math.max(4, Math.round(settings.blurStrength / 4))}px)`
                    : undefined,
                backgroundColor:
                  settings.blurStyle === "filmstrip"
                    ? "rgba(0, 0, 0, 0.82)"
                    : "rgba(15, 23, 42, 0.30)",
              }}
              className="absolute cursor-move border border-indigo-400/75 rounded flex items-center justify-center px-2.5 text-center transition-shadow hover:border-indigo-300"
            >
              {settings.enableSubtitles && settings.subOverBlur && (
                <span
                  style={{
                    color: settings.textColor,
                    fontSize: `${previewFontSize}px`,
                    fontFamily: settings.fontName,
                    textShadow: `0 0 ${settings.strokeWidth * 1.5}px ${settings.strokeColor}, 0 1px 2px rgba(0,0,0,0.9)`,
                    backgroundColor:
                      settings.boxOpacity > 0
                        ? `rgba(0,0,0,${settings.boxOpacity / 100})`
                        : "transparent",
                  }}
                  className="font-bold leading-snug px-1.5 py-0.5 rounded pointer-events-none"
                >
                  {previewSampleText}
                </span>
              )}
            </div>
          )}

          {/* Subtitle outside Blur Box when subOverBlur is off */}
          {settings.enableSubtitles && !settings.subOverBlur && (
            <div className="absolute bottom-[8%] left-[8%] right-[8%] flex justify-center pointer-events-none text-center">
              <span
                style={{
                  color: settings.textColor,
                  fontSize: `${previewFontSize}px`,
                  fontFamily: settings.fontName,
                  textShadow: `0 0 ${settings.strokeWidth * 1.5}px ${settings.strokeColor}`,
                  backgroundColor:
                    settings.boxOpacity > 0
                      ? `rgba(0,0,0,${settings.boxOpacity / 100})`
                      : "transparent",
                }}
                className="font-bold leading-snug px-2 py-0.5 rounded"
              >
                {previewSampleText}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Test Subtitle Auto-Fit Input */}
      <div className="flex items-center gap-3 pt-1">
        <label className="text-xs text-slate-400 whitespace-nowrap shrink-0">
          Preview Subtitle Text
        </label>
        <input
          type="text"
          value={previewSampleText}
          onChange={(e) => setPreviewSampleText(e.target.value)}
          placeholder="Type Myanmar text to preview Blur Box auto-fit..."
          className="flex-1 bg-[#0B0F17] border border-slate-800 focus:border-indigo-500 rounded-lg px-3 py-1.5 text-xs text-slate-200 outline-none"
        />
      </div>
    </div>
  );
}
