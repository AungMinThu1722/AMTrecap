import React, { useEffect, useMemo, useState } from "react";
import {
  Play, Copy, ClipboardPaste, Sparkles, Download, CheckCircle2,
  Loader2, Check, Film, Volume2, Layers, VolumeX, MessageSquareText,
  Square, RotateCcw, AlertTriangle, Home, FileText
} from "lucide-react";
import type { DialoguePart, OutputResolution } from "../types/studio";
import { isTtsEligible } from "../types/studio";
import type { ActiveProcess } from "../App";
import { MASTER_MOVIE_TRANSCRIPT_PROMPT } from "../masterPrompt";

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
  activeProcess: ActiveProcess;
  ttsGeneratingIds: number[];
  renderingId: number | null;
  isMerging: boolean;
  failedTtsMap: Record<number, string>;
  failedRenderMap: Record<number, string>;
  mergedVideo: MergedVideoInfo | null;
  geminiConfigured: boolean;
  assemblyConfigured: boolean;
  onChangeResolution: (res: OutputResolution) => void;
  onTranscribe: (
    language: string,
    workers: number,
    provider: "auto" | "assemblyai" | "gemini"
  ) => void;
  onCopyAll: (startId?: number, endId?: number) => Promise<void>;
  onPasteAll: (rawText: string) => Promise<void>;
  onAutoTranslate: () => Promise<void>;
  onUpdatePartText: (partId: number, field: "sourceText" | "translatedText", val: string) => void;
  onToggleOriginalSound: (partId: number) => void;
  onUpdatePartVideoSpeed: (partId: number, speed: number | null) => void;
  onGenerateTtsPart: (partId: number) => Promise<void>;
  onGenerateAllTts: (workers: number) => Promise<void>;
  onGenerateRemainingTts: (workers: number) => Promise<void>;
  onRetryFailedTts: (workers: number) => Promise<void>;
  onRenderPart: (partId: number) => Promise<void>;
  onRenderAll: (workers: number) => Promise<void>;
  onRenderRemaining: (workers: number) => Promise<void>;
  onRetryFailedRenders: (workers: number) => Promise<void>;
  onMergeAll: () => Promise<void>;
  onStopProcess: () => void;
  onReturnHome: () => void;
}

