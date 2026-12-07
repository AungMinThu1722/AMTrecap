import asyncio
import hmac
import os

import edge_tts
from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel, Field

app = FastAPI(title="AMTrecap Edge TTS Gateway", version="1.0.0")
API_KEY = os.environ.get("AMT_RECAP_GATEWAY_API_KEY", "").strip()
semaphore = asyncio.Semaphore(max(1, int(os.environ.get("MAX_CONCURRENT_SYNTHESIS", "2"))))


class SynthesisRequest(BaseModel):
    text: str = Field(min_length=1, max_length=5000)
    voice: str = Field(default="my-MM-ThihaNeural", min_length=3, max_length=100)
    rate: str = Field(default="+0%", pattern=r"^[+-]\d{1,3}%$")
    format: str = "audio-24khz-48kbitrate-mono-mp3"


@app.get("/health")
async def health():
    return {"status": "ok"}


@app.post("/v1/synthesize")
async def synthesize(request: SynthesisRequest, x_api_key: str | None = Header(default=None, alias="X-API-Key")):
    if not API_KEY:
        raise HTTPException(status_code=503, detail="Gateway API key is not configured on the server.")
    if not x_api_key or not hmac.compare_digest(x_api_key, API_KEY):
        raise HTTPException(status_code=401, detail="Invalid gateway API key.")
    if not request.text.strip():
        raise HTTPException(status_code=422, detail="Text must not be blank.")
    if not request.voice.startswith("my-MM-"):
        raise HTTPException(status_code=400, detail="Only Myanmar voices are enabled.")
    if request.format != "audio-24khz-48kbitrate-mono-mp3":
        raise HTTPException(status_code=400, detail="Unsupported audio format.")
    try:
        async with semaphore:
            communicator = edge_tts.Communicate(request.text.strip(), request.voice, rate=request.rate)
            chunks: list[bytes] = []
            async for chunk in communicator.stream():
                if chunk.get("type") == "audio" and chunk.get("data"):
                    chunks.append(chunk["data"])
            audio = b"".join(chunks)
        if len(audio) < 128:
            raise RuntimeError("The TTS provider returned an empty or incomplete audio stream.")
        return Response(content=audio, media_type="audio/mpeg",
                        headers={"Content-Disposition": 'attachment; filename="speech.mp3"'})
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"TTS provider error: {str(exc)[:300]}") from exc
