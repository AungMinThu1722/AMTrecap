import React, { useEffect, useRef, useState } from "react";
import { Loader2, AlertCircle, X, Square, Home, Trash2 } from "lucide-react";
import {
  DEFAULT_SETTINGS,
  isTtsEligible,
  type DialoguePart,
  type StudioSettings,
  type VideoJobInfo,
  type FontOption,
  type VoiceOption,
} from "./types/studio";
import { StudioPreview } from "./components/StudioPreview";
import { SettingsSidebar } from "./components/SettingsSidebar";
import { DialogueSplitsView } from "./components/DialogueSplitsView";
import { TranslationSyncView } from "./components/TranslationSyncView";

type WorkflowTab = "studio" | "splits" | "sync";
export type ActiveProcess =
  | "upload"
  | "split"
  | "transcribe"
  | "translate"
  | "tts_all"
  | "tts_part"
  | "render_all"
  | "render_part"
  | "merge"
  | null;

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkflowTab>("studio");
  const [job, setJob] = useState<VideoJobInfo | null>(null);
  const [parts, setParts] = useState<DialoguePart[]>([]);
  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [fonts, setFonts] = useState<FontOption[]>([]);
  const [settings, setSettings] = useState<StudioSettings>(() => {
    try {
      const raw = localStorage.getItem("amt_settings");
      if (raw) return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<StudioSettings>) };
    } catch {
      // corrupted stored settings fall back to defaults
    }
    return DEFAULT_SETTINGS;
  });
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [gifUrl, setGifUrl] = useState<string | null>(null);
  const [bgmFilename, setBgmFilename] = useState<string | null>(null);

  const [activeProcess, setActiveProcess] = useState<ActiveProcess>(null);
  const [busyMessage, setBusyMessage] = useState<string>("");
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [ttsGeneratingIds, setTtsGeneratingIds] = useState<number[]>([]);
  const [renderingId, setRenderingId] = useState<number | null>(null);
  const [isMerging, setIsMerging] = useState(false);
  const [failedTtsMap, setFailedTtsMap] = useState<Record<number, string>>({});
  const [failedRenderMap, setFailedRenderMap] = useState<Record<number, string>>({});
  const [configStatus, setConfigStatus] = useState<{
    geminiConfigured: boolean;
    assemblyConfigured: boolean;
  }>({ geminiConfigured: true, assemblyConfigured: false });
  const [mergedVideo, setMergedVideo] = useState<{
    url: string;
    duration: number;
    clipCount: number;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortControllersRef = useRef<Set<AbortController>>(new Set());
  const cancelBatchRef = useRef<boolean>(false);

  // Persist settings across page reloads so aspect/resolution/font choices
  // don't silently reset to defaults (keyed amt_settings; kg_ fallback read).
  useEffect(() => {
    try {
      localStorage.setItem("amt_settings", JSON.stringify(settings));
    } catch {
      // storage unavailable — settings still work for this session
    }
  }, [settings]);

  // Resume the last active job after a page reload / server update.
  // Key renamed kg_last_job -> amt_last_job; old key still read once so an
  // in-progress job survives the rebrand.
  useEffect(() => {
    const savedId =
      localStorage.getItem("amt_last_job") || localStorage.getItem("kg_last_job");
    if (!savedId) return;
    let cancelled = false;
    fetch(`/api/job/${savedId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled || !d?.job) {
          if (!d) {
            localStorage.removeItem("amt_last_job");
            localStorage.removeItem("kg_last_job");
          }
          return;
        }
        setJob(d.job);
        setParts(Array.isArray(d.parts) ? d.parts : []);
        setMergedVideo(d.merged || null);
        setLogoUrl(d.job.logoUrl || null);
        setGifUrl(d.job.gifUrl || null);
        setBgmFilename(d.job.bgmFilename || null);
        setActiveTab(d.parts?.length ? "sync" : "studio");
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    fetch("/api/voices")
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d.voices)) setVoices(d.voices);
      })
      .catch(() => {});

    fetch("/api/fonts")
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d) && d.length) setFonts(d);
      })
      .catch(() => {});

    fetch("/api/config-status")
      .then((r) => r.json())
      .then((d) => {
        if (!d) return;
        setConfigStatus({
          geminiConfigured: Boolean(d.geminiConfigured),
          assemblyConfigured: Boolean(d.assemblyConfigured),
        });
        const warnings: string[] = [];
        if (d.ffmpegAvailable === false) {
          warnings.push(
            d.ffmpegHint ||
              "FFmpeg/ffprobe is missing. Run `pkg install ffmpeg` (Termux) or `sudo apt install -y ffmpeg` (Ubuntu/Debian), then restart the server."
          );
        }
        if (d.geminiConfigured === false && d.assemblyConfigured === false) {
          warnings.push(
            "No transcription API key is configured. On Linux/Termux, add ASSEMBLYAI_API_KEY or GEMINI_API_KEY in .env (cp .env.example .env) and restart the server, or configure them in AI Studio Settings > Secrets."
          );
        }
        if (warnings.length > 0) {
          setErrorMessage(warnings.join(" | "));
        }
      })
      .catch(() => {});
  }, []);

  const updateSetting = <K extends keyof StudioSettings>(
    key: K,
    value: StudioSettings[K]
  ) => {
    // Changing aspect/resolution after clips were already rendered makes
    // those clips stream-incompatible (merge would be blocked). Warn early
    // so the user re-renders deliberately instead of discovering it later.
    if (
      (key === "aspectRatio" || key === "resolution") &&
      settings[key] !== value &&
      parts.some((p) => p.renderedUrl)
    ) {
      const renderedCount = parts.filter((p) => p.renderedUrl).length;
      setErrorMessage(
        `Aspect ratio/resolution changed: ${renderedCount} already-rendered clip(s) use the old setting and won't match. ` +
          `Click "Render All Clips" with the new setting before merging, or merge will be blocked.`
      );
    }
    setSettings((prev) => ({ ...prev, [key]: value }));
  };

  const runCancellableFetch = async (
    url: string,
    init: RequestInit,
    timeoutMs: number,
    timeoutLabel: string
  ): Promise<Response> => {
    const controller = new AbortController();
    abortControllersRef.current.add(controller);
    let timedOut = false;
    const timer = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const res = await fetch(url, {
        ...init,
        signal: controller.signal,
      });
      return res;
    } catch (err) {
      if (timedOut) {
        throw new Error(`${timeoutLabel} timed out after ${Math.round(timeoutMs / 1000)}s`);
      }
      if (controller.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) {
        const stopErr = new Error("Process stopped by user.");
        stopErr.name = "UserCancelledError";
        throw stopErr;
      }
      throw err;
    } finally {
      window.clearTimeout(timer);
      abortControllersRef.current.delete(controller);
    }
  };

  const handleStopProcess = () => {
    cancelBatchRef.current = true;
    for (const c of abortControllersRef.current) c.abort();
    abortControllersRef.current.clear();
    setActiveProcess(null);
    setBusyMessage("");
    setTtsGeneratingIds([]);
    setRenderingId(null);
    setIsMerging(false);
    setErrorMessage("Process stopped manually. You can retry or continue from the remaining parts.");
  };

  const handleResetAndReturnHome = async () => {
    cancelBatchRef.current = true;
    for (const c of abortControllersRef.current) c.abort();
    abortControllersRef.current.clear();
    localStorage.removeItem("amt_last_job");
    localStorage.removeItem("kg_last_job");

    setActiveProcess(null);
    setBusyMessage("");
    setTtsGeneratingIds([]);
    setRenderingId(null);
    setIsMerging(false);
    setErrorMessage("");

    setJob(null);
    setParts([]);
    setFailedTtsMap({});
    setFailedRenderMap({});
    setMergedVideo(null);
    setLogoUrl(null);
    setGifUrl(null);
    setBgmFilename(null);
    setActiveTab("studio");

    // Reset / Home wipes ALL jobs (memory + workspace on disk) so the app
    // starts completely fresh and nothing is restored on the next start.
    try {
      await fetch("/api/jobs", { method: "DELETE" });
    } catch {
      // Ignore cleanup network errors since UI already reset cleanly
    }
  };

  const handleUploadVideo = async (file: File) => {
    setErrorMessage("");
    cancelBatchRef.current = false;
    setActiveProcess("upload");
    setBusyMessage(`Uploading ${file.name}...`);
    try {
      let res: Response | null = null;
      let lastErr: unknown;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const form = new FormData();
          form.append("file", file);
          res = await runCancellableFetch(
            "/api/upload",
            { method: "POST", body: form },
            300000,
            "Video upload"
          );
          break;
        } catch (err) {
          if (err instanceof Error && err.name === "UserCancelledError") throw err;
          lastErr = err;
          await new Promise((r) => setTimeout(r, 500));
        }
      }
      if (!res) {
        throw lastErr instanceof Error ? lastErr : new Error("Upload failed");
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Upload failed");
      const prevJobId = job?.jobId;
      setJob(data);
      localStorage.setItem("amt_last_job", data.jobId);
      setParts([]);
      setFailedTtsMap({});
      setFailedRenderMap({});
      setMergedVideo(null);
      setLogoUrl(null);
      setGifUrl(null);
      setBgmFilename(null);
      setActiveTab("studio");
      if (prevJobId && prevJobId !== data.jobId) {
        fetch(`/api/job/${prevJobId}`, { method: "DELETE" }).catch(() => {});
      }
    } catch (err) {
      if (!(err instanceof Error && err.name === "UserCancelledError")) {
        setErrorMessage(err instanceof Error ? err.message : "Upload failed");
      }
    } finally {
      setActiveProcess(null);
      setBusyMessage("");
    }
  };

  const handleLoadSampleVideo = async () => {
    setErrorMessage("");
    cancelBatchRef.current = false;
    setActiveProcess("upload");
    setBusyMessage("Generating 14s Chinese dialogue sample clip...");
    try {
      const res = await runCancellableFetch(
        "/api/sample-video",
        { method: "POST" },
        60000,
        "Sample video generation"
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create sample clip");
      const prevJobId = job?.jobId;
      setJob(data);
      localStorage.setItem("amt_last_job", data.jobId);
      setParts([]);
      setFailedTtsMap({});
      setFailedRenderMap({});
      setMergedVideo(null);
      setLogoUrl(null);
      setGifUrl(null);
      setBgmFilename(null);
      setActiveTab("studio");
      if (prevJobId && prevJobId !== data.jobId) {
        fetch(`/api/job/${prevJobId}`, { method: "DELETE" }).catch(() => {});
      }
    } catch (err) {
      if (!(err instanceof Error && err.name === "UserCancelledError")) {
        setErrorMessage(err instanceof Error ? err.message : "Failed to load sample");
      }
    } finally {
      setActiveProcess(null);
      setBusyMessage("");
    }
  };

  const handleUploadAsset = async (type: "logo" | "bgm" | "gif", file: File) => {
    if (!job) return;
    setErrorMessage("");
    setActiveProcess("upload");
    setBusyMessage(
      `Uploading ${type === "logo" ? "channel logo" : type === "gif" ? "GIF overlay" : "background music"}...`
    );
    const form = new FormData();
    form.append("file", file);
    try {
      const res = await runCancellableFetch(
        `/api/upload-asset/${job.jobId}/${type}`,
        { method: "POST", body: form },
        60000,
        "Asset upload"
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Asset upload failed");
      if (type === "logo") {
        setLogoUrl(data.assetUrl);
      } else if (type === "gif") {
        setGifUrl(data.assetUrl);
      } else {
        setBgmFilename(data.filename);
      }
    } catch (err) {
      if (!(err instanceof Error && err.name === "UserCancelledError")) {
        setErrorMessage(err instanceof Error ? err.message : "Asset upload failed");
      }
    } finally {
      setActiveProcess(null);
      setBusyMessage("");
    }
  };

  const handleSplit = async (minSilence = 0.5, maxDuration = 8.0, breathing = 0.25) => {
    if (!job) return;
    setErrorMessage("");
    cancelBatchRef.current = false;
    setActiveProcess("split");
    setBusyMessage("Analyzing speech audio & splitting dialogue cues...");
    try {
      const res = await runCancellableFetch(
        `/api/split/${job.jobId}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ minSilence, maxDuration, breathing }),
        },
        300000,
        "Dialogue split detection"
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Split failed");
      setParts(data.parts || []);
      setFailedTtsMap({});
      setFailedRenderMap({});
      setMergedVideo(null);
      setActiveTab("splits");
    } catch (err) {
      if (!(err instanceof Error && err.name === "UserCancelledError")) {
        setErrorMessage(err instanceof Error ? err.message : "Split failed");
      }
    } finally {
      setActiveProcess(null);
      setBusyMessage("");
    }
  };

  const handleTranscribe = async (
    language: string,
    workers: number,
    provider: "auto" | "assemblyai" | "gemini" = "auto"
  ) => {
    if (!job) return;
    setErrorMessage("");
    cancelBatchRef.current = false;
    setActiveProcess("transcribe");
    const useAssembly =
      provider === "assemblyai" ||
      (provider === "auto" && configStatus.assemblyConfigured);
    setBusyMessage(
      useAssembly
        ? `Transcribing full video audio via AssemblyAI across ${parts.length} dialogue parts...`
        : `Transcribing ${parts.length} dialogue parts using ${workers} parallel Gemini workers...`
    );
    try {
      const res = await runCancellableFetch(
        `/api/transcribe/${job.jobId}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ language, workers, provider }),
        },
        900000,
        "Transcription"
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Transcription failed");
      setParts(data.parts || []);
    } catch (err) {
      if (!(err instanceof Error && err.name === "UserCancelledError")) {
        setErrorMessage(err instanceof Error ? err.message : "Transcription failed");
      }
    } finally {
      setActiveProcess(null);
      setBusyMessage("");
    }
  };

  const handleCopyAll = async (startId?: number, endId?: number) => {
    if (!job) return;
    setErrorMessage("");
    const query =
      startId !== undefined && endId !== undefined
        ? `?start=${startId}&end=${endId}`
        : "";
    const res = await fetch(`/api/copy-prompt/${job.jobId}${query}`);
    const data = await res.json();
    if (!res.ok) {
      setErrorMessage(data.error || "Failed to generate prompt");
      return;
    }
    await navigator.clipboard.writeText(data.prompt);
  };

  const handlePasteAll = async (rawText: string) => {
    if (!job) return;
    setErrorMessage("");
    const res = await fetch(`/api/paste-translation/${job.jobId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rawText }),
    });
    const data = await res.json();
    if (!res.ok) {
      setErrorMessage(data.error || "Failed to parse pasted translation");
      return;
    }
    setParts(data.parts || []);
  };

  const handleAutoTranslate = async () => {
    if (!job) return;
    setErrorMessage("");
    cancelBatchRef.current = false;
    setActiveProcess("translate");
    try {
      // Translate in 150-part batches: fewer Gemini calls (lower rate-limit
      // pressure) and more story context per call (fewer pronoun mistakes).
      // Progress is still shown per batch.
      const CHUNK = 150;
      const snapshot = [...parts];
      for (let i = 0; i < snapshot.length; i += CHUNK) {
        if (cancelBatchRef.current) break;
        const slice = snapshot.slice(i, i + CHUNK);
        const partIds = slice.map((p) => p.id);
        setBusyMessage(
          `Translating dialogue parts ${slice[0].id}–${slice[slice.length - 1].id} of ${snapshot.length} into natural spoken Myanmar...`
        );
        const res = await runCancellableFetch(
          `/api/translate-gemini/${job.jobId}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ partIds }),
          },
          900000,
          "Auto-translation"
        );
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Translation failed");
        if (Array.isArray(data.parts)) setParts(data.parts);
      }
    } catch (err) {
      if (!(err instanceof Error && err.name === "UserCancelledError")) {
        setErrorMessage(err instanceof Error ? err.message : "Translation failed");
      }
    } finally {
      setActiveProcess(null);
      setBusyMessage("");
    }
  };

  const handleUpdatePartText = (
    partId: number,
    field: "sourceText" | "translatedText",
    val: string
  ) => {
    setParts((prev) =>
      prev.map((p) => (p.id === partId ? { ...p, [field]: val } : p))
    );
  };

  const handleToggleOriginalSound = async (partId: number) => {
    if (!job) return;
    const target = parts.find((p) => p.id === partId);
    if (!target) return;
    const nextVal = !target.useOriginalSound;
    setParts((prev) =>
      prev.map((p) => (p.id === partId ? { ...p, useOriginalSound: nextVal } : p))
    );
    try {
      await fetch(`/api/update-part/${job.jobId}/${partId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ useOriginalSound: nextVal }),
      });
    } catch {
      // ignore transient sync error
    }
  };

  const handleUpdatePartVideoSpeed = async (partId: number, videoSpeed: number | null) => {
    if (!job) return;
    setParts((prev) =>
      prev.map((p) => (p.id === partId ? { ...p, videoSpeed } : p))
    );
    try {
      await fetch(`/api/update-part/${job.jobId}/${partId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ videoSpeed }),
      });
    } catch {
      // ignore transient sync error
    }
  };

  const runSingleTtsPart = async (
    part: DialoguePart,
    force = false
  ): Promise<{ ok: boolean; cancelled?: boolean; error?: string }> => {
    if (!job) return { ok: false, error: "No active job" };
    setTtsGeneratingIds((prev) =>
      prev.includes(part.id) ? prev : [...prev, part.id]
    );
    try {
      const res = await runCancellableFetch(
        `/api/tts-part/${job.jobId}/${part.id}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            voice: settings.voice,
            speed: settings.speechSpeed,
            sourceText: part.sourceText,
            translatedText: part.translatedText,
            useOriginalSound: part.useOriginalSound,
            force,
          }),
        },
        180000,
        `Part #${part.id} Edge TTS`
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Edge TTS generation failed");
      setParts((prev) => prev.map((p) => (p.id === part.id ? data.part : p)));
      setFailedTtsMap((prev) => {
        if (!(part.id in prev)) return prev;
        const copy = { ...prev };
        delete copy[part.id];
        return copy;
      });
      return { ok: true };
    } catch (err) {
      if (err instanceof Error && err.name === "UserCancelledError") {
        return { ok: false, cancelled: true };
      }
      const msg = err instanceof Error ? err.message : "Edge TTS generation failed";
      setFailedTtsMap((prev) => ({ ...prev, [part.id]: msg }));
      return { ok: false, error: msg };
    } finally {
      setTtsGeneratingIds((prev) => prev.filter((id) => id !== part.id));
    }
  };

  const handleGenerateTtsPart = async (partId: number) => {
    if (!job) return;
    const part = parts.find((p) => p.id === partId);
    if (!part) return;
    setErrorMessage("");
    cancelBatchRef.current = false;
    setActiveProcess("tts_part");
    setBusyMessage(`Generating Edge TTS for Part #${partId}...`);
    const result = await runSingleTtsPart(part, true);
    setActiveProcess(null);
    setBusyMessage("");
    if (!result.ok && !result.cancelled && result.error) {
      setErrorMessage(`Part #${partId} TTS failed: ${result.error}`);
    }
  };

  const runTtsBatch = async (
    targetParts: DialoguePart[],
    labelPrefix: string,
    workerCount: number
  ) => {
    if (!job || targetParts.length === 0) return;
    setErrorMessage("");
    cancelBatchRef.current = false;
    setActiveProcess("tts_all");
    const failedIds: number[] = [];
    const total = targetParts.length;
    const workerTotal = Math.max(1, Math.min(8, workerCount));
    let cursor = 0;
    let doneCount = 0;

    const summary = () =>
      `${failedIds.length > 0 ? ` · ${failedIds.length} failed` : ""}`;

    const runWorker = async () => {
      while (!cancelBatchRef.current) {
        const idx = cursor++;
        if (idx >= total) break;
        const p = targetParts[idx];
        setBusyMessage(
          `${labelPrefix} (${doneCount + 1}/${total} · Part #${p.id} · ${workerTotal} workers)${summary()}...`
        );
        const res = await runSingleTtsPart(p, false);
        doneCount++;
        if (res.cancelled || cancelBatchRef.current) break;
        if (!res.ok) failedIds.push(p.id);
        setBusyMessage(
          `${labelPrefix} (${doneCount}/${total} · ${workerTotal} workers)${summary()}...`
        );
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(workerTotal, total) }, () => runWorker())
    );

    const wasCancelled = cancelBatchRef.current;
    setActiveProcess(null);
    setBusyMessage("");
    if (failedIds.length > 0 && !wasCancelled) {
      setErrorMessage(
        `Edge TTS finished with ${failedIds.length} failed part(s): ${failedIds
          .map((id) => `#${id}`)
          .join(", ")}. Click "Retry Failed TTS" to retry only those parts.`
      );
    }
  };

  const handleGenerateAllTts = async (workerCount: number) => {
    const eligible = parts.filter((p) => isTtsEligible(p));
    await runTtsBatch(eligible, "Generating Edge TTS", workerCount);
  };

  const handleGenerateRemainingTts = async (workerCount: number) => {
    const remaining = parts.filter((p) => isTtsEligible(p) && !p.ttsUrl);
    await runTtsBatch(remaining, "Generating Remaining TTS", workerCount);
  };

  const handleRetryFailedTts = async (workerCount: number) => {
    const failedSet = new Set(Object.keys(failedTtsMap).map(Number));
    const failedList = parts.filter((p) => failedSet.has(p.id));
    await runTtsBatch(failedList, "Retrying Failed TTS", workerCount);
  };

  const runSingleRenderPart = async (
    part: DialoguePart
  ): Promise<{ ok: boolean; cancelled?: boolean; error?: string }> => {
    if (!job) return { ok: false, error: "No active job" };
    setRenderingId(part.id);
    try {
      const res = await runCancellableFetch(
        `/api/render-part/${job.jobId}/${part.id}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            settings,
            sourceText: part.sourceText,
            translatedText: part.translatedText,
            useOriginalSound: part.useOriginalSound,
            videoSpeed: part.videoSpeed ?? null,
          }),
        },
        180000,
        `Part #${part.id} render`
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Clip render failed");
      setParts((prev) => prev.map((p) => (p.id === part.id ? data.part : p)));
      setMergedVideo(null);
      setFailedRenderMap((prev) => {
        if (!(part.id in prev)) return prev;
        const copy = { ...prev };
        delete copy[part.id];
        return copy;
      });
      return { ok: true };
    } catch (err) {
      if (err instanceof Error && err.name === "UserCancelledError") {
        return { ok: false, cancelled: true };
      }
      const msg = err instanceof Error ? err.message : "Clip render failed";
      setFailedRenderMap((prev) => ({ ...prev, [part.id]: msg }));
      return { ok: false, error: msg };
    } finally {
      setRenderingId(null);
    }
  };

  const handleRenderPart = async (partId: number) => {
    if (!job) return;
    const part = parts.find((p) => p.id === partId);
    if (!part) return;
    setErrorMessage("");
    cancelBatchRef.current = false;
    setActiveProcess("render_part");
    setBusyMessage(`Rendering Part #${partId}...`);
    const result = await runSingleRenderPart(part);
    setActiveProcess(null);
    setBusyMessage("");
    if (!result.ok && !result.cancelled && result.error) {
      setErrorMessage(`Part #${partId} render failed: ${result.error}`);
    }
  };

  const runRenderBatch = async (
    targetParts: DialoguePart[],
    labelPrefix: string,
    workerCount: number
  ) => {
    if (!job || targetParts.length === 0) return;
    setErrorMessage("");
    cancelBatchRef.current = false;
    setActiveProcess("render_all");
    const failedIds: number[] = [];
    const total = targetParts.length;
    // Renders are local ffmpeg jobs (RAM/CPU bound) — cap at 4 workers.
    const workerTotal = Math.max(1, Math.min(4, workerCount));
    let cursor = 0;
    let doneCount = 0;

    const summary = () =>
      `${failedIds.length > 0 ? ` · ${failedIds.length} failed` : ""}`;

    const runWorker = async () => {
      while (!cancelBatchRef.current) {
        const idx = cursor++;
        if (idx >= total) break;
        const p = targetParts[idx];
        setBusyMessage(
          `${labelPrefix} (${doneCount + 1}/${total} · Part #${p.id} · ${workerTotal} workers)${summary()}...`
        );
        const res = await runSingleRenderPart(p);
        doneCount++;
        if (res.cancelled || cancelBatchRef.current) break;
        if (!res.ok) failedIds.push(p.id);
        setBusyMessage(
          `${labelPrefix} (${doneCount}/${total} · ${workerTotal} workers)${summary()}...`
        );
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(workerTotal, total) }, () => runWorker())
    );

    const wasCancelled = cancelBatchRef.current;
    setActiveProcess(null);
    setBusyMessage("");
    if (failedIds.length > 0 && !wasCancelled) {
      setErrorMessage(
        `Batch render finished with ${failedIds.length} failed clip(s): ${failedIds
          .map((id) => `#${id}`)
          .join(", ")}. Click "Retry Failed Clips" to retry only those clips.`
      );
    }
  };

  const handleRenderAll = async (workerCount: number) => {
    await runRenderBatch(parts, "Rendering Clips", workerCount);
  };

  const handleRenderRemaining = async (workerCount: number) => {
    const remaining = parts.filter((p) => !p.renderedUrl);
    await runRenderBatch(remaining, "Rendering Remaining Clips", workerCount);
  };

  const handleRetryFailedRenders = async (workerCount: number) => {
    const failedSet = new Set(Object.keys(failedRenderMap).map(Number));
    const failedList = parts.filter((p) => failedSet.has(p.id));
    await runRenderBatch(failedList, "Retrying Failed Clips", workerCount);
  };

  const handleMergeAll = async () => {
    if (!job) return;
    setErrorMessage("");
    cancelBatchRef.current = false;
    setIsMerging(true);
    setActiveProcess("merge");
    setBusyMessage("Merging rendered clips into full video...");
    try {
      const res = await runCancellableFetch(
        `/api/merge-all/${job.jobId}`,
        { method: "POST" },
        1800000,
        "Merge clips"
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to merge clips");
      setMergedVideo({
        url: data.mergedUrl,
        duration: data.duration,
        clipCount: data.clipCount,
      });
    } catch (err) {
      if (!(err instanceof Error && err.name === "UserCancelledError")) {
        setErrorMessage(err instanceof Error ? err.message : "Merge failed");
      }
    } finally {
      setIsMerging(false);
      setActiveProcess(null);
      setBusyMessage("");
    }
  };

  const selectedVoiceName =
    voices.find((v) => v.id === settings.voice)?.name || settings.voice;

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex flex-col">
      {/* 3-Zone Top Bar Contract */}
      <header className="h-14 border-b border-slate-800/80 bg-[#0E131D] px-3 sm:px-6 flex items-center justify-between gap-3 md:gap-8 sticky top-0 z-30">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab("studio");
          }}
          className="text-sm sm:text-base font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0"
        >
          <span className="sm:hidden">AMTrecap</span>
          <span className="hidden sm:inline">AMTrecap Studio</span>
        </a>

        <nav className="flex items-center gap-3 sm:gap-6 text-xs sm:text-sm font-medium overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab("studio")}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
              activeTab === "studio"
                ? "border-indigo-500 text-white"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <span className="sm:hidden">Studio</span>
            <span className="hidden sm:inline">Studio Canvas</span>
          </button>
          <button
            type="button"
            disabled={!job}
            onClick={() => setActiveTab("splits")}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors disabled:opacity-40 ${
              activeTab === "splits"
                ? "border-indigo-500 text-white"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <span className="sm:hidden">Splits</span>
            <span className="hidden sm:inline">Dialogue Splits</span>
          </button>
          <button
            type="button"
            disabled={!job}
            onClick={() => setActiveTab("sync")}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors disabled:opacity-40 ${
              activeTab === "sync"
                ? "border-indigo-500 text-white"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <span className="sm:hidden">Render</span>
            <span className="hidden sm:inline">Script &amp; Render</span>
          </button>
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          {job && (
            <button
              type="button"
              onClick={handleResetAndReturnHome}
              title="Delete current video work and return to Home screen"
              className="px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-lg bg-slate-800 hover:bg-rose-600/90 border border-slate-700 hover:border-rose-500 text-xs font-medium text-slate-200 hover:text-white flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <Home className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Reset / Home</span>
            </button>
          )}
          <button
            type="button"
            disabled={Boolean(busyMessage)}
            onClick={() => fileInputRef.current?.click()}
            className="px-3 sm:px-4 py-1.5 sm:py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0"
          >
            <span className="sm:hidden">Upload</span>
            <span className="hidden sm:inline">Upload Video</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="video/*"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) handleUploadVideo(f);
            }}
            className="hidden"
          />
        </div>
      </header>

      {/* Active Task Banner with Manual Stop */}
      {(busyMessage || activeProcess !== null) && (
        <div className="bg-indigo-950/60 border-b border-indigo-500/30 px-6 py-2.5 flex items-center justify-between gap-3 text-xs text-indigo-200">
          <div className="flex items-center gap-3 min-w-0">
            <Loader2 className="w-4 h-4 animate-spin text-indigo-400 shrink-0" />
            <span className="truncate">{busyMessage || "Processing..."}</span>
          </div>
          <button
            type="button"
            onClick={handleStopProcess}
            className="px-3 py-1 rounded-md bg-red-600 hover:bg-red-500 text-white font-semibold flex items-center gap-1.5 shrink-0 whitespace-nowrap"
          >
            <Square className="w-3 h-3 fill-current" />
            Stop
          </button>
        </div>
      )}

      {/* Error Banner */}
      {errorMessage && (
        <div className="bg-red-950/60 border-b border-red-500/30 px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-red-200">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
            <span>{errorMessage}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {job && (
              <button
                type="button"
                onClick={handleResetAndReturnHome}
                className="px-2.5 py-1 rounded-md bg-rose-600 hover:bg-rose-500 text-white font-semibold flex items-center gap-1.5 whitespace-nowrap"
              >
                <Trash2 className="w-3 h-3" />
                Reset &amp; Return Home
              </button>
            )}
            <button
              type="button"
              onClick={() => setErrorMessage("")}
              aria-label="Dismiss error"
              className="text-red-300 hover:text-white p-0.5"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content Container */}
      <main className="flex-1 w-full max-w-[1440px] mx-auto px-6 py-6">
        {activeTab === "studio" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            <div className="lg:col-span-7">
              <StudioPreview
                job={job}
                logoUrl={logoUrl}
                gifUrl={gifUrl}
                settings={settings}
                onUpdateSetting={updateSetting}
                onUploadVideo={handleUploadVideo}
                onLoadSampleVideo={handleLoadSampleVideo}
                isBusy={Boolean(busyMessage)}
              />
            </div>
            <div className="lg:col-span-5">
              <SettingsSidebar
                settings={settings}
                voices={voices}
                fonts={fonts}
                hasJob={Boolean(job)}
                isBusy={Boolean(busyMessage)}
                onUpdateSetting={updateSetting}
                onUploadLogo={(f) => handleUploadAsset("logo", f)}
                onUploadBgm={(f) => handleUploadAsset("bgm", f)}
                onUploadGif={(f) => handleUploadAsset("gif", f)}
                gifUrl={gifUrl}
                bgmFilename={bgmFilename}
                onProceedSplit={() => handleSplit(0.5, 8.0, 0.25)}
                onStopProcess={handleStopProcess}
              />
            </div>
          </div>
        )}

        {activeTab === "splits" && job && (
          <DialogueSplitsView
            job={job}
            parts={parts}
            resolution={settings.resolution}
            isBusy={Boolean(busyMessage)}
            onChangeResolution={(res) => updateSetting("resolution", res)}
            onRerunSplit={handleSplit}
            onStopProcess={handleStopProcess}
            onProceedNext={() => setActiveTab("sync")}
          />
        )}

        {activeTab === "sync" && job && (
          <TranslationSyncView
            parts={parts}
            selectedVoiceName={selectedVoiceName}
            speechSpeed={settings.speechSpeed}
            resolution={settings.resolution}
            isBusy={Boolean(busyMessage)}
            activeProcess={activeProcess}
            ttsGeneratingIds={ttsGeneratingIds}
            renderingId={renderingId}
            isMerging={isMerging}
            failedTtsMap={failedTtsMap}
            failedRenderMap={failedRenderMap}
            mergedVideo={mergedVideo}
            geminiConfigured={configStatus.geminiConfigured}
            assemblyConfigured={configStatus.assemblyConfigured}
            onChangeResolution={(res) => updateSetting("resolution", res)}
            onTranscribe={handleTranscribe}
            onCopyAll={handleCopyAll}
            onPasteAll={handlePasteAll}
            onAutoTranslate={handleAutoTranslate}
            onUpdatePartText={handleUpdatePartText}
            onToggleOriginalSound={handleToggleOriginalSound}
            onUpdatePartVideoSpeed={handleUpdatePartVideoSpeed}
            onGenerateTtsPart={handleGenerateTtsPart}
            onGenerateAllTts={handleGenerateAllTts}
            onGenerateRemainingTts={handleGenerateRemainingTts}
            onRetryFailedTts={handleRetryFailedTts}
            onRenderPart={handleRenderPart}
            onRenderAll={handleRenderAll}
            onRenderRemaining={handleRenderRemaining}
            onRetryFailedRenders={handleRetryFailedRenders}
            onMergeAll={handleMergeAll}
            onStopProcess={handleStopProcess}
            onReturnHome={handleResetAndReturnHome}
          />
        )}
      </main>
    </div>
  );
}
