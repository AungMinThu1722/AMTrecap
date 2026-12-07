# AMTrecap Android

Native Android implementation. The original React/Node app remains unchanged at repository root.

## Implemented

- Kotlin + Jetpack Compose UI
- Android 10+ (API 29)
- Local Room project database with schema migrations
- Native dashboard with create/open/delete project
- Import video through Android's system document picker and copy to app-private storage
- Native Media3 video playback
- On-device dialogue splitting using Android MediaExtractor/MediaCodec PCM decoding and adaptive silence detection
- Persisted dialogue cue timeline with adjustable silence threshold and maximum cue length
- AssemblyAI transcription integration using a manually configured API key
- Gemini translation integration using a manually configured API key
- Editable source/translated dialogue text and cue timestamps
- Burmese SRT export
- Edge TTS-compatible gateway client: sequential per-part MP3 generation, local file persistence, per-part playback, resumable generation with text/voice/rate request hashes, and MP3-duration metadata
- Audio-duration-based Burmese SRT export with overlap warnings
- Burmese voice and speech-rate preferences persisted locally
- API keys encrypted with Android Keystore
- Media3 Transformer-based first-stage dubbed MP4 export: preserves the source video track, removes source audio, and places current Burmese MP3 cues at their timeline start positions
- Rendered MP4 is stored in the project workspace and can be exported through Android's document picker

## Edge TTS gateway configuration

A deployable authenticated gateway implementation is included in `edge-tts-gateway/`. It uses the maintained Python `edge-tts` package (pinned to 7.4.2), exposes `/health` and `/v1/synthesize`, and requires an API key. See `edge-tts-gateway/README.md` for Docker setup.

The Android client calls `POST {base-url}/v1/synthesize`. Configure the gateway base URL in Settings. The request JSON contains:

```json
{
  "text": "မြန်မာဘာသာပြန်စာသား",
  "voice": "my-MM-ThihaNeural",
  "rate": "+0%",
  "format": "audio-24khz-48kbitrate-mono-mp3"
}
```

The gateway must require the `X-API-Key` header and return MP3 bytes with an `audio/mpeg` content type. Save the same key in Android Settings; the app encrypts it with Android Keystore.

This is an HTTP adapter for an Edge TTS-compatible gateway, not a claim that the unofficial Microsoft Edge WebSocket protocol is implemented directly inside Android. The gateway must be deployed and reachable by the device. Microsoft may change that unofficial protocol, so synthesis must be tested against the actual gateway before production use.

## Still in progress

- Direct Edge TTS protocol support / gateway deployment and live synthesis validation
- Device validation of batch retry/resume and audio duration synchronization
- Subtitle burn-in during final rendering
- Original-audio mixing controls, BGM and logo overlays
- Multi-clip merge and final timeline composition

Current dubbed MP4 rendering is an initial voice-replacement pass only: the original video's audio is removed, and Burmese MP3 cues are placed at their stored cue start times. It does not yet burn subtitles, mix the original audio, add BGM, or apply a logo overlay. Media3 export must be validated on physical Android devices with varied codecs and video resolutions before production use.

Dialogue split detection is implemented natively and runs locally. It should be device-tested against varied codecs, background music, noisy audio and different languages before claiming parity with the original FFmpeg detector.
