# AMTrecap Android

Native Android implementation. The original React/Node app remains unchanged at repository root.

## Implemented
- Kotlin + Jetpack Compose UI
- Android 10+ (API 29)
- Local Room project database and migration
- Native dashboard with create/open/delete project
- Import video through Android's system document picker and copy to app-private storage
- Native Media3 playback
- On-device dialogue splitting using Android MediaExtractor/MediaCodec PCM decoding and adaptive silence detection
- Persisted dialogue cue timeline with adjustable silence threshold and maximum cue length

## In progress
- Transcription and translation integrations (Gemini / AssemblyAI)
- Edge TTS voice generation
- Subtitle editing, audio synchronization and final rendering

Dialogue split detection is implemented natively and runs locally. It should be device-tested against varied codecs, background music, noisy audio and different languages before claiming parity with the original FFmpeg detector.
