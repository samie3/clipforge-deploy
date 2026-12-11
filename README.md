---
title: ClipForge
emoji: 🎬
colorFrom: indigo
colorTo: purple
sdk: docker
app_port: 3000
pinned: false
---

# ClipForge on a free Hugging Face Space (with API-key rotation)

Runs the official ClipForge image (FFmpeg rendering included) plus a tiny key-rotating
proxy on 2 free vCPU / 16 GB RAM. Keep the Space **Private** — ClipForge has no login
of its own, and a private Space only opens for you when you're signed in to Hugging Face.

## 1. Create the Space
1. huggingface.co → New → Space → SDK **Docker** (Blank) → Hardware **CPU basic (free)** → Visibility **Private**.
2. Upload these 4 files: `README.md`, `Dockerfile`, `rotator.mjs`, `start.sh`.

## 2. Add your keys as Space Secrets (Settings → Variables and secrets)
For every provider you want rotated, add two secrets with the same NAME:

| Secret | Example |
|---|---|
| `ROTATE_OPENAI_UPSTREAM` | `https://api.openai.com/v1` |
| `ROTATE_OPENAI_KEYS` | `sk-aaa,sk-bbb,sk-ccc` |
| `ROTATE_ATLAS_UPSTREAM` | `https://api.atlascloud.ai/api/v1` |
| `ROTATE_ATLAS_KEYS` | `key1,key2` |
| `ROTATE_FAL_UPSTREAM` | `https://queue.fal.run` |
| `ROTATE_FAL_KEYS` | `id:secret1,id:secret2` |

Any provider works (OpenRouter, Groq, Gemini's OpenAI endpoint, DeepSeek, SiliconFlow, Replicate…).
Optional: `ROTATE_COOLDOWN_SEC` (default 60) — how long a rate-limited key rests.

## 3. Point ClipForge at the rotator (in the app's Settings page)
For each provider: **Base URL** = `http://127.0.0.1:8787/<name>` (lowercase NAME, e.g.
`http://127.0.0.1:8787/openai`), **API key** = anything (e.g. `rotate`). The rotator swaps in
a real key per request, skips keys that hit 401/402/403/429/5xx, and keeps async video jobs
on the same key they were submitted with, so polling never breaks.

Check status: open `https://<your-space>.hf.space/` → the app; key health is logged in the Space's **Logs** tab.

## Notes
- Settings (keys/base URLs you type in the app) live in your browser, so they survive restarts.
- Projects and rendered videos are stored on the Space's temporary disk: **download finished videos**; they vanish when the Space restarts or sleeps (after ~48 h idle).
- The free path (stock footage + Edge TTS + FFmpeg) needs no keys at all.
