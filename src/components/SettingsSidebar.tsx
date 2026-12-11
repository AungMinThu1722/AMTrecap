import React, { useState } from "react";
import {
  Scissors, Volume2, Type, Image as ImageIcon, ShieldCheck,
  Sliders, Loader2, Play, Square
} from "lucide-react";
import type {
  AspectRatioKey,
  FontOption,
  OutputResolution,
  StudioSettings,
  VoiceOption,
} from "../types/studio";
import { COLOR_PRESETS } from "../types/studio";

interface SettingsSidebarProps {
  settings: StudioSettings;
  voices: VoiceOption[];
  fonts?: FontOption[];
  hasJob: boolean;
  isBusy: boolean;
  onUpdateSetting: <K extends keyof StudioSettings>(
    key: K,
    value: StudioSettings[K]
  ) => void;
  onUploadLogo: (file: File) => void;
  onUploadBgm: (file: File) => void;
  onUploadGif: (file: File) => void;
  gifUrl: string | null;
  bgmFilename: string | null;
  onProceedSplit: () => void;
  onStopProcess?: () => void;
}

const RATIOS: AspectRatioKey[] = ["9:16", "3:4", "16:9", "1:1", "4:5", "original"];
const RESOLUTIONS: OutputResolution[] = ["480p", "720p", "1080p"];
const TEXT_COLORS = ["#FFFFFF", "#FDE047", "#38BDF8", "#F472B6", "#4ADE80", "#FB923C"];
const STROKE_COLORS = ["#000000", "#1E293B", "#4F46E5", "#DC2626", "#FFFFFF"];

type SectionTab = "canvas" | "voice" | "style" | "fairuse";

