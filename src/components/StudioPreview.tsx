import React, { useEffect, useRef, useState } from "react";
import { Upload, Film, Loader2 } from "lucide-react";
import type { AspectRatioKey, StudioSettings, VideoJobInfo } from "../types/studio";
import { colorPresetCss } from "../types/studio";

// Mirrors server/previewTranscode.ts previewStatusFor() response
type PreviewStatus = {
  status: "none" | "queued" | "converting" | "ready" | "failed";
  elapsedSec: number;
  tmpMB: number;
};

interface StudioPreviewProps {
  job: VideoJobInfo | null;
  logoUrl: string | null;
  gifUrl: string | null;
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

// Frame sizes implied by the container classes above. The subtitle preview
// uses the same "fraction of the frame's short side" model as the renderer,
// so what is shown here matches the exported clip (the blur box is no limit).
const PREVIEW_FRAME_SIZE: Record<AspectRatioKey, [number, number]> = {
  "9:16": [Math.round((540 * 9) / 16), 540],
  "3:4": [Math.round((520 * 3) / 4), 520],
  "16:9": [720, 405],
  "1:1": [480, 480],
  "4:5": [Math.round((510 * 4) / 5), 510],
  original: [720, 405],
};

export function StudioPreview({
  job,
  logoUrl,
  gifUrl,
  settings,
  onUpdateSetting,
  onUploadVideo,
  onLoadSampleVideo,
  isBusy,
}: StudioPreviewProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [dragTarget, setDragTarget] = useState<"mainBlur" | "logoBlur" | "watermark" | null>(null);
  // The <video> stays hidden until it proves it can decode the source.
  // Chromium renders its own "No video with supported format..." error
  // text inside the element when it can't - that must never be visible,
  // so we start "broken" and only reveal on a real video track.
  const [previewRetry, setPreviewRetry] = useState(0);
  const [previewBroken, setPreviewBroken] = useState(true);
  const [previewStatus, setPreviewStatus] = useState<PreviewStatus | null>(null);
  const previewRetryTimer = useRef<number | null>(null);
  const previewUrl = job?.videoUrl ?? "";
  const jobId = job?.jobId ?? "";
  useEffect(() => {
    setPreviewRetry(0);
    setPreviewBroken(true);
    setPreviewStatus(null);
    return () => {
      if (previewRetryTimer.current !== null) {
        window.clearTimeout(previewRetryTimer.current);
        previewRetryTimer.current = null;
      }
    };
  }, [previewUrl]);
  // Poll conversion progress while the preview is broken (a 404 during a
  // rolling update just keeps the previous status copy on screen).
  useEffect(() => {
    if (!previewBroken || !jobId) return;
    let alive = true;
    const tick = async () => {
      try {
        const res = await fetch(`/api/preview-status/${jobId}`);
        if (!res.ok) return;
        const data = (await res.json()) as PreviewStatus;
        if (alive) setPreviewStatus(data);
      } catch {
        // transient - keep last known status
      }
    };
    void tick();
    const id = window.setInterval(() => void tick(), 3000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [previewBroken, jobId]);
  // Shared by onError and the "metadata loaded but no video track" case
  // (Chromium silently falls back to audio-only for some codec/container
  // combos instead of firing an error).
  const schedulePreviewRetry = () => {
    if (previewRetry >= 360 || previewRetryTimer.current !== null) return;
    previewRetryTimer.current = window.setTimeout(() => {
      previewRetryTimer.current = null;
      setPreviewRetry((r) => r + 1);
    }, 5000);
  };
  const [previewSampleText, setPreviewSampleText] = useState(
    "မင်းဘာလို့ ငါ့နောက်ကို တောက်လျှောက် လိုက်နေတာလဲ!"
  );

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragTarget || !frameRef.current) return;
    const rect = frameRef.current.getBoundingClientRect();
    if (dragTarget === "mainBlur") {
      const relX = ((e.clientX - rect.left) / rect.width) * 100 - settings.blurW / 2;
      const relY = ((e.clientY - rect.top) / rect.height) * 100 - settings.blurH / 2;
      onUpdateSetting("blurX", Math.round(Math.max(0, Math.min(100 - settings.blurW, relX))));
      onUpdateSetting("blurY", Math.round(Math.max(0, Math.min(100 - settings.blurH, relY))));
    } else if (dragTarget === "logoBlur") {
      const relX = ((e.clientX - rect.left) / rect.width) * 100 - settings.logoBlurW / 2;
      const relY = ((e.clientY - rect.top) / rect.height) * 100 - settings.logoBlurH / 2;
      onUpdateSetting("logoBlurX", Math.round(Math.max(0, Math.min(100 - settings.logoBlurW, relX))));
      onUpdateSetting("logoBlurY", Math.round(Math.max(0, Math.min(100 - settings.logoBlurH, relY))));
    } else if (dragTarget === "watermark") {
      const relX = ((e.clientX - rect.left) / rect.width) * 100;
      const relY = ((e.clientY - rect.top) / rect.height) * 100;
      onUpdateSetting("watermarkX", Math.round(Math.max(5, Math.min(95, relX))));
      onUpdateSetting("watermarkY", Math.round(Math.max(5, Math.min(95, relY))));
    }
  };

  // Auto or manual font size preview matching the renderer's model (relative
  // to the frame's short side; a small blur box never shrinks the font).
  const [previewFrameW, previewFrameH] = PREVIEW_FRAME_SIZE[settings.aspectRatio];
  const previewShort = Math.min(previewFrameW, previewFrameH);
  const previewFontSize = settings.autoFontSize
    ? Math.max(10, Math.round(previewShort * 0.055))
    : Math.max(10, Math.round((settings.manualFontSize / 1080) * previewFrameW));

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
              e.target.value = "";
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
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums text-indigo-300">{settings.resolution}</span>
        </div>
        <label className="text-xs font-medium text-indigo-400 hover:text-indigo-300 cursor-pointer whitespace-nowrap shrink-0">
          Replace Video
          <input
            type="file"
            accept="video/*"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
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
          onPointerUp={() => setDragTarget(null)}
          onPointerLeave={() => setDragTarget(null)}
          className={`relative bg-black overflow-hidden rounded-lg shadow-2xl flex items-center justify-center select-none ${
            ASPECT_CONTAINER_CLASS[settings.aspectRatio]
          }`}
        >
          <video
            key={job.videoUrl}
            src={
              previewRetry > 0
                ? `${previewUrl}${previewUrl.includes("?") ? "&" : "?"}r=${previewRetry}`
                : previewUrl
            }
            controls
            onError={() => {
              setPreviewBroken(true);
              schedulePreviewRetry();
            }}
            onLoadedMetadata={(e) => {
              // videoWidth 0 = Chromium fell back to audio-only (codec it
              // can't decode) -> keep retrying. A real video track means
              // the preview is playable even before the user presses
              // play (no autoplay), so reveal it right away.
              if (e.currentTarget.videoWidth === 0) {
                setPreviewBroken(true);
                schedulePreviewRetry();
              } else {
                setPreviewBroken(false);
              }
            }}
            onPlaying={(e) => {
              if (e.currentTarget.videoWidth > 0) setPreviewBroken(false);
            }}
            style={{
              // Hidden (not merely covered) while unplayable so Chromium's
              // native error text inside <video> can never show through.
              visibility: previewBroken ? "hidden" : "visible",
              filter: colorPresetCss(
                settings.colorPreset ?? "none",
                settings.colorIntensity ?? 100
              ),
            }}
            className={`w-full h-full ${
              settings.fitMode === "fill" ? "object-cover" : "object-contain"
            } ${settings.mirrorVideo ? "-scale-x-100" : ""}`}
          />

          {/* Opaque overlay from first paint until the source is proven
              playable - covers the whole frame so the browser's
              "No video with supported format..." error never appears. */}
          {previewBroken && (
            <div className="absolute inset-0 flex items-center justify-center bg-[#090D14] pointer-events-none">
              <div className="text-center px-6">
                <div className="text-sm text-slate-200">
                  {previewStatus?.status === "failed"
                    ? "Preview conversion failed"
                    : "Preparing browser preview…"}
                </div>
                <div className="text-xs text-slate-400 mt-1.5">
                  {previewStatus?.status === "converting"
                    ? `HEVC → H.264 conversion running on server — ${previewStatus.elapsedSec}s${
                        previewStatus.tmpMB ? ` · ${previewStatus.tmpMB}MB written` : ""
                      }`
                    : previewStatus?.status === "failed"
                      ? "Use Replace Video with an MP4 (H.264) file"
                      : previewStatus?.status === "ready" ||
                          previewStatus?.status === "none"
                        ? "Loading video…"
                        : "Checking video compatibility…"}
                </div>
                {previewStatus?.status === "converting" && (
                  <div className="text-[11px] text-slate-500 mt-1.5">
                    Starts automatically when ready — long videos take a few minutes
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Inset Video Border Frame Preview — border-radius mirrors the
              render's rounded corners (~0.7x stroke width) */}
          {settings.enableBorder && (settings.borderStyle ?? "solid") === "solid" && (
            <div
              style={{
                inset: `${Math.round((settings.borderGap ?? 14) * 0.3)}px`,
                borderWidth: `${Math.max(1, Math.round((settings.borderWidth || 6) * 0.45))}px`,
                borderColor: settings.borderColor,
                borderStyle: "solid",
                borderRadius: `${Math.max(2, Math.round((settings.borderWidth || 6) * 0.45 * 0.7))}px`,
              }}
              className="absolute pointer-events-none opacity-90"
            />
          )}

          {/* Frosted (Prisma) blur frame preview — four strips so the
              backdrop-filter only blurs the stroke band, not the video;
              outer corners rounded, inner junctions stay flush */}
          {settings.enableBorder && settings.borderStyle === "blur" && (() => {
            const gap = Math.round((settings.borderGap ?? 14) * 0.3);
            const bw = Math.max(2, Math.round((settings.borderWidth || 6) * 0.45));
            const r = Math.max(2, Math.round(bw * 0.7));
            const base = {
              position: "absolute" as const,
              pointerEvents: "none" as const,
              backdropFilter: "blur(6px)",
              WebkitBackdropFilter: "blur(6px)",
              background: "rgba(255,255,255,0.10)",
            };
            return (
              <>
                <div
                  style={{
                    ...base,
                    top: gap, left: gap, right: gap, height: bw,
                    borderRadius: `${r}px ${r}px 0 0`,
                  }}
                />
                <div
                  style={{
                    ...base,
                    bottom: gap, left: gap, right: gap, height: bw,
                    borderRadius: `0 0 ${r}px ${r}px`,
                  }}
                />
                <div style={{ ...base, top: gap + bw, bottom: gap + bw, left: gap, width: bw }} />
                <div style={{ ...base, top: gap + bw, bottom: gap + bw, right: gap, width: bw }} />
              </>
            );
          })()}

          {/* Independent Draggable Logo / Title Blur Box */}
          {settings.enableLogoBlur && (
            <div
              onPointerDown={(e) => {
                e.stopPropagation();
                setDragTarget("logoBlur");
              }}
              title="Drag to reposition Logo / Title Blur Box"
              style={{
                left: `${settings.logoBlurX}%`,
                top: `${settings.logoBlurY}%`,
                width: `${settings.logoBlurW}%`,
                height: `${settings.logoBlurH}%`,
                backdropFilter: `blur(${Math.max(4, Math.round((settings.logoBlurStrength ?? 60) / 4))}px)`,
                backgroundColor: "rgba(15, 23, 42, 0.32)",
              }}
              className="absolute cursor-move border border-violet-400/80 rounded flex items-center justify-center hover:border-violet-300"
            >
              <span className="text-[9px] font-semibold tracking-wider uppercase text-violet-200/90 pointer-events-none select-none">
                LOGO BLUR
              </span>
            </div>
          )}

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

          {/* GIF Overlay (e.g. subscribe button) — independent of the logo */}
          {gifUrl && (
            <img
              src={gifUrl}
              alt="GIF overlay"
              style={{
                left: `${settings.gifX}%`,
                top: `${settings.gifY}%`,
                width: `${settings.gifSize}%`,
              }}
              className="absolute pointer-events-none object-contain drop-shadow-md"
            />
          )}

          {/* Draggable Faint Text Watermark Preview */}
          {settings.enableWatermark && settings.watermarkText.trim() && (
            <div
              onPointerDown={(e) => {
                e.stopPropagation();
                setDragTarget("watermark");
              }}
              title="Drag to reposition watermark"
              style={{
                left: `${settings.watermarkX}%`,
                top: `${settings.watermarkY}%`,
                transform: "translate(-50%, -50%)",
                opacity: Math.max(0.1, Math.min(0.9, settings.watermarkOpacity / 100)),
                fontSize: `${Math.max(9, Math.round(settings.watermarkSize * 0.38))}px`,
                fontFamily: settings.fontName,
                textShadow: "0 1px 2px rgba(0,0,0,0.65)",
              }}
              className="absolute cursor-move font-semibold text-white whitespace-nowrap select-none px-1.5 py-0.5 rounded border border-transparent hover:border-white/25"
            >
              {settings.watermarkText}
            </div>
          )}

          {/* Draggable Blur Overlay Mask */}
          {settings.enableBlur && (
            <div
              onPointerDown={(e) => {
                e.stopPropagation();
                setDragTarget("mainBlur");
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
                    WebkitTextStroke:
                      settings.strokeWidth > 0
                        ? `${(settings.strokeWidth * 0.7).toFixed(1)}px ${settings.strokeColor}`
                        : "0px transparent",
                    paintOrder: "stroke fill",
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
                  WebkitTextStroke:
                    settings.strokeWidth > 0
                      ? `${(settings.strokeWidth * 0.7).toFixed(1)}px ${settings.strokeColor}`
                      : "0px transparent",
                  paintOrder: "stroke fill",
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
