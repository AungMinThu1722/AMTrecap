import React, { useState } from "react";
import { RotateCw, Play, ArrowRight, Loader2, Square } from "lucide-react";
import type { DialoguePart, OutputResolution, VideoJobInfo } from "../types/studio";

interface DialogueSplitsViewProps {
  job: VideoJobInfo;
  parts: DialoguePart[];
  resolution: OutputResolution;
  isBusy: boolean;
  onChangeResolution: (res: OutputResolution) => void;
  onRerunSplit: (minSilence: number, maxDuration: number, breathing: number) => void;
  onStopProcess: () => void;
  onProceedNext: () => void;
}

function formatMmSs(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function DialogueSplitsView({
  job,
  parts,
  resolution,
  isBusy,
  onChangeResolution,
  onRerunSplit,
  onStopProcess,
  onProceedNext,
}: DialogueSplitsViewProps) {
  const [minSilence, setMinSilence] = useState(0.5);
  const [maxDuration, setMaxDuration] = useState(8);
  const breathing = 0.25;
  const [playingId, setPlayingId] = useState<number | null>(null);
  const [batchIdx, setBatchIdx] = useState(0);

  const BATCH_SIZE = 50;
  const totalBatches = Math.max(1, Math.ceil(parts.length / BATCH_SIZE));
  const safeBatchIdx = Math.min(batchIdx, totalBatches - 1);
  const visibleParts =
    parts.length > BATCH_SIZE
      ? parts.slice(safeBatchIdx * BATCH_SIZE, (safeBatchIdx + 1) * BATCH_SIZE)
      : parts;

  return (
    <div className="space-y-6">
      {/* Header Toolbar */}
      <div className="bg-[#111724] border border-slate-800/80 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            Auto-Detected Dialogue Splits
          </h2>
          <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
            {parts.length} dialogue cues extracted · Speech pauses &gt; {minSilence.toFixed(1)}s · Max {maxDuration}s per cue
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2 text-xs text-slate-300 bg-[#0B0F17] border border-slate-800 rounded-lg px-3 py-1.5">
            <span>Res</span>
            <select
              value={resolution}
              onChange={(e) => onChangeResolution(e.target.value as OutputResolution)}
              className="bg-transparent text-slate-100 font-mono outline-none"
            >
              <option value="480p" className="bg-slate-900">480p</option>
              <option value="720p" className="bg-slate-900">720p</option>
              <option value="1080p" className="bg-slate-900">1080p</option>
            </select>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-300 bg-[#0B0F17] border border-slate-800 rounded-lg px-3 py-1.5">
            <span>Pause &gt;</span>
            <select
              value={minSilence}
              onChange={(e) => setMinSilence(Number(e.target.value))}
              className="bg-transparent text-slate-100 font-mono outline-none"
            >
              <option value={0.3} className="bg-slate-900">0.3s</option>
              <option value={0.5} className="bg-slate-900">0.5s</option>
              <option value={0.8} className="bg-slate-900">0.8s</option>
              <option value={1.2} className="bg-slate-900">1.2s</option>
              <option value={2.0} className="bg-slate-900">2.0s</option>
            </select>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-300 bg-[#0B0F17] border border-slate-800 rounded-lg px-3 py-1.5">
            <span>Max Cue</span>
            <select
              value={maxDuration}
              onChange={(e) => setMaxDuration(Number(e.target.value))}
              className="bg-transparent text-slate-100 font-mono outline-none"
            >
              <option value={6} className="bg-slate-900">6s</option>
              <option value={8} className="bg-slate-900">8s</option>
              <option value={10} className="bg-slate-900">10s</option>
              <option value={15} className="bg-slate-900">15s</option>
            </select>
          </div>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => onRerunSplit(minSilence, maxDuration, breathing)}
            className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 flex items-center gap-1.5 whitespace-nowrap"
          >
            {isBusy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RotateCw className="w-3.5 h-3.5" />
            )}
            Re-run Split
          </button>

          {isBusy && (
            <button
              type="button"
              onClick={onStopProcess}
              className="px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              Stop Split
            </button>
          )}

          <button
            type="button"
            disabled={parts.length === 0 || isBusy}
            onClick={onProceedNext}
            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
          >
            Next: Transcribe Speech (All Parts)
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* 50-Part Batch Tabs for Long Videos */}
      {totalBatches > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          {Array.from({ length: totalBatches }, (_, idx) => {
            const slice = parts.slice(idx * BATCH_SIZE, (idx + 1) * BATCH_SIZE);
            const firstId = slice[0]?.id ?? idx * BATCH_SIZE + 1;
            const lastId = slice[slice.length - 1]?.id ?? (idx + 1) * BATCH_SIZE;
            return (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  setBatchIdx(idx);
                  setPlayingId(null);
                }}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold border font-mono tabular-nums transition-colors ${
                  safeBatchIdx === idx
                    ? "bg-cyan-500/15 border-cyan-400 text-cyan-200"
                    : "bg-[#111724] border-slate-800 text-slate-400 hover:text-slate-200"
                }`}
              >
                P{idx + 1} ({firstId}–{lastId})
              </button>
            );
          })}
        </div>
      )}

      {/* Parts Grid */}
      {parts.length === 0 ? (
        <div className="bg-[#111724] border border-slate-800/80 rounded-xl p-12 text-center space-y-3">
          <p className="text-sm text-slate-300">No dialogue splits detected yet.</p>
          <button
            type="button"
            onClick={() => onRerunSplit(minSilence, maxDuration, breathing)}
            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
          >
            Detect Dialogue Splits
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {visibleParts.map((part) => (
            <div
              key={part.id}
              className="bg-[#111724] border border-slate-800/80 rounded-xl p-4 flex flex-col gap-3"
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-100">
                  Dialogue #{part.id}
                </span>
                <span className="font-mono tabular-nums text-slate-400">
                  {part.duration.toFixed(1)}s
                </span>
              </div>

              <div className="relative bg-black rounded-lg overflow-hidden aspect-video border border-slate-800/60">
                <video
                  src={`${job.videoUrl}#t=${part.start},${part.end}`}
                  controls={playingId === part.id}
                  preload="metadata"
                  className="w-full h-full object-contain"
                />
                {playingId !== part.id && (
                  <button
                    type="button"
                    onClick={() => setPlayingId(part.id)}
                    aria-label={`Preview Dialogue ${part.id}`}
                    className="absolute inset-0 bg-black/35 hover:bg-black/20 flex items-center justify-center transition-colors"
                  >
                    <div className="w-9 h-9 rounded-full bg-indigo-600/90 text-white flex items-center justify-center shadow-lg">
                      <Play className="w-4 h-4 ml-0.5" />
                    </div>
                  </button>
                )}
              </div>

              <div className="flex items-center justify-between text-xs text-slate-400 font-mono tabular-nums">
                <span>
                  {formatMmSs(part.start)} — {formatMmSs(part.end)}
                </span>
                <span>
                  {part.start.toFixed(1)}s–{part.end.toFixed(1)}s
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
