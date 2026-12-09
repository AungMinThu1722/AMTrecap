# Android Feature Parity Audit

Audit date: 2026-12-09. Target branch: `android-native`. Goal: full-feature native port of the Web App, with mobile-responsive layout.

Status: **Implemented** = found in Android source; **Partial** = related capability exists but workflow/settings differ; **Missing** = no corresponding implementation found in inspected Android files; **Not verified** = evidence insufficient.

## Feature matrix

| Area | Web App source / behavior | Android source evidence | Status | Required work |
|---|---|---|---|---|
| Navigation | `src/App.tsx`: Studio, Splits, Sync tabs | `AMTrecapApp.kt`: Home, Studio, Settings; one long Studio screen | Partial | Restore Studio / Dialogue Splits / Script & Render workflow destinations. |
| Studio canvas | `StudioPreview.tsx` + `SettingsSidebar.tsx`: interactive preview and grouped settings | `StudioScreen.kt`: sequential cards; no equivalent canvas/sidebar | Partial | Recreate preview canvas and settings panels, mobile responsive. |
| Video import | `handleUploadVideo`, `POST /api/upload` | Native picker and app-private copy | Implemented | Retain supported formats and metadata. |
| Sample video | `handleLoadSampleVideo`, `POST /api/sample-video` | No sample action found | Missing | Add demo/sample project. |
| Project recovery | Web localStorage last-job recovery and server snapshots | Room project persistence | Partial | Verify media, parts, render settings and artifacts survive process death/reopen. |
| Dialogue split | `DialogueSplitsView.tsx`, `POST /api/split`, silence/max-duration/breathing | `DialogueSplitEngine.kt`; pause and max cue controls | Partial | Match breathing parameter and dedicated review flow. |
| Split review batches | `DialogueSplitsView.tsx`: 50-part pages and cue preview | No 50-part tabs/dedicated screen found | Missing | Add 50-part pagination and preview. |
| Transcription language | `TranslationSyncView.tsx` language selector; API accepts language | No language selector in Studio UI | Missing | Add source-language selector. |
| Transcription provider | Web auto / AssemblyAI / Gemini selector | Integrations exist; one Transcribe action | Partial | Add provider selector and auto status. |
| Transcription workers | Web worker count and server-side concurrency | No worker control found | Missing | Add bounded worker setting and progress. |
| Copy batch prompt | `handleCopyBatch`, `GET /api/copy-prompt` | No UI action found | Missing | Copy current batch/range prompt. |
| Paste all translation | Paste dialog and `POST /api/paste-translation` parser | No paste/import UI found | Missing | Parse numbered parts and validate IDs. |
| Copy full transcript | `handleCopyMovieTranscript` with master prompt | No corresponding action found | Missing | Add full transcript copy. |
| Auto translation | `handleAutoTranslate`, `POST /api/translate-gemini` | Gemini translator and Translate action | Implemented | Add scope/retry controls. |
| Part text editing | Source and translated text editing | `DialogueEditorCard.kt` edits both | Implemented | Connect paste/import and validation. |
| Part timing | Start/end editing | Android editor has start/end | Implemented | Add overlap/range validation. |
| Original sound per part | `handleToggleOriginalSound` persists per-part flag | No field/control found in Android part model/editor | Missing | Add persisted per-part audio mode and render mixing. |
| Per-part video speed | `handleUpdatePartVideoSpeed` | No speed field/control found | Missing | Add speed state and render sync logic. |
| Voice/rate | Web voice list, sample and speed | Android Edge voice/rate and gateway | Partial | Match voice list, sample and rate range. |
| Per-part TTS | Web `POST /api/tts-part` | MP3 generation/playback and batch TTS | Partial | Add explicit generate/force-regenerate per part. |
| TTS workers | Web configurable TTS concurrency | Android batch generation is sequential | Partial | Add bounded worker queue and cancellation. |
| Generate remaining TTS | Web skips completed parts and exposes remaining action | Hash-based skip exists, dedicated action not found | Partial | Add Remaining action/count. |
| Retry failed TTS | Web failed map and retry action | No failed queue/retry UI found | Missing | Track per-part failures and retry. |
| Stale TTS detection | Web request key; Android SHA-256 text/voice/rate hash | `StudioScreen.kt`, `DialoguePartEntity.kt` | Implemented | Keep and regression-test invalidation. |
| Per-part render | Web `POST /api/render-part` | Full dubbed-video render only; no per-part render action found | Missing | Add individual rendered clip pipeline. |
| Render workers | Web configurable render concurrency | No render worker setting found | Missing | Add bounded concurrency after per-part render. |
| Remaining/retry renders | Web remaining and retry-failed actions | No equivalent state/actions found | Missing | Add resumable render queue and retry. |
| Part render preview | Web rendered-part preview modal | Android part MP3 playback only | Missing | Add Media3 rendered clip preview. |
| Full dubbed render | Web FFmpeg per-part render | Android Media3 full render, voice/BGM/subtitle mix | Partial | Implement complete Web render-settings parity. |
| Resolution | Web 480p/720p/1080p | No resolution selector found | Missing | Add presets and output sizing. |
| Aspect ratio / fit | Web 9:16, 3:4, 16:9, 1:1, 4:5, original; fit/fill | No corresponding controls found | Missing | Add ratio and fit/fill. |
| Main blur mask | Web enable, box/filmstrip, X/Y/W/H/strength | No blur effect/settings found in Android renderer | Missing | Add draggable/resizable mask and blur modes. |
| Logo/title blur | Web independent mask and strength | No matching effect found | Missing | Add independent mask. |
| Subtitle enable/placement | Web enable and inside/over blur placement | Android subtitle burn-in exists, no controls found | Partial | Add enable and placement. |
| Subtitle font/size | Web Myanmar font, auto/manual size | Android grapheme-safe wrapping, no font/size controls found | Partial | Add bundled font selection and size modes. |
| Subtitle style | Web text/stroke color, stroke width, box opacity | No matching controls found | Missing | Add style controls to settings and renderer. |
| Logo | Web upload, shape, size, X/Y | Android picker, size, four-corner placement | Partial | Add free X/Y and original/circle/square shape. |
| BGM | Web upload and volume | Android picker, volume, loop, fade | Implemented | Validate offset and timing parity. |
| Watermark | Web text, opacity, size, X/Y | No watermark control/effect found | Missing | Add text watermark. |
| Mirror | Web horizontal flip | No control/effect found | Missing | Add horizontal flip. |
| Fair-use freeze frame | Web interval, duration, zoom, random focal point | No controls/effect found | Missing | Implement configurable freeze/zoom sequence. |
| Border | Web solid/blur, color, width, gap | No controls/effect found | Missing | Add border styles and geometry. |
| Color grading | Web presets none/vintage/warm/cool/punchy/matte/mono + intensity | No controls/effect found | Missing | Add presets and intensity. |
| Multi-clip merge | Web Merge All rendered clips | Android manual source-clip merge, reorder and trim | Partial | Add merge of rendered parts; preserve existing manual merge. |
| Merged preview | Web merged-video preview/download | Android export exists; preview parity not confirmed | Partial | Add merged output preview. |
| Export | Web part/merged downloads and transcript helpers | Android Burmese SRT, audio-timed SRT, MP4/document export | Partial | Match export variants and sharing. |
| Stop/cancel | Web abort controllers and Stop Process | Android coroutine operation state; no global stop control found | Partial | Add cancellation across all long operations and safe recovery. |
| Error/retry | Web per-part TTS/render failure maps | Android operation status/errors; no per-part retry maps found | Partial | Add actionable failure state and retry. |
| Settings persistence | Web persists full `StudioSettings` | Android persists selected voice/audio/BGM/logo/project data; no full settings schema found | Partial | Add versioned project render settings and migrations. |

