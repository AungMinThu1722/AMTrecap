# AMTrecap Feature Audit

Initial source inspection covers src/App.tsx, four primary React components, server.ts and server service modules.

| Feature | Source evidence | Native status |
|---|---|---|
| Video upload and job creation | /api/upload, /api/sample-video | Pending |
| Dialogue split detection | detectDialogueSplits in server/videoProcessor.ts | Pending |
| Transcription | AssemblyAI and Gemini services | Pending |
| Copy All prompt | /api/copy-prompt/:jobId | Pending |
| Paste All translation | /api/paste-translation/:jobId | Pending |
| Gemini auto-translation | /api/translate-gemini/:jobId | Pending |
| Per-part script, original sound and speed | /api/update-part/:jobId/:partId | Pending |
| Edge TTS generation/cache | server/ttsEngine.ts, /api/tts-part | Pending |
| Per-part rendering | renderDubbedClip, /api/render-part | Pending |
| Merge rendered clips | mergeRenderedClips, /api/merge-all | Pending |
| Subtitle style/font sizing | server/subtitleGen.ts, StudioSettings | Pending |
| Logo and BGM assets | upload-asset routes and render pipeline | Pending |
| Project restore | localStorage plus server job lookup | Room replacement designed; pending |

## Confirmed UI components
- StudioPreview.tsx
- SettingsSidebar.tsx
- DialogueSplitsView.tsx
- TranslationSyncView.tsx

## First native increment
- Compose app shell.
- Room project entity, DAO and database.
- Dashboard can create and delete local project records.

## Audit scope still outstanding
Complete route inventory, all StudioSettings fields, full component interaction map and render filter inventory must be extracted before claiming feature parity.