export function SettingsSidebar({
  settings,
  voices,
  fonts = [],
  hasJob,
  isBusy,
  onUpdateSetting,
  onUploadLogo,
  onUploadBgm,
  onUploadGif,
  gifUrl,
  bgmFilename,
  onProceedSplit,
  onStopProcess,
}: SettingsSidebarProps) {
  const [section, setSection] = useState<SectionTab>("canvas");
  const [blurTab, setBlurTab] = useState<"main" | "logo">("main");
  const [samplingVoice, setSamplingVoice] = useState(false);

  // Server-provided fonts (built-ins + server/fonts/*.ttf). Keep the current
  // selection visible even if the file was removed from the folder.
  const fontOptions: FontOption[] = (() => {
    const list = fonts.length
      ? fonts
      : [
          { value: "Noto Sans Myanmar", label: "Noto Sans Myanmar (Clean)", builtin: true },
          { value: "Noto Serif Myanmar", label: "Noto Serif Myanmar (Drama)", builtin: true },
        ];
    if (!list.some((f) => f.value === settings.fontName)) {
      return [{ value: settings.fontName, label: settings.fontName }, ...list];
    }
    return list;
  })();

  const handlePlaySample = async () => {
    setSamplingVoice(true);
    try {
      const res = await fetch("/api/voices/sample", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          voiceId: settings.voice,
          speed: settings.speechSpeed,
        }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Failed to generate sample");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.onended = () => URL.revokeObjectURL(url);
      await audio.play();
    } catch (err) {
      console.error(err);
    } finally {
      setSamplingVoice(false);
    }
  };

  return (
    <aside className="bg-[#111724] border border-slate-800/80 rounded-xl p-5 flex flex-col justify-between gap-5">
      <div className="space-y-5">
        {/* Segmented Control for Settings Panels */}
        <div className="grid grid-cols-4 gap-1 p-1 bg-[#0B0F17] border border-slate-800/80 rounded-lg">
          {[
            { id: "canvas" as const, label: "Canvas", icon: Sliders },
            { id: "voice" as const, label: "Voice", icon: Volume2 },
            { id: "style" as const, label: "Sub & Logo", icon: Type },
            { id: "fairuse" as const, label: "Fair Use", icon: ShieldCheck },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id)}
              className={`py-2 px-2 rounded-md text-xs font-medium flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                section === tab.id
                  ? "bg-indigo-600 text-white"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <tab.icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          ))}
        </div>

        {/* SECTION 1: CANVAS & BLUR */}
        {section === "canvas" && (
          <div className="space-y-5">
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium text-slate-300">Output Resolution</span>
                <span className="text-[11px] text-slate-500">Pick before split / render</span>
              </div>
              <div className="grid grid-cols-3 gap-2 mb-4">
                {RESOLUTIONS.map((resOpt) => (
                  <button
                    key={resOpt}
                    type="button"
                    onClick={() => onUpdateSetting("resolution", resOpt)}
                    className={`py-2 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap font-mono ${
                      settings.resolution === resOpt
                        ? "bg-indigo-600 border-indigo-500 text-white"
                        : "bg-[#0B0F17] border-slate-800 text-slate-300 hover:border-slate-700"
                    }`}
                  >
                    {resOpt}
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium text-slate-300">Aspect Ratio</span>
                <div className="flex items-center gap-1 bg-[#0B0F17] p-0.5 rounded-md border border-slate-800">
                  {(["fit", "fill"] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => onUpdateSetting("fitMode", mode)}
                      className={`px-2.5 py-1 rounded text-[11px] font-medium capitalize ${
                        settings.fitMode === mode
                          ? "bg-slate-700 text-white"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {RATIOS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => onUpdateSetting("aspectRatio", r)}
                    className={`py-2 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
                      settings.aspectRatio === r
                        ? "bg-indigo-600 border-indigo-500 text-white"
                        : "bg-[#0B0F17] border-slate-800 text-slate-300 hover:border-slate-700"
                    }`}
                  >
                    {r === "original" ? "Original" : r}
                  </button>
                ))}
              </div>
            </div>

            <div className="border-t border-slate-800/80 pt-4 space-y-3.5">
              {/* 2-Tab Blur Mask Switcher matching screenshot */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setBlurTab("main")}
                  className={`py-2 px-2 rounded-lg text-xs font-medium border transition-colors ${
                    blurTab === "main"
                      ? "bg-indigo-600/20 border-indigo-500 text-indigo-200"
                      : "bg-[#0B0F17] border-slate-800 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  Subtitle / Main Blur
                </button>
                <button
                  type="button"
                  onClick={() => setBlurTab("logo")}
                  className={`py-2 px-2 rounded-lg text-xs font-medium border transition-colors ${
                    blurTab === "logo"
                      ? "bg-violet-600/20 border-violet-500 text-violet-200"
                      : "bg-[#0B0F17] border-slate-800 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  Logo / Title Blur
                </button>
              </div>

              {blurTab === "main" ? (
                <>
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-medium text-slate-200">Enable Blur Mask</div>
                      <div className="text-xs text-slate-400">Hides Chinese captions &amp; anchors Myanmar text</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.enableBlur}
                      onChange={(e) => onUpdateSetting("enableBlur", e.target.checked)}
                      className="w-4 h-4 accent-indigo-500 cursor-pointer"
                    />
                  </div>

                  {settings.enableBlur && (
                    <>
                      <div className="grid grid-cols-2 gap-2">
                        {[
                          { id: "box" as const, label: "Box Blur" },
                          { id: "filmstrip" as const, label: "Film Strip" },
                        ].map((st) => (
                          <button
                            key={st.id}
                            type="button"
                            onClick={() => onUpdateSetting("blurStyle", st.id)}
                            className={`py-1.5 rounded-lg text-xs font-medium border ${
                              settings.blurStyle === st.id
                                ? "bg-indigo-600/20 border-indigo-500 text-indigo-200"
                                : "bg-[#0B0F17] border-slate-800 text-slate-400"
                            }`}
                          >
                            {st.label}
                          </button>
                        ))}
                      </div>

                      <div className="grid grid-cols-2 gap-x-4 gap-y-3 text-xs">
                        <div>
                          <div className="flex justify-between text-slate-400 mb-1">
                            <span>Position X</span>
                            <span className="font-mono tabular-nums text-slate-200">{settings.blurX}%</span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={80}
                            value={settings.blurX}
                            onChange={(e) => onUpdateSetting("blurX", Number(e.target.value))}
                            className="w-full"
                          />
                        </div>
                        <div>
                          <div className="flex justify-between text-slate-400 mb-1">
                            <span>Position Y</span>
                            <span className="font-mono tabular-nums text-slate-200">{settings.blurY}%</span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={90}
                            value={settings.blurY}
                            onChange={(e) => onUpdateSetting("blurY", Number(e.target.value))}
                            className="w-full"
                          />
                        </div>
                        <div>
                          <div className="flex justify-between text-slate-400 mb-1">
                            <span>Width</span>
                            <span className="font-mono tabular-nums text-slate-200">{settings.blurW}%</span>
                          </div>
                          <input
                            type="range"
                            min={20}
                            max={100}
                            value={settings.blurW}
                            onChange={(e) => onUpdateSetting("blurW", Number(e.target.value))}
                            className="w-full"
                          />
                        </div>
                        <div>
                          <div className="flex justify-between text-slate-400 mb-1">
                            <span>Height</span>
                            <span className="font-mono tabular-nums text-slate-200">{settings.blurH}%</span>
                          </div>
                          <input
                            type="range"
                            min={6}
                            max={40}
                            value={settings.blurH}
                            onChange={(e) => onUpdateSetting("blurH", Number(e.target.value))}
                            className="w-full"
                          />
                        </div>
                      </div>

                      {settings.blurStyle === "box" && (
                        <div className="text-xs">
                          <div className="flex justify-between text-slate-400 mb-1">
                            <span>Blur Strength</span>
                            <span className="font-mono tabular-nums text-slate-200">{settings.blurStrength}%</span>
                          </div>
                          <input
                            type="range"
                            min={15}
                            max={100}
                            value={settings.blurStrength}
                            onChange={(e) => onUpdateSetting("blurStrength", Number(e.target.value))}
                            className="w-full"
                          />
                        </div>
                      )}
                    </>
                  )}
                </>
              ) : (
                <>
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-medium text-slate-200">Enable Logo / Title Blur</div>
                      <div className="text-xs text-slate-400">Independent box to cover source watermarks/titles</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.enableLogoBlur}
                      onChange={(e) => onUpdateSetting("enableLogoBlur", e.target.checked)}
                      className="w-4 h-4 accent-violet-500 cursor-pointer"
                    />
                  </div>

                  {settings.enableLogoBlur && (
                    <div className="space-y-3 text-xs">
                      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
                        <div>
                          <div className="flex justify-between text-slate-400 mb-1">
                            <span>X Position</span>
                            <span className="font-mono tabular-nums text-slate-200">{settings.logoBlurX}%</span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={90}
                            value={settings.logoBlurX}
                            onChange={(e) => onUpdateSetting("logoBlurX", Number(e.target.value))}
                            className="w-full"
                          />
                        </div>
                        <div>
                          <div className="flex justify-between text-slate-400 mb-1">
                            <span>Y Position</span>
                            <span className="font-mono tabular-nums text-slate-200">{settings.logoBlurY}%</span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={90}
                            value={settings.logoBlurY}
                            onChange={(e) => onUpdateSetting("logoBlurY", Number(e.target.value))}
                            className="w-full"
                          />
                        </div>
                        <div>
                          <div className="flex justify-between text-slate-400 mb-1">
                            <span>Width</span>
                            <span className="font-mono tabular-nums text-slate-200">{settings.logoBlurW}%</span>
                          </div>
                          <input
                            type="range"
                            min={8}
                            max={60}
                            value={settings.logoBlurW}
                            onChange={(e) => onUpdateSetting("logoBlurW", Number(e.target.value))}
                            className="w-full"
                          />
                        </div>
                        <div>
                          <div className="flex justify-between text-slate-400 mb-1">
                            <span>Height</span>
                            <span className="font-mono tabular-nums text-slate-200">{settings.logoBlurH}%</span>
                          </div>
                          <input
                            type="range"
                            min={4}
                            max={30}
                            value={settings.logoBlurH}
                            onChange={(e) => onUpdateSetting("logoBlurH", Number(e.target.value))}
                            className="w-full"
                          />
                        </div>
                      </div>

                      <div>
                        <div className="flex justify-between text-slate-400 mb-1">
                          <span>Logo Blur Strength</span>
                          <span className="font-mono tabular-nums text-slate-200">{settings.logoBlurStrength}%</span>
                        </div>
                        <input
                          type="range"
                          min={15}
                          max={100}
                          value={settings.logoBlurStrength}
                          onChange={(e) => onUpdateSetting("logoBlurStrength", Number(e.target.value))}
                          className="w-full"
                        />
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {/* SECTION 2: AI VOICEOVER */}
        {section === "voice" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-medium text-slate-200">AI Voiceover Model</div>
                <div className="text-xs text-slate-400">Microsoft Edge Neural TTS ({voices.length} Voices)</div>
              </div>
              <button
                type="button"
                disabled={samplingVoice}
                onClick={handlePlaySample}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 flex items-center gap-1.5 whitespace-nowrap"
              >
                {samplingVoice ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5 text-indigo-400" />
                )}
                Sample Voice
              </button>
            </div>

            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {voices.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => onUpdateSetting("voice", v.id)}
                  className={`w-full text-left px-3.5 py-2.5 rounded-lg border transition-colors flex items-center justify-between ${
                    settings.voice === v.id
                      ? "bg-indigo-600/15 border-indigo-500 text-white"
                      : "bg-[#0B0F17] border-slate-800 text-slate-300 hover:border-slate-700"
                  }`}
                >
                  <div>
                    <div className="text-sm font-medium">{v.name}</div>
                    <div className="text-xs text-slate-400">
                      {v.lang} · {v.gender} · Edge Neural
                    </div>
                  </div>
                  <span
                    className={`w-2.5 h-2.5 rounded-full border ${
                      settings.voice === v.id
                        ? "bg-indigo-500 border-indigo-400"
                        : "border-slate-600"
                    }`}
                  />
                </button>
              ))}
            </div>

            <div className="border-t border-slate-800/80 pt-4 text-xs">
              <div className="flex justify-between text-slate-400 mb-1.5">
                <span>Base Speech Speed</span>
                <span className="font-mono tabular-nums text-slate-200">
                  {settings.speechSpeed.toFixed(2)}x
                </span>
              </div>
              <input
                type="range"
                min={0.8}
                max={1.4}
                step={0.05}
                value={settings.speechSpeed}
                onChange={(e) => onUpdateSetting("speechSpeed", Number(e.target.value))}
                className="w-full"
              />
              <p className="text-[11px] text-slate-500 mt-2">
                Audio tempo &amp; video speed automatically synchronize per clip during render.
              </p>
            </div>
          </div>
        )}

        {/* SECTION 3: SUBTITLES & CHANNEL LOGO */}
        {section === "style" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-medium text-slate-200">Auto-Scale Myanmar Subtitles</div>
                <div className="text-xs text-slate-400">Scales font automatically inside Blur Box</div>
              </div>
              <input
                type="checkbox"
                checked={settings.enableSubtitles}
                onChange={(e) => onUpdateSetting("enableSubtitles", e.target.checked)}
                className="w-4 h-4 accent-indigo-500"
              />
            </div>

            {settings.enableSubtitles && (
              <div className="space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-300">Place inside Blur Box</span>
                  <input
                    type="checkbox"
                    checked={settings.subOverBlur}
                    onChange={(e) => onUpdateSetting("subOverBlur", e.target.checked)}
                    className="w-4 h-4 accent-indigo-500"
                  />
                </div>

                {/* Font Size Auto vs Manual */}
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-300">Font Size Mode</span>
                    <div className="flex items-center gap-1 bg-[#0B0F17] p-0.5 rounded-md border border-slate-800">
                      <button
                        type="button"
                        onClick={() => onUpdateSetting("autoFontSize", true)}
                        className={`px-2.5 py-1 rounded text-[11px] font-medium ${
                          settings.autoFontSize
                            ? "bg-indigo-600 text-white"
                            : "text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        Auto Fit
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateSetting("autoFontSize", false)}
                        className={`px-2.5 py-1 rounded text-[11px] font-medium ${
                          !settings.autoFontSize
                            ? "bg-indigo-600 text-white"
                            : "text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        Manual
                      </button>
                    </div>
                  </div>
                  {!settings.autoFontSize && (
                    <div>
                      <div className="flex justify-between text-slate-400 mb-1">
                        <span>Subtitle Size</span>
                        <span className="font-mono tabular-nums text-slate-200">{settings.manualFontSize}px</span>
                      </div>
                      <input
                        type="range"
                        min={20}
                        max={64}
                        step={2}
                        value={settings.manualFontSize}
                        onChange={(e) => onUpdateSetting("manualFontSize", Number(e.target.value))}
                        className="w-full"
                      />
                    </div>
                  )}
                </div>

                <div>
                  <label className="text-slate-400 block mb-1">Myanmar Font</label>
                  <select
                    value={settings.fontName}
                    onChange={(e) =>
                      onUpdateSetting("fontName", e.target.value)
                    }
                    className="w-full bg-[#0B0F17] border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-200"
                  >
                    {fontOptions.map((f) => (
                      <option key={f.value} value={f.value}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                  <p className="text-[10px] text-slate-500 mt-1">
                    {fonts.length > 2
                      ? `${fonts.length} fonts available — drop new .ttf files into server/fonts/`
                      : "Fonts load from server/fonts/"}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-slate-400 block mb-1.5">Text Color</label>
                    <div className="flex gap-1.5 flex-wrap">
                      {TEXT_COLORS.map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => onUpdateSetting("textColor", c)}
                          style={{ backgroundColor: c }}
                          aria-label={`Text color ${c}`}
                          className={`w-6 h-6 rounded-full border-2 ${
                            settings.textColor === c
                              ? "border-indigo-400 scale-110"
                              : "border-slate-700"
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="text-slate-400 block mb-1.5">Stroke Color</label>
                    <div className="flex gap-1.5 flex-wrap">
                      {STROKE_COLORS.map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => onUpdateSetting("strokeColor", c)}
                          style={{ backgroundColor: c }}
                          aria-label={`Stroke color ${c}`}
                          className={`w-6 h-6 rounded-full border-2 ${
                            settings.strokeColor === c
                              ? "border-indigo-400 scale-110"
                              : "border-slate-700"
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="flex justify-between text-slate-400 mb-1">
                      <span>Stroke</span>
                      <span className="font-mono tabular-nums text-slate-200">{settings.strokeWidth.toFixed(1)}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={6}
                      step={0.5}
                      value={settings.strokeWidth}
                      onChange={(e) => onUpdateSetting("strokeWidth", Number(e.target.value))}
                      className="w-full"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-slate-400 mb-1">
                      <span>Box Opacity</span>
                      <span className="font-mono tabular-nums text-slate-200">{settings.boxOpacity}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={90}
                      step={5}
                      value={settings.boxOpacity}
                      onChange={(e) => onUpdateSetting("boxOpacity", Number(e.target.value))}
                      className="w-full"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Channel Logo */}
            <div className="border-t border-slate-800/80 pt-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-medium text-slate-200">Channel Logo &amp; BGM</span>
                <label className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer flex items-center gap-1.5 whitespace-nowrap">
                  <ImageIcon className="w-3.5 h-3.5 text-indigo-400" />
                  Upload Logo
                  <input
                    type="file"
                    accept="image/*"
                    disabled={!hasJob}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) onUploadLogo(f);
                    }}
                    className="hidden"
                  />
                </label>
              </div>

              <div className="grid grid-cols-3 gap-2">
                {(["original", "circle", "square"] as const).map((shape) => (
                  <button
                    key={shape}
                    type="button"
                    onClick={() => onUpdateSetting("logoShape", shape)}
                    className={`py-1.5 rounded-md border capitalize ${
                      settings.logoShape === shape
                        ? "bg-indigo-600/20 border-indigo-500 text-indigo-200"
                        : "bg-[#0B0F17] border-slate-800 text-slate-400"
                    }`}
                  >
                    {shape}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onUpdateSetting("logoX", 5);
                    onUpdateSetting("logoY", 4);
                  }}
                  className="py-1.5 rounded-md bg-[#0B0F17] border border-slate-800 hover:border-slate-700 text-slate-300"
                >
                  Top-Left Preset
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onUpdateSetting("logoX", 78);
                    onUpdateSetting("logoY", 4);
                  }}
                  className="py-1.5 rounded-md bg-[#0B0F17] border border-slate-800 hover:border-slate-700 text-slate-300"
                >
                  Top-Right Preset
                </button>
              </div>

              <div className="flex items-center justify-between pt-1">
                <span className="text-slate-400 truncate max-w-[160px]">
                  {bgmFilename ? `BGM: ${bgmFilename}` : "Background Music (Optional)"}
                </span>
                <label className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer whitespace-nowrap">
                  Select Audio
                  <input
                    type="file"
                    accept="audio/*"
                    disabled={!hasJob}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) onUploadBgm(f);
                    }}
                    className="hidden"
                  />
                </label>
              </div>
              {bgmFilename && (
                <div>
                  <div className="flex justify-between text-slate-400 mb-1">
                    <span>BGM Volume</span>
                    <span className="font-mono tabular-nums text-slate-200">{settings.bgmVolume}%</span>
                  </div>
                  <input
                    type="range"
                    min={5}
                    max={60}
                    value={settings.bgmVolume}
                    onChange={(e) => onUpdateSetting("bgmVolume", Number(e.target.value))}
                    className="w-full"
                  />
                </div>
              )}

              {/* GIF overlay (e.g. subscribe button) — independent of the logo */}
              <div className="flex items-center justify-between pt-1">
                <span className="text-slate-400 truncate max-w-[160px]">
                  {gifUrl ? "GIF Overlay: attached" : "GIF Overlay (Optional)"}
                </span>
                <label className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer whitespace-nowrap">
                  Upload GIF
                  <input
                    type="file"
                    accept="image/gif,.gif"
                    disabled={!hasJob}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) onUploadGif(f);
                    }}
                    className="hidden"
                  />
                </label>
              </div>
              {gifUrl && (
                <div className="space-y-3">
                  <div>
                    <div className="flex justify-between text-slate-400 mb-1">
                      <span>GIF Size</span>
                      <span className="font-mono tabular-nums text-slate-200">{settings.gifSize}%</span>
                    </div>
                    <input
                      type="range"
                      min={4}
                      max={40}
                      value={settings.gifSize}
                      onChange={(e) => onUpdateSetting("gifSize", Number(e.target.value))}
                      className="w-full"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-slate-400 mb-1">
                      <span>GIF Position X</span>
                      <span className="font-mono tabular-nums text-slate-200">{settings.gifX}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={94}
                      value={settings.gifX}
                      onChange={(e) => onUpdateSetting("gifX", Number(e.target.value))}
                      className="w-full"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-slate-400 mb-1">
                      <span>GIF Position Y</span>
                      <span className="font-mono tabular-nums text-slate-200">{settings.gifY}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={94}
                      value={settings.gifY}
                      onChange={(e) => onUpdateSetting("gifY", Number(e.target.value))}
                      className="w-full"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Manual Faint Text Watermark */}
            <div className="border-t border-slate-800/80 pt-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-medium text-slate-200">Faint Text Watermark</div>
                  <div className="text-xs text-slate-400">Type your own handle/credit subtly over video</div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.enableWatermark}
                  onChange={(e) => onUpdateSetting("enableWatermark", e.target.checked)}
                  className="w-4 h-4 accent-indigo-500 cursor-pointer"
                />
              </div>

              {settings.enableWatermark && (
                <div className="space-y-3">
                  <div>
                    <label className="text-slate-400 block mb-1">Watermark Text (Manual)</label>
                    <input
                      type="text"
                      value={settings.watermarkText}
                      onChange={(e) => onUpdateSetting("watermarkText", e.target.value)}
                      placeholder="e.g. @AMTrecap or မြန်မာစာတန်း..."
                      className="w-full bg-[#0B0F17] border border-slate-800 focus:border-indigo-500 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
                    <div>
                      <div className="flex justify-between text-slate-400 mb-1">
                        <span>Opacity (Faint)</span>
                        <span className="font-mono tabular-nums text-slate-200">{settings.watermarkOpacity}%</span>
                      </div>
                      <input
                        type="range"
                        min={10}
                        max={75}
                        step={5}
                        value={settings.watermarkOpacity}
                        onChange={(e) => onUpdateSetting("watermarkOpacity", Number(e.target.value))}
                        className="w-full"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-slate-400 mb-1">
                        <span>Text Size</span>
                        <span className="font-mono tabular-nums text-slate-200">{settings.watermarkSize}px</span>
                      </div>
                      <input
                        type="range"
                        min={18}
                        max={64}
                        step={2}
                        value={settings.watermarkSize}
                        onChange={(e) => onUpdateSetting("watermarkSize", Number(e.target.value))}
                        className="w-full"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-slate-400 mb-1">
                        <span>Position X</span>
                        <span className="font-mono tabular-nums text-slate-200">{settings.watermarkX}%</span>
                      </div>
                      <input
                        type="range"
                        min={5}
                        max={95}
                        value={settings.watermarkX}
                        onChange={(e) => onUpdateSetting("watermarkX", Number(e.target.value))}
                        className="w-full"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-slate-400 mb-1">
                        <span>Position Y</span>
                        <span className="font-mono tabular-nums text-slate-200">{settings.watermarkY}%</span>
                      </div>
                      <input
                        type="range"
                        min={5}
                        max={95}
                        value={settings.watermarkY}
                        onChange={(e) => onUpdateSetting("watermarkY", Number(e.target.value))}
                        className="w-full"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* SECTION 4: FAIR USE & BORDER */}
        {section === "fairuse" && (
          <div className="space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-medium text-slate-200">Mirror Video (Horizontal Flip)</div>
                <div className="text-xs text-slate-400">Flips orientation for copyright safety</div>
              </div>
              <input
                type="checkbox"
                checked={settings.mirrorVideo}
                onChange={(e) => onUpdateSetting("mirrorVideo", e.target.checked)}
                className="w-4 h-4 accent-indigo-500"
              />
            </div>

            <div className="border-t border-slate-800/80 pt-4 flex items-center justify-between">
              <div>
                <div className="text-sm font-medium text-slate-200">Enable Fair Use Freeze Frame</div>
                <div className="text-xs text-slate-400">
                  Pauses frame &amp; zooms in ONLY on the frozen frame
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.enableFreezeFrame}
                onChange={(e) => onUpdateSetting("enableFreezeFrame", e.target.checked)}
                className="w-4 h-4 accent-indigo-500 cursor-pointer"
              />
            </div>

            {settings.enableFreezeFrame && (
              <div className="space-y-3.5 bg-[#0B0F17] border border-slate-800/90 rounded-lg p-3.5">
                <div>
                  <div className="flex justify-between items-center text-slate-400 mb-1.5">
                    <span>Freeze Interval (Every N sec)</span>
                    <span className="font-mono tabular-nums text-slate-200">{settings.freezeInterval}s</span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5 mb-2">
                    {[4, 6, 10, 20].map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => onUpdateSetting("freezeInterval", sec)}
                        className={`py-1 rounded text-[11px] font-mono border transition-colors ${
                          settings.freezeInterval === sec
                            ? "bg-indigo-600 border-indigo-500 text-white"
                            : "bg-[#111724] border-slate-800 text-slate-300 hover:border-slate-700"
                        }`}
                      >
                        {sec}s
                      </button>
                    ))}
                  </div>
                  <input
                    type="range"
                    min={3}
                    max={20}
                    step={1}
                    value={settings.freezeInterval}
                    onChange={(e) => onUpdateSetting("freezeInterval", Number(e.target.value))}
                    className="w-full"
                  />
                </div>

                <div>
                  <div className="flex justify-between items-center text-slate-400 mb-1.5">
                    <span>Freeze Duration (Pause &amp; Zoom)</span>
                    <span className="font-mono tabular-nums text-slate-200">{settings.freezeDuration}s</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 mb-2">
                    {[1, 2, 3].map((dur) => (
                      <button
                        key={dur}
                        type="button"
                        onClick={() => onUpdateSetting("freezeDuration", dur)}
                        className={`py-1 rounded text-[11px] font-mono border transition-colors ${
                          settings.freezeDuration === dur
                            ? "bg-indigo-600 border-indigo-500 text-white"
                            : "bg-[#111724] border-slate-800 text-slate-300 hover:border-slate-700"
                        }`}
                      >
                        {dur}s
                      </button>
                    ))}
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={4}
                    step={0.5}
                    value={settings.freezeDuration}
                    onChange={(e) => onUpdateSetting("freezeDuration", Number(e.target.value))}
                    className="w-full"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-slate-400 mb-1">
                    <span>Freeze Zoom-In Power</span>
                    <span className="font-mono tabular-nums text-slate-200">{settings.zoomPower.toFixed(2)}x</span>
                  </div>
                  <input
                    type="range"
                    min={1.05}
                    max={1.5}
                    step={0.05}
                    value={settings.zoomPower}
                    onChange={(e) => onUpdateSetting("zoomPower", Number(e.target.value))}
                    className="w-full"
                  />
                </div>

                <div className="flex items-center justify-between pt-1 border-t border-slate-800/80">
                  <div>
                    <div className="text-xs font-medium text-slate-200">Random Focal Point</div>
                    <div className="text-[11px] text-slate-500">Varies zoom anchor per frozen frame</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.randomZoom)}
                    onChange={(e) => onUpdateSetting("randomZoom", e.target.checked)}
                    className="w-4 h-4 accent-indigo-500 cursor-pointer"
                  />
                </div>
              </div>
            )}

            <div className="border-t border-slate-800/80 pt-4 flex items-center justify-between">
              <div>
                <div className="text-sm font-medium text-slate-200">Video Border Frame</div>
                <div className="text-xs text-slate-400">Solid color or blurred (Prisma) frame, thickness &amp; edge gap</div>
              </div>
              <input
                type="checkbox"
                checked={settings.enableBorder}
                onChange={(e) => onUpdateSetting("enableBorder", e.target.checked)}
                className="w-4 h-4 accent-indigo-500 cursor-pointer"
              />
            </div>

            {settings.enableBorder && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">Border Style</span>
                  <div className="flex items-center gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-lg text-xs">
                    {(["solid", "blur"] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => onUpdateSetting("borderStyle", s)}
                        className={`px-3 py-1 rounded font-medium transition-colors ${
                          (settings.borderStyle ?? "solid") === s
                            ? "bg-indigo-600 text-white"
                            : "text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        {s === "solid" ? "Color" : "Blur"}
                      </button>
                    ))}
                  </div>
                </div>

                {(settings.borderStyle ?? "solid") === "solid" && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">Border Color</span>
                  <div className="flex items-center gap-2">
                    {["#E2E8F0", "#FDE047", "#38BDF8", "#F472B6", "#4ADE80"].map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => onUpdateSetting("borderColor", c)}
                        style={{ backgroundColor: c }}
                        aria-label={`Border color ${c}`}
                        className={`w-5 h-5 rounded-full border-2 ${
                          settings.borderColor.toLowerCase() === c.toLowerCase()
                            ? "border-indigo-400 scale-110"
                            : "border-slate-700"
                        }`}
                      />
                    ))}
                    <input
                      type="color"
                      value={settings.borderColor}
                      onChange={(e) => onUpdateSetting("borderColor", e.target.value)}
                      aria-label="Custom border color"
                      className="w-7 h-6 rounded bg-transparent border border-slate-700 cursor-pointer"
                    />
                  </div>
                </div>
                )}

                <div>
                  <div className="flex justify-between text-slate-400 mb-1">
                    <span>Border Stroke Thickness</span>
                    <span className="font-mono tabular-nums text-slate-200">~{settings.borderWidth}px</span>
                  </div>
                  <input
                    type="range"
                    min={2}
                    max={24}
                    step={1}
                    value={settings.borderWidth}
                    onChange={(e) => onUpdateSetting("borderWidth", Number(e.target.value))}
                    className="w-full"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-slate-400 mb-1">
                    <span>Edge Separation Gap</span>
                    <span className="font-mono tabular-nums text-slate-200">~{settings.borderGap}px</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={48}
                    step={1}
                    value={settings.borderGap}
                    onChange={(e) => onUpdateSetting("borderGap", Number(e.target.value))}
                    className="w-full"
                  />
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateSetting("borderColor", "#E2E8F0");
                      onUpdateSetting("borderWidth", 6);
                      onUpdateSetting("borderGap", 14);
                      onUpdateSetting("borderStyle", "solid");
                    }}
                    className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-300"
                  >
                    Reset Default
                  </button>
                </div>
              </div>
            )}

            <div className="border-t border-slate-800/80 pt-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-medium text-slate-200">Color Grading</div>
                  <div className="text-xs text-slate-400">Preset look applied to footage &amp; preview</div>
                </div>
              </div>

              <div className="mt-3 space-y-3">
                <div className="flex items-center justify-start gap-1 flex-wrap p-1 bg-[#0B0F17] border border-slate-800 rounded-lg text-xs">
                  {COLOR_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => onUpdateSetting("colorPreset", p.id)}
                      className={`px-2.5 py-1 rounded font-medium transition-colors ${
                        (settings.colorPreset ?? "none") === p.id
                          ? "bg-indigo-600 text-white"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                {(settings.colorPreset ?? "none") !== "none" && (
                  <div>
                    <div className="flex justify-between text-slate-400 mb-1">
                      <span>Intensity</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {settings.colorIntensity ?? 100}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={settings.colorIntensity ?? 100}
                      onChange={(e) => onUpdateSetting("colorIntensity", Number(e.target.value))}
                      className="w-full"
                    />
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Primary CTA + Stop when running */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={!hasJob || isBusy}
          onClick={onProceedSplit}
          className="flex-1 py-3 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-sm font-semibold text-white flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
        >
          {isBusy ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Scissors className="w-4 h-4" />
          )}
          {isBusy ? "Processing..." : "Auto-Detect Silence & Split Clips"}
        </button>
        {isBusy && onStopProcess && (
          <button
            type="button"
            onClick={onStopProcess}
            className="py-3 px-4 rounded-xl bg-red-600 hover:bg-red-500 text-sm font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
            Stop
          </button>
        )}
      </div>
    </aside>
  );
}