## Source files reviewed

**Web:** `src/App.tsx`, `src/types/studio.ts`, `src/components/SettingsSidebar.tsx`, `src/components/StudioPreview.tsx`, `src/components/DialogueSplitsView.tsx`, `src/components/TranslationSyncView.tsx`, `server.ts`.

**Android:** `AMTrecapApp.kt`, `StudioScreen.kt`, `DialogueEditorCard.kt`, `SettingsScreen.kt`, `DialogueSplitEngine.kt`, `VideoRenderEngine.kt`, Room project/dialogue entities and DAO.

## Recommended implementation order

1. **Data model foundation:** versioned project render-settings model covering the Web `StudioSettings` schema; extend part state for original sound, video speed, TTS/render status, failures and artifact references; add Room migrations and recovery tests.
2. **Script & Render parity:** language/provider/workers; copy batch prompt, paste translation, copy full transcript; 50-part tabs; per-part original sound/speed; generate remaining and retry failed TTS.
3. **Per-part rendering:** render one/remaining/retry failed, render workers, cancellation, part preview and merge rendered parts.
4. **Studio Canvas parity:** resolution, ratio, fit mode, blur masks, subtitle typography/style, logo shape/position, watermark, mirror, freeze frame, border and grading; interactive preview overlays.
5. **Polish and validation:** restore the three Web workflow destinations and compare rendered outputs; test Android 10+, long videos, low-memory, interruption and recovery.

## Verification limits
- This is a source-level audit, not a runtime/device test.
- “Missing” means no implementation was found in the inspected Android source files; it does not rule out unreviewed experimental code.
- Preserve existing native features: local projects, Edge TTS gateway, Media3 rendering, BGM loop/fade, logo placement and trimmed manual clip merge.
- All Android work must target `android-native`; do not modify `main`.