const BATCH_SIZE = 50;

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
  activeProcess,
  ttsGeneratingIds,
  renderingId,
  isMerging,
  failedTtsMap,
  failedRenderMap,
  mergedVideo,
  geminiConfigured,
  assemblyConfigured,
  onChangeResolution,
  onTranscribe,
  onCopyAll,
  onPasteAll,
  onAutoTranslate,
  onUpdatePartText,
  onToggleOriginalSound,
  onUpdatePartVideoSpeed,
  onGenerateTtsPart,
  onGenerateAllTts,
  onGenerateRemainingTts,
  onRetryFailedTts,
  onRenderPart,
  onRenderAll,
  onRenderRemaining,
  onRetryFailedRenders,
  onMergeAll,
  onStopProcess,
  onReturnHome,
}: TranslationSyncViewProps) {
  const [sourceLang, setSourceLang] = useState("zh");
  const [provider, setProvider] = useState<"auto" | "assemblyai" | "gemini">("auto");
  const [workers, setWorkers] = useState(3);
  // TTS runs in the cloud, so higher concurrency is safe; renders are local
  // ffmpeg jobs (RAM/CPU bound) and stop at 4. Both choices persist.
  const [ttsWorkers, setTtsWorkers] = useState<number>(() => {
    const v = Number(localStorage.getItem("amt_tts_workers"));
    return Number.isInteger(v) && v >= 1 && v <= 8 ? v : 8;
  });
  const [renderWorkers, setRenderWorkers] = useState<number>(() => {
    const v = Number(localStorage.getItem("amt_render_workers"));
    return Number.isInteger(v) && v >= 1 && v <= 4 ? v : 4;
  });
  useEffect(() => {
    localStorage.setItem("amt_tts_workers", String(ttsWorkers));
  }, [ttsWorkers]);
  useEffect(() => {
    localStorage.setItem("amt_render_workers", String(renderWorkers));
  }, [renderWorkers]);
  const [batchIdx, setBatchIdx] = useState(0);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pastedRaw, setPastedRaw] = useState("");
  const [previewVideoUrl, setPreviewVideoUrl] = useState<string | null>(null);
  const [rangeOpen, setRangeOpen] = useState(false);
  const [rangeStart, setRangeStart] = useState("1");
  const [rangeEnd, setRangeEnd] = useState("50");

  const batches = useMemo(() => {
    const list: Array<{
      index: number;
      shortLabel: string;
      rangeLabel: string;
      startId: number;
      endId: number;
      items: DialoguePart[];
      readyCount: number;
    }> = [];
    for (let i = 0; i < parts.length; i += BATCH_SIZE) {
      const slice = parts.slice(i, i + BATCH_SIZE);
      const startId = slice[0]?.id ?? i + 1;
      const endId = slice[slice.length - 1]?.id ?? i + slice.length;
      const readyCount = slice.filter(
        (p) => Boolean(p.translatedText.trim()) || Boolean(p.useOriginalSound)
      ).length;
      list.push({
        index: list.length,
        shortLabel: `P${list.length + 1}`,
        rangeLabel: `${startId}–${endId}`,
        startId,
        endId,
        items: slice,
        readyCount,
      });
    }
    return list;
  }, [parts]);

  const safeBatchIdx = Math.min(batchIdx, Math.max(0, batches.length - 1));
  const activeBatch = batches[safeBatchIdx] || null;
  const isMultiBatch = batches.length > 1;
  const visibleParts = activeBatch ? activeBatch.items : parts;

  const handleCopyBatch = async () => {
    if (isMultiBatch && activeBatch) {
      await onCopyAll(activeBatch.startId, activeBatch.endId);
      setCopiedKey("batch");
    } else {
      await onCopyAll();
      setCopiedKey("batch");
    }
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleCopySinglePart = async (part: DialoguePart) => {
    const range = `${formatMmSs(part.start)} - ${formatMmSs(part.end)}`;
    const txt = `[Part ${part.id} • ${range}]\n${part.translatedText || part.sourceText || ""}`;
    await navigator.clipboard.writeText(txt);
    setCopiedKey(`part-${part.id}`);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  // New feature: MASTER PROMPT + every segment's transcript in one
  // clipboard write. Per-segment copy and Copy All (+AI) are untouched.
  const handleCopyMovieTranscript = async () => {
    if (parts.length === 0) return;
    const segments = parts
      .map((p) => {
        const range = `${formatMmSs(p.start)} - ${formatMmSs(p.end)}`;
        const text = (p.sourceText || p.translatedText || "").trim();
        return `[Part ${p.id} • ${range}]\n${text}`;
      })
      .join("\n\n---\n\n");
    const payload = `${MASTER_MOVIE_TRANSCRIPT_PROMPT}\n\n---\n\n${segments}`;
    await navigator.clipboard.writeText(payload);
    setCopiedKey("movie-transcript");
    setTimeout(() => setCopiedKey(null), 2500);
  };

  const handlePasteConfirm = async () => {
    if (!pastedRaw.trim()) return;
    await onPasteAll(pastedRaw);
    setPasteOpen(false);
    setPastedRaw("");
  };

  // Copy a custom range (e.g. 1–250) in one clipboard write so long movies
  // don't need repeated 50-part copy cycles. Paste applies every matching
  // [Part X] regardless of the visible batch.
  const openRangeModal = () => {
    setRangeStart("1");
    setRangeEnd(String(Math.max(1, Math.min(parts.length, 250))));
    setRangeOpen(true);
  };

  const handleCopyRange = async () => {
    if (parts.length === 0) return;
    const clamp = (v: number) =>
      Math.max(1, Math.min(parts.length, Math.floor(v)));
    let s = clamp(Number(rangeStart) || 1);
    let e = clamp(Number(rangeEnd) || parts.length);
    if (s > e) [s, e] = [e, s];
    await onCopyAll(s, e);
    setRangeOpen(false);
    setCopiedKey("range");
    setTimeout(() => setCopiedKey(null), 2500);
  };

  const renderedCount = parts.filter((p) => Boolean(p.renderedUrl)).length;
  const remainingCount = parts.length - renderedCount;
  const ttsRemainingCount = parts.filter(
    (p) => isTtsEligible(p) && !p.ttsUrl
  ).length;
  const failedTtsCount = Object.keys(failedTtsMap).length;
  const failedRenderCount = Object.keys(failedRenderMap).length;
  const isRunningAny =
    isBusy || activeProcess !== null || ttsGeneratingIds.length > 0 || renderingId !== null || isMerging;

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

            <select
              value={provider}
              onChange={(e) =>
                setProvider(e.target.value as "auto" | "assemblyai" | "gemini")
              }
              className="bg-[#0B0F17] border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-200 outline-none"
            >
              <option value="auto">
                Engine: Auto ({assemblyConfigured ? "AssemblyAI" : "Gemini"})
              </option>
              <option value="assemblyai">
                AssemblyAI (Long-Form{assemblyConfigured ? "" : " · Key Needed"})
              </option>
              <option value="gemini">
                Gemini Parallel ({geminiConfigured ? "Ready" : "Key Needed"})
              </option>
            </select>

            {!(
              provider === "assemblyai" ||
              (provider === "auto" && assemblyConfigured)
            ) && (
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
            )}

            {activeProcess === "transcribe" ? (
              <button
                type="button"
                onClick={onStopProcess}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                Stop Transcribing
              </button>
            ) : (
              <button
                type="button"
                disabled={isRunningAny || parts.length === 0}
                onClick={() => onTranscribe(sourceLang, workers, provider)}
                className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                {provider === "assemblyai" ||
                (provider === "auto" && assemblyConfigured)
                  ? "Start Transcribing (AssemblyAI)"
                  : `Start Transcribing (${workers} Workers)`}
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={parts.length === 0}
              onClick={handleCopyBatch}
              className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 flex items-center gap-1.5 whitespace-nowrap"
            >
              {copiedKey === "batch" ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {copiedKey === "batch"
                ? "Copied Prompt"
                : isMultiBatch && activeBatch
                ? `Copy ${activeBatch.shortLabel} (${activeBatch.rangeLabel})`
                : "Copy All (+AI)"}
            </button>

            <button
              type="button"
              disabled={parts.length === 0}
              onClick={() => setPasteOpen(true)}
              className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 flex items-center gap-1.5 whitespace-nowrap"
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
              {isMultiBatch && activeBatch ? `Paste ${activeBatch.shortLabel}` : "Paste All"}
            </button>

            <button
              type="button"
              disabled={parts.length === 0}
              onClick={handleCopyMovieTranscript}
              title="MASTER PROMPT + every segment's transcript in one clipboard copy"
              className="px-3.5 py-2 rounded-lg bg-amber-900/40 hover:bg-amber-800/50 border border-amber-700/60 text-xs font-medium text-amber-100 flex items-center gap-1.5 whitespace-nowrap"
            >
              {copiedKey === "movie-transcript" ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <FileText className="w-3.5 h-3.5" />
              )}
              {copiedKey === "movie-transcript" ? "Copied Transcript" : "Copy all Movie transcript"}
            </button>

            <button
              type="button"
              disabled={parts.length === 0}
              onClick={openRangeModal}
              title="Copy any range (e.g. 1–250) in one clipboard copy for Gemini / ChatGPT"
              className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 flex items-center gap-1.5 whitespace-nowrap"
            >
              {copiedKey === "range" ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {copiedKey === "range" ? "Copied Range" : "Copy Range…"}
            </button>

            {activeProcess === "translate" ? (
              <button
                type="button"
                onClick={onStopProcess}
                className="px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                Stop Translate
              </button>
            ) : (
              <button
                type="button"
                disabled={isRunningAny || parts.length === 0}
                onClick={onAutoTranslate}
                title={
                  geminiConfigured
                    ? "Translate dialogue parts into Myanmar via Gemini"
                    : 'Requires GEMINI_API_KEY in .env (AssemblyAI handles transcription only). Use "Copy All (+AI)" + "Paste All" without Gemini.'
                }
                className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {geminiConfigured ? "Auto-Translate (Myanmar)" : "Auto-Translate (Needs Gemini Key)"}
              </button>
            )}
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
            {activeProcess !== "tts_all" && (
              <div className="flex items-center gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-lg text-xs">
                <span className="px-1.5 text-slate-500 text-[11px]">TTS Workers</span>
                {[1, 2, 3, 4, 5, 6, 7, 8].map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setTtsWorkers(w)}
                    className={`px-2.5 py-1 rounded font-mono tabular-nums transition-colors ${
                      ttsWorkers === w
                        ? "bg-violet-600 text-white"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {w}
                  </button>
                ))}
              </div>
            )}
            {activeProcess === "tts_all" ? (
              <button
                type="button"
                onClick={onStopProcess}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                Stop TTS
              </button>
            ) : (
              <button
                type="button"
                disabled={isRunningAny || parts.length === 0}
                onClick={() => onGenerateAllTts(ttsWorkers)}
                className="px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
              >
                <Volume2 className="w-3.5 h-3.5" />
                Generate Edge TTS (All)
              </button>
            )}

            {activeProcess !== "tts_all" && ttsRemainingCount > 0 && (
              <button
                type="button"
                disabled={isRunningAny || ttsRemainingCount === 0}
                onClick={() => onGenerateRemainingTts(ttsWorkers)}
                className="px-3.5 py-2 rounded-lg bg-teal-600 hover:bg-teal-500 disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
              >
                <Volume2 className="w-3.5 h-3.5" />
                {`Generate Remaining (${ttsRemainingCount})`}
              </button>
            )}

            {failedTtsCount > 0 && activeProcess !== "tts_all" && (
              <button
                type="button"
                disabled={isRunningAny}
                onClick={() => onRetryFailedTts(ttsWorkers)}
                className="px-3.5 py-2 rounded-lg bg-rose-600/90 hover:bg-rose-500 disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Retry Failed TTS ({failedTtsCount})
              </button>
            )}

            {activeProcess !== "render_all" && (
              <div className="flex items-center gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-lg text-xs">
                <span className="px-1.5 text-slate-500 text-[11px]">Render Workers</span>
                {[1, 2, 3, 4].map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setRenderWorkers(w)}
                    className={`px-2.5 py-1 rounded font-mono tabular-nums transition-colors ${
                      renderWorkers === w
                        ? "bg-emerald-600 text-white"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {w}
                  </button>
                ))}
              </div>
            )}

            {activeProcess === "render_all" ? (
              <button
                type="button"
                onClick={onStopProcess}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                Stop Render
              </button>
            ) : (
              <>
                {remainingCount > 0 && (
                  <button
                    type="button"
                    disabled={isRunningAny || remainingCount === 0}
                    onClick={() => onRenderRemaining(renderWorkers)}
                    className="px-3.5 py-2 rounded-lg bg-teal-600 hover:bg-teal-500 disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Film className="w-3.5 h-3.5" />
                    {`Render Remaining (${remainingCount})`}
                  </button>
                )}
                <button
                  type="button"
                  disabled={isRunningAny || parts.length === 0}
                  onClick={() => onRenderAll(renderWorkers)}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Film className="w-3.5 h-3.5" />
                  Render All Clips
                </button>
              </>
            )}

            {failedRenderCount > 0 && activeProcess !== "render_all" && (
              <button
                type="button"
                disabled={isRunningAny}
                onClick={() => onRetryFailedRenders(renderWorkers)}
                className="px-3.5 py-2 rounded-lg bg-orange-600 hover:bg-orange-500 disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Retry Failed Clips ({failedRenderCount})
              </button>
            )}

            {isMerging ? (
              <button
                type="button"
                onClick={onStopProcess}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                Stop Merge
              </button>
            ) : (
              <button
                type="button"
                disabled={isRunningAny || renderedCount === 0}
                onClick={onMergeAll}
                className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
              >
                <Layers className="w-3.5 h-3.5" />
                {`Merge All Clips${renderedCount > 0 ? ` (${renderedCount})` : ""}`}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 50-Part Batch Tabs + Gemini/ChatGPT Instruction Strip for Long Videos */}
      {isMultiBatch && activeBatch && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {batches.map((b) => (
              <button
                key={b.index}
                type="button"
                onClick={() => setBatchIdx(b.index)}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold border font-mono tabular-nums transition-colors flex items-center gap-2 ${
                  safeBatchIdx === b.index
                    ? "bg-cyan-500/15 border-cyan-400 text-cyan-200"
                    : "bg-[#111724] border-slate-800 text-slate-400 hover:text-slate-200"
                }`}
              >
                <span>{b.shortLabel} ({b.rangeLabel})</span>
                <span className="text-[11px] opacity-75">
                  {b.readyCount}/{b.items.length}
                </span>
              </button>
            ))}
          </div>

          <div className="bg-[#111724] border border-slate-800/80 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center shrink-0">
                <MessageSquareText className="w-4 h-4 text-cyan-300" />
              </div>
              <div>
                <div className="text-xs font-semibold text-slate-100">
                  Ready for Gemini / ChatGPT Translation ({activeBatch.shortLabel}: Parts {activeBatch.rangeLabel})
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  Tap ‘Copy {activeBatch.shortLabel} ({activeBatch.rangeLabel})’, paste in Gemini or ChatGPT, then tap ‘Paste {activeBatch.shortLabel}’
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCopyBatch}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 flex items-center gap-1.5 whitespace-nowrap"
              >
                <Copy className="w-3.5 h-3.5" />
                Copy {activeBatch.shortLabel} ({activeBatch.rangeLabel})
              </button>
              <button
                type="button"
                onClick={() => setPasteOpen(true)}
                className="px-3 py-1.5 rounded-lg bg-cyan-600/20 hover:bg-cyan-600/30 border border-cyan-500/50 text-xs font-semibold text-cyan-200 flex items-center gap-1.5 whitespace-nowrap"
              >
                <ClipboardPaste className="w-3.5 h-3.5" />
                Paste {activeBatch.shortLabel}
              </button>
            </div>
          </div>
        </div>
      )}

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

          <div className="flex flex-wrap items-center gap-2.5">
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
            <button
              type="button"
              onClick={onReturnHome}
              title="Clean up completed project files and return to Home screen"
              className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-indigo-600 border border-slate-700 hover:border-indigo-500 text-xs font-semibold text-slate-100 flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Home className="w-3.5 h-3.5" />
              Return Home
            </button>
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
          {visibleParts.map((part) => {
            const isTtsRunning = ttsGeneratingIds.includes(part.id);
            const isRenderingThis = renderingId === part.id;
            const isNoSpeech = part.sourceText.includes("(No speech");
            const isOriginalSound = Boolean(part.useOriginalSound) || isNoSpeech;

            return (
              <div
                key={part.id}
                className="bg-[#111724] border border-slate-800/80 rounded-xl p-5 space-y-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="px-2 py-0.5 rounded bg-indigo-600/20 border border-indigo-500/35 font-semibold text-indigo-200">
                      Part #{part.id}
                    </span>
                    <button
                      type="button"
                      onClick={() => onToggleOriginalSound(part.id)}
                      title="Toggle keeping original clip audio without voiceover"
                      className={`px-2 py-0.5 rounded border text-[11px] font-medium flex items-center gap-1 transition-colors ${
                        isOriginalSound
                          ? "bg-cyan-500/15 border-cyan-500/45 text-cyan-200"
                          : "bg-[#0B0F17] border-slate-700 text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {isOriginalSound ? (
                        <VolumeX className="w-3 h-3" />
                      ) : (
                        <Volume2 className="w-3 h-3" />
                      )}
                      {isOriginalSound ? "Original Sound" : "AI Dub"}
                    </button>
                    <span className="font-mono tabular-nums text-slate-400">
                      {formatMmSs(part.start)} – {formatMmSs(part.end)} ({part.duration.toFixed(1)}s)
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleCopySinglePart(part)}
                      title="Copy this part text"
                      className="px-2.5 py-1.5 rounded-lg bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 text-xs font-medium text-slate-300 flex items-center gap-1 whitespace-nowrap"
                    >
                      {copiedKey === `part-${part.id}` ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      Copy
                    </button>

                    {isTtsRunning ? (
                      <button
                        type="button"
                        onClick={onStopProcess}
                        className="px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Square className="w-3 h-3 fill-current" />
                        Stop TTS
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isRunningAny || isOriginalSound}
                        onClick={() => onGenerateTtsPart(part.id)}
                        className="px-2.5 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Volume2 className="w-3.5 h-3.5" />
                        Edge TTS
                      </button>
                    )}

                    {isRenderingThis ? (
                      <button
                        type="button"
                        onClick={onStopProcess}
                        className="px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Square className="w-3 h-3 fill-current" />
                        Stop Render
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isRunningAny}
                        onClick={() => onRenderPart(part.id)}
                        className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-45 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
                      >
                        Render Clip
                      </button>
                    )}
                  </div>
                </div>

                {isOriginalSound ? (
                  <div className="bg-[#0B0F17] border border-slate-800 rounded-lg px-3.5 py-3 text-xs text-amber-300/95 leading-relaxed">
                    {isNoSpeech
                      ? "(No speech detected · Will be skipped in voiceover)"
                      : "(Original Sound enabled · Voiceover skipped; original video audio preserved)"}
                  </div>
                ) : (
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
                )}

                {/* Per-Clip Video Speed & Auto-Length Adjustment */}
                {(() => {
                  const hasManualSpeed = typeof part.videoSpeed === "number" && part.videoSpeed > 0;
                  const ttsD = part.ttsDuration ?? 0;
                  const autoSpeed =
                    !isOriginalSound && ttsD > 0
                      ? Math.max(0.4, Math.min(2.22, part.duration / ttsD))
                      : 1.0;
                  const activeSpeed = hasManualSpeed ? part.videoSpeed! : autoSpeed;
                  const estVideoDur = part.duration / activeSpeed;
                  const estFinalDur =
                    !isOriginalSound && ttsD > 0 ? Math.max(estVideoDur, ttsD) : estVideoDur;

                  return (
                    <div className="pt-2.5 border-t border-slate-800/80 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="text-slate-300 font-medium">
                          Clip Video Speed
                        </span>
                        <span className="font-mono tabular-nums text-cyan-300">
                          {hasManualSpeed
                            ? `Manual ${activeSpeed.toFixed(2)}x`
                            : ttsD > 0 && !isOriginalSound
                            ? `Auto ${activeSpeed.toFixed(2)}x`
                            : "Auto"}
                          {" · "}
                          Est. {estFinalDur.toFixed(2)}s
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onUpdatePartVideoSpeed(part.id, null)}
                          className={`px-2 py-0.5 rounded text-[11px] font-medium border transition-colors ${
                            !hasManualSpeed
                              ? "bg-cyan-500/20 border-cyan-500/50 text-cyan-200"
                              : "bg-[#0B0F17] border-slate-700 text-slate-400 hover:text-slate-200"
                          }`}
                        >
                          Auto
                        </button>
                        {[0.5, 0.75, 1.0, 1.25, 1.5].map((sp) => (
                          <button
                            key={sp}
                            type="button"
                            onClick={() => onUpdatePartVideoSpeed(part.id, sp)}
                            className={`px-2 py-0.5 rounded text-[11px] font-mono border transition-colors ${
                              hasManualSpeed && Math.abs(part.videoSpeed! - sp) < 0.03
                                ? "bg-indigo-600 border-indigo-500 text-white"
                                : "bg-[#0B0F17] border-slate-800 text-slate-400 hover:text-slate-200"
                            }`}
                          >
                            {sp}x
                          </button>
                        ))}
                        <input
                          type="range"
                          min={0.4}
                          max={2.0}
                          step={0.05}
                          value={Math.max(0.4, Math.min(2.0, activeSpeed))}
                          onChange={(e) =>
                            onUpdatePartVideoSpeed(part.id, Number(e.target.value))
                          }
                          className="flex-1 min-w-[90px] accent-indigo-500"
                        />
                      </div>
                    </div>
                  );
                })()}

                {/* Failed TTS / Render Warning + Individual Manual Retry */}
                {(failedTtsMap[part.id] || failedRenderMap[part.id]) && (
                  <div className="pt-2.5 border-t border-rose-500/30 space-y-2">
                    {failedTtsMap[part.id] && (
                      <div className="bg-rose-950/50 border border-rose-500/35 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 text-rose-200 min-w-0">
                          <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                          <span className="truncate">TTS failed: {failedTtsMap[part.id]}</span>
                        </div>
                        <button
                          type="button"
                          disabled={isRunningAny}
                          onClick={() => onGenerateTtsPart(part.id)}
                          className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white font-semibold flex items-center gap-1 whitespace-nowrap"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Retry TTS
                        </button>
                      </div>
                    )}
                    {failedRenderMap[part.id] && (
                      <div className="bg-orange-950/50 border border-orange-500/35 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 text-orange-200 min-w-0">
                          <AlertTriangle className="w-3.5 h-3.5 text-orange-400 shrink-0" />
                          <span className="truncate">Render failed: {failedRenderMap[part.id]}</span>
                        </div>
                        <button
                          type="button"
                          disabled={isRunningAny}
                          onClick={() => onRenderPart(part.id)}
                          className="px-2.5 py-1 rounded bg-orange-600 hover:bg-orange-500 disabled:opacity-40 text-white font-semibold flex items-center gap-1 whitespace-nowrap"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Retry Render
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Edge TTS Audio Preview Row */}
                {!isOriginalSound && part.ttsUrl && (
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
                      <span>{isOriginalSound ? "Original Audio" : "Synced"}</span>
                      {part.syncInfo && (
                        <span className="text-slate-400 font-mono tabular-nums">
                          · {part.syncInfo.ttsDuration > 0
                            ? `TTS ${part.syncInfo.ttsDuration}s → Clip ${part.syncInfo.finalDuration}s (${part.syncInfo.videoSpeed}x vid)`
                            : `Clip ${part.syncInfo.finalDuration}s (${part.syncInfo.videoSpeed}x vid)`}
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

      {/* Paste All / Batch Modal */}
      {pasteOpen && (
        <div className="fixed inset-0 bg-black/75 flex items-center justify-center p-4 z-50">
          <div className="bg-[#111724] border border-slate-700 rounded-xl max-w-2xl w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-100">
                {isMultiBatch && activeBatch
                  ? `Paste Translated Script — ${activeBatch.shortLabel} (Parts ${activeBatch.rangeLabel})`
                  : "Paste Translated Script (From Gemini / ChatGPT)"}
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
              {" "}Paste everything you copied — every matching part is applied, even outside the current batch.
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

      {/* Copy Custom Range Modal (e.g. 1–250 in one copy) */}
      {rangeOpen && (
        <div className="fixed inset-0 bg-black/75 flex items-center justify-center p-4 z-50">
          <div className="bg-[#111724] border border-slate-700 rounded-xl max-w-md w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-100">
                Copy Range for Gemini / ChatGPT
              </h3>
              <button
                type="button"
                onClick={() => setRangeOpen(false)}
                className="text-xs text-slate-400 hover:text-slate-200"
              >
                Close
              </button>
            </div>
            <p className="text-xs text-slate-400">
              Copies Parts <span className="font-mono text-slate-300">start–end</span> in one clipboard copy (plus 10 preceding lines of story context so the translator gets pronouns right). Paste into Gemini, then come back and tap ‘Paste All’.
            </p>
            <div className="flex items-center gap-3">
              <label className="text-xs text-slate-400 flex-1">
                Start Part
                <input
                  type="number"
                  min={1}
                  max={parts.length}
                  value={rangeStart}
                  onChange={(e) => setRangeStart(e.target.value)}
                  className="mt-1 w-full bg-[#0B0F17] border border-slate-800 focus:border-indigo-500 rounded-lg px-3 py-2 text-sm text-slate-100 font-mono outline-none"
                />
              </label>
              <label className="text-xs text-slate-400 flex-1">
                End Part
                <input
                  type="number"
                  min={1}
                  max={parts.length}
                  value={rangeEnd}
                  onChange={(e) => setRangeEnd(e.target.value)}
                  className="mt-1 w-full bg-[#0B0F17] border border-slate-800 focus:border-indigo-500 rounded-lg px-3 py-2 text-sm text-slate-100 font-mono outline-none"
                />
              </label>
            </div>
            <div className="text-[11px] text-slate-500 font-mono tabular-nums">
              Parts {rangeStart || "?"}–{rangeEnd || "?"} of {parts.length}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRangeOpen(false)}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleCopyRange}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white flex items-center gap-1.5"
              >
                <Copy className="w-3.5 h-3.5" />
                Copy Range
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
