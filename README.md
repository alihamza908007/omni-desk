# Omni-Desk

Real-time voice and vision co-pilot running a single local omni-modal model
(`lfm3-omni:2b`) through Ollama. Screen frames and microphone audio are sent
together in one request; the model streams back text and spoken responses.

## Run

```bash
cp .env.local.example .env.local   # optional
npm install
npm run dev
```

Open http://localhost:3000. Make sure Ollama is running locally with the model:

```bash
ollama serve
ollama pull lfm3-omni:2b
```

## Architecture

- `src/app/page.tsx` — main dashboard, screen preview, co-pilot drawer, mic bar.
- `src/components/ScreenCapturer.tsx` — `getDisplayMedia` + `getUserMedia`, frame sampling, mic level, PCM capture.
- `src/app/api/omni/route.ts` — unified multimodal payload handler streaming from Ollama.
- `src/app/api/omni/speech/route.ts` — text-to-speech proxy (best-effort).
- `src/components/AudioResponseStream.tsx` — live speech playback (audio payload or Web Speech fallback).
- `src/lib/ollama.ts` — Ollama client helpers, health check, streaming, TTS.

## Notes

- Screen frames are sampled at ~4 fps max and downscaled to 640 px for low memory overhead.
- If Ollama does not expose `/api/speech`, the UI falls back to the browser's Web Speech API.
- Connection status is polled from `/api/omni` on load.
