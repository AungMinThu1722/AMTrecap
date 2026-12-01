import React, { useState } from "react";
import {
  Play, Copy, ClipboardPaste, Sparkles, Download, CheckCircle2,
  Loader2, Check, Film, Volume2, Layers
} from "lucide-react";
import type { DialoguePart, OutputResolution } from "../types/studio";

interface MergedVideoInfo {
  url: string;
  duration: number;
  clipCount: number;
}

interface TranslationSyncViewProps {
  parts: DialoguePart[];
  selectedVoiceName: string;
  speechSpeed: number;
  resolution: OutputResolution;
  isBusy: boolean;
  ttsGeneratingId: number | null;
  renderingId: number | null;
  isMerging: boolean;
  mergedVideo: MergedVideoInfo | null;
  onChangeResolution: (res: OutputResolution) => void;
  onTranscribe: (language: string, workers: number) => void;
  onCopyAll: () => Promise<void>;
  onPasteAll: (rawText: string) => Promise<void>;
  onAutoTranslate: () => Promise<void>;
  onUpdatePartText: (partId: number, field: "sourceText" | "translatedText", val: string) => void;
  onGenerateTtsPart: (partId: number) => Promise<void>;
  onGenerateAllTts: () => Promise<void>;
  onRenderPart: (partId: number) => Promise<void>;
  onRenderAll: () => Promise<void>;
  onMergeAll: () => Promise<void>;
}

