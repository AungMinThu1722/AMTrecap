# AMTrecap Edge TTS Gateway

A small authenticated HTTP adapter for the AMTrecap Android app. It uses the maintained `edge-tts` Python package (pinned to 7.4.2) and returns raw MP3 bytes from `POST /v1/synthesize`.

## Run with Docker

```bash
docker build -t amtrecap-edge-tts .
docker run --rm -p 8080:8080 -e AMT_RECAP_GATEWAY_API_KEY='replace-with-a-long-random-secret' amtrecap-edge-tts
```

Set the same API key in Android Settings. The Android client sends it in the `X-API-Key` header. Use HTTPS when exposing the service outside a trusted local network; do not publish a plain-HTTP public endpoint.

## Endpoints

- `GET /health` — basic health status.
- `POST /v1/synthesize` — JSON request with `text`, `voice`, `rate`, and `format`; returns `audio/mpeg`.

The service limits text to 5,000 characters, enables Myanmar (`my-MM-`) voices only, and limits concurrent provider calls with `MAX_CONCURRENT_SYNTHESIS` (default 2). Edge TTS is an unofficial client of Microsoft's online speech service; availability and protocol compatibility can change.

## Local Python run

```bash
python -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
export AMT_RECAP_GATEWAY_API_KEY='replace-with-a-long-random-secret'
uvicorn main:app --host 0.0.0.0 --port 8080
```
