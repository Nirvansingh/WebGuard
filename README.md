# WebGuard / MaaAI — Chrome Extension & Interactive Preview

Quiet browser protection that checks suspicious links before they load, warns on manipulative cookie banners, and pauses risky downloads before they save.

## Project Structure

- `src/engine/` — Pure-TypeScript security engines (URL/homoglyph/SSRF risk scoring, zero-execution static HTML audit, cookie/consent advisor, download guard, screen-state advisor).
- `src/extension/` — Manifest V3 Chrome Extension (`background.ts`, `content.ts`, `popup.ts`, `warning.ts`, `download-guard.ts`).
- `src/components/` — Humanized product website & interactive preview + quiet bottom-center `MaaAI` floating pill.
- `api/advise.mjs` — Vercel Serverless Function (and local `/api/advise` route) proxying `GEMINI_API_KEY` safely server-side with rate limiting, payload validation, and deterministic fallback.

## Vercel Deployment (Environment Variable)

1. Import this repository in Vercel (uses `vercel.json`: `npm run build` → `dist`).
2. In **Project Settings → Environment Variables**, add:
   - `GEMINI_API_KEY` = your Google AI Studio key (kept 100% server-side, never prefixed with `VITE_`).
   - *(Optional)* `GEMINI_MODEL` = `gemini-3.8-flash` (default).
3. Deploy — `POST /api/advise` automatically powers live Gemini answers on the `MaaAI` floating pill while falling back cleanly to the deterministic engine if no key is set.

## Setup & Commands

```bash
npm install
npm test
npm run build
npm run preview
```

- **Local website preview:** `http://127.0.0.1:4173`
- **Load Chrome Extension locally:**
  1. Run `npm run build` (outputs `dist/extension/`).
  2. Open `chrome://extensions` and enable **Developer mode**.
  3. Click **Load unpacked** and select `dist/extension`.