function formatMmSs(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function TranslationSyncView({
  parts,
  selectedVoiceName,
  speechSpeed,
  resolution,
  isBusy,
  ttsGeneratingId,
  renderingId,
  isMerging,
  mergedVideo,
  onChangeResolution,
  onTranscribe,
  onCopyAll,
  onPasteAll,
  onAutoTranslate,
  onUpdatePartText,
  onGenerateTtsPart,
  onGenerateAllTts,
  onRenderPart,
  onRenderAll,
  onMergeAll,
}: TranslationSyncViewProps) {
  const [sourceLang, setSourceLang] = useState("zh");
  const [workers, setWorkers] = useState(3);
  const [copied, setCopied] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pastedRaw, setPastedRaw] = useState("");
  const [previewVideoUrl, setPreviewVideoUrl] = useState<string | null>(null);

  const handleCopy = async () => {
    await onCopyAll();
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handlePasteConfirm = async () => {
    if (!pastedRaw.trim()) return;
    await onPasteAll(pastedRaw);
    setPasteOpen(false);
    setPastedRaw("");
  };

  const renderedCount = parts.filter((p) => Boolean(p.renderedUrl)).length;
  const isRunningAny = isBusy || ttsGeneratingId !== null || renderingId !== null || isMerging;

  return (
    <div className="space-y-6">
      {/* Control Toolbar */}
      <div className="bg-[#111724] border border-slate-800/80 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={sourceLang}
              onChange={(e) => setSourceLang(e.target.value)}
              className="bg-[#0B0F17] border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-200 outline-none"
            >
              <option value="zh">Source: Chinese</option>
              <option value="en">Source: English</option>
              <option value="ja">Source: Japanese</option>
              <option value="th">Source: Thai</option>
              <option value="my">Source: Myanmar</option>
            </select>

            <div className="flex items-center gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-lg text-xs">
              {[1, 2, 3, 4].map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setWorkers(w)}
                  className={`px-2.5 py-1 rounded font-mono tabular-nums transition-colors ${
                    workers === w
                      ? "bg-indigo-600 text-white"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {w}W
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={isRunningAny || parts.length === 0}
              onClick={() => onTranscribe(sourceLang, workers)}
              className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              Start Transcribing ({workers} Workers)
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={parts.length === 0}
              onClick={handleCopy}
              className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 flex items-center gap-1.5 whitespace-nowrap"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {copied ? "Copied Prompt" : "Copy All (+AI)"}
            </button>

            <button
              type="button"
              disabled={parts.length === 0}
              onClick={() => setPasteOpen(true)}
              className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 flex items-center gap-1.5 whitespace-nowrap"
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
              Paste All
            </button>

            <button
              type="button"
              disabled={isRunningAny || parts.length === 0}
              onClick={onAutoTranslate}
              className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Auto-Translate (Myanmar)
            </button>
          </div>
        </div>

        {/* Dedicated Edge TTS & Render Pipeline Bar */}
        <div className="pt-3 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
            <div>
              Voiceover Engine: <span className="text-slate-200 font-medium">{selectedVoiceName}</span>
              <span className="mx-1.5" aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{speechSpeed.toFixed(2)}x</span>
            </div>
            <div className="flex items-center gap-1.5 bg-[#0B0F17] border border-slate-800 rounded-lg px-2.5 py-1 text-slate-300">
              <span>Output</span>
              <select
                value={resolution}
                disabled={isRunningAny}
                onChange={(e) => onChangeResolution(e.target.value as OutputResolution)}
                className="bg-transparent text-slate-100 font-mono outline-none"
              >
                <option value="480p" className="bg-slate-900">480p</option>
                <option value="720p" className="bg-slate-900">720p</option>
                <option value="1080p" className="bg-slate-900">1080p</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isRunningAny || parts.length === 0}
              onClick={onGenerateAllTts}
              className="px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
            >
              {ttsGeneratingId !== null ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Volume2 className="w-3.5 h-3.5" />
              )}
              Generate Edge TTS (All)
            </button>

            <button
              type="button"
              disabled={isRunningAny || parts.length === 0}
              onClick={onRenderAll}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
            >
              <Film className="w-3.5 h-3.5" />
              Render All Clips
            </button>

            <button
              type="button"
              disabled={isRunningAny || renderedCount === 0}
              onClick={onMergeAll}
              className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
            >
              {isMerging ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Layers className="w-3.5 h-3.5" />
              )}
              {isMerging
                ? "Merging Clips..."
                : `Merge All Clips${renderedCount > 0 ? ` (${renderedCount})` : ""}`}
            </button>
          </div>
        </div>
      </div>

      {/* Merged Full Video Ready Bar */}
      {mergedVideo && (
        <div className="bg-emerald-950/35 border border-emerald-500/35 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <div className="text-sm font-semibold text-slate-100">
                Merged Full Video Ready
              </div>
              <div className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
                {mergedVideo.clipCount} clips merged · Total Duration {mergedVideo.duration}s
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setPreviewVideoUrl(mergedVideo.url)}
              className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-100 flex items-center gap-1.5 whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              Preview Merged Video
            </button>
            <a
              href={`${mergedVideo.url}&download=1`}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Download Full MP4
            </a>
          </div>
        </div>
      )}

      {/* Dialogue Parts Grid */}
      {parts.length === 0 ? (
        <div className="bg-[#111724] border border-slate-800/80 rounded-xl p-12 text-center text-sm text-slate-400">
          Split a video into dialogue parts first to start transcribing and dubbing.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {parts.map((part) => {
            const isTtsRunning = ttsGeneratingId === part.id;
            const isRenderingThis = renderingId === part.id;
            return (
              <div
                key={part.id}
                className="bg-[#111724] border border-slate-800/80 rounded-xl p-5 space-y-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-semibold text-slate-100">
                      Part #{part.id}
                    </span>
                    <span aria-hidden="true" className="text-slate-600">·</span>
                    <span className="font-mono tabular-nums text-slate-400">
                      {formatMmSs(part.start)} – {formatMmSs(part.end)} ({part.duration.toFixed(1)}s)
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isRunningAny}
                      onClick={() => onGenerateTtsPart(part.id)}
                      className="px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-45 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
                    >
                      {isTtsRunning ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          Edge TTS...
                        </>
                      ) : (
                        <>
                          <Volume2 className="w-3.5 h-3.5" />
                          Generate Edge TTS
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={isRunningAny}
                      onClick={() => onRenderPart(part.id)}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-45 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
                    >
                      {isRenderingThis ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          Rendering...
                        </>
                      ) : (
                        <>Render Clip</>
                      )}
                    </button>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">
                      Source Dialogue
                    </label>
                    <textarea
                      rows={2}
                      value={part.sourceText}
                      onChange={(e) =>
                        onUpdatePartText(part.id, "sourceText", e.target.value)
                      }
                      placeholder="Click 'Start Transcribing' or type source text..."
                      className="w-full bg-[#0B0F17] border border-slate-800 focus:border-slate-600 rounded-lg px-3 py-2 text-xs text-slate-200 outline-none resize-none"
                    />
                  </div>

                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">
                      Myanmar Dubbing Script (မြန်မာစကားပြော)
                    </label>
                    <textarea
                      rows={2}
                      value={part.translatedText}
                      onChange={(e) =>
                        onUpdatePartText(part.id, "translatedText", e.target.value)
                      }
                      placeholder="မြန်မာ ဘာသာပြန် စကားပြော..."
                      className="w-full bg-[#0B0F17] border border-slate-800 focus:border-indigo-500 rounded-lg px-3 py-2 text-sm text-slate-100 outline-none resize-none"
                    />
                  </div>
                </div>

                {/* Edge TTS Audio Preview Row */}
                {part.ttsUrl && (
                  <div className="pt-2.5 border-t border-slate-800/80 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-violet-300 font-medium flex items-center gap-1.5">
                        <Volume2 className="w-3.5 h-3.5" />
                        Edge TTS Voiceover Ready
                      </span>
                      {part.ttsDuration !== undefined && (
                        <span className="text-slate-400 font-mono tabular-nums">
                          Audio {part.ttsDuration}s · Video {part.duration}s
                        </span>
                      )}
                    </div>
                    <audio
                      key={part.ttsUrl}
                      controls
                      src={part.ttsUrl}
                      className="w-full h-9"
                    />
                  </div>
                )}

                {part.renderedUrl && (
                  <div className="pt-3 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs text-emerald-400">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>Synced</span>
                      {part.syncInfo && (
                        <span className="text-slate-400 font-mono tabular-nums">
                          · TTS {part.syncInfo.ttsDuration}s → Clip {part.syncInfo.finalDuration}s ({part.syncInfo.audioTempo}x)
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPreviewVideoUrl(part.renderedUrl)}
                        className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Play className="w-3.5 h-3.5" />
                        Preview Clip
                      </button>
                      <a
                        href={`${part.renderedUrl}&download=1`}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        MP4
                      </a>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Paste All Modal */}
      {pasteOpen && (
        <div className="fixed inset-0 bg-black/75 flex items-center justify-center p-4 z-50">
          <div className="bg-[#111724] border border-slate-700 rounded-xl max-w-2xl w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-100">
                Paste Translated Script (From Gemini / ChatGPT)
              </h3>
              <button
                type="button"
                onClick={() => setPasteOpen(false)}
                className="text-xs text-slate-400 hover:text-slate-200"
              >
                Close
              </button>
            </div>
            <p className="text-xs text-slate-400">
              Paste the formatted response containing <code className="font-mono text-slate-300">[Part X • 00:00 - 00:00]</code> headers separated by <code className="font-mono text-slate-300">----------------------------------------</code>.
            </p>
            <textarea
              rows={10}
              value={pastedRaw}
              onChange={(e) => setPastedRaw(e.target.value)}
              placeholder={"[Part 1 • 00:00 - 00:05]\nမင်းဘယ်သူလဲ! ဘာလို့ ငါ့နောက်လိုက်နေတာလဲ?\n----------------------------------------"}
              className="w-full bg-[#0B0F17] border border-slate-800 focus:border-indigo-500 rounded-lg p-3 text-sm text-slate-100 outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPasteOpen(false)}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handlePasteConfirm}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
              >
                Apply Translations
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rendered Clip Preview Modal */}
      {previewVideoUrl && (
        <div
          onClick={() => setPreviewVideoUrl(null)}
          className="fixed inset-0 bg-black/85 flex items-center justify-center p-4 z-50"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#111724] border border-slate-700 rounded-xl p-4 max-w-xl w-full space-y-3"
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-100">
                Rendered Dubbed Clip Preview
              </span>
              <button
                type="button"
                onClick={() => setPreviewVideoUrl(null)}
                className="text-xs text-slate-400 hover:text-slate-200"
              >
                Close
              </button>
            </div>
            <video
              src={previewVideoUrl}
              controls
              autoPlay
              className="w-full max-h-[70vh] rounded-lg bg-black"
            />
          </div>
        </div>
      )}
    </div>
  );
}
