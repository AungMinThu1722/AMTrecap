# AMTrecap Android

Native Android implementation. The original React/Node app remains unchanged at repository root.

## Implemented
- Kotlin + Jetpack Compose UI
- Android 10+ (API 29)
- Local Room project database
- Native dashboard with create/open/delete project
- Import video through Android's system document picker
- Copy imported source video into app-private local project storage
- Native Media3 playback in the project studio

## In progress
- Dialogue splitting and transcription pipeline
- Gemini / AssemblyAI integration with manually configured API keys
- Edge TTS voice generation
- Subtitle editing, audio synchronization and final rendering

Features are not marked complete until they build and are device-tested. Open this directory in Android Studio with JDK 17 and Android SDK 36.
