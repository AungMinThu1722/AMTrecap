# AMTrecap Android Architecture

## Approved decisions
- Native Android app, no WebView wrapper.
- Kotlin and Jetpack Compose.
- Minimum Android 10 / API 29.
- Local database and app-private project/media storage.
- Gemini, AssemblyAI and Microsoft Edge TTS are explicit online adapters. API keys are manually configured by the user.
- Original web app remains unchanged at repository root.

## Layers
1. Presentation: Compose screens and UI state.
2. Application: workflow orchestration, use cases and task cancellation.
3. Domain: project, dialogue, script, voice, subtitle and render models.
4. Data: Room, app-private files and encrypted credential storage.
5. Engines: media playback, audio analysis, TTS and rendering.

## Porting constraints
The web app uses Node.js, FFmpeg/ffprobe, msedge-tts, Gemini and AssemblyAI. Node modules cannot be assumed to run natively on Android. Edge TTS is online and its runtime/protocol compatibility must be proven in an isolated prototype. The renderer must pass feature-parity tests; Media3 is the playback baseline, while advanced filters may require a compatible Android FFmpeg build or native filter implementations. No parity is claimed until tested on-device.
