# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

ScreenCast Podcast Generator — a 100% client-side, single-page web app (no build step, no framework) that turns a silent screencast video + a project README.md into a two-host conversational podcast video. It extracts video frames, sends them to an LLM for a UI action transcript, drafts a dialogue script between two AI hosts (Mark/Sarah), runs an automated QA audit on the script, synthesizes TTS audio per line, and finally plays video + audio in sync while recording the mixed output in-browser for download.

There is no `package.json`, no bundler, and no test suite — this is plain HTML/CSS/ES-module JS served as static files.

## Running Locally

The app must be served from `http://localhost` (not `file://`) because it uses `<video>`/Canvas frame extraction and a service worker for cross-origin isolation headers.

```bash
python -m http.server 8000
# or
npx serve -l 8000
```

Then open `http://localhost:8000/`. There is no build, lint, or test command — verify changes by reloading the page in a browser and walking through the 5-step wizard.

## Architecture

Everything lives in three files: `index.html` (all 5 wizard step panels + modal, always in the DOM, toggled via `.active` class), `style.css` (cream/navy theme, pill buttons, `Caveat` handwritten accents), and `app.js` (all logic, loaded as `<script type="module" src="app.js?v=N">` — **bump the `?v=N` query string in index.html when changing app.js**, since it's the only cache-busting mechanism).

`app.js` has no imports/exports; it's one flat file organized by wizard stage, and it attaches its public functions to `window.*` (e.g. `window.analyzeVideo`, `window.generatePodcastScript`) because `index.html` calls them directly via inline `onclick=` handlers. When adding a new user action, follow this same pattern rather than introducing addEventListener wiring, to stay consistent with the rest of the file.

### Wizard state machine

`currentStep` (1–5) plus module-level globals (`uploadedVideoFile`, `uploadedReadmeContent`, `transcriptData`, `podcastScript`, `generatedAudioBlob`, etc.) hold all pipeline state — there is no state management library. `navigateToStep(n)` toggles `.wizard-card.active` / step-tab enabled state. Steps are strictly gated: each tab stays `disabled` until the prior step's async operation completes successfully.

1. **Step 1 — Upload**: video (.mp4/.webm) + README (.md/.txt), optionally a pre-existing podcast `.wav` (unlocks "Skip to Merge & Save", bypassing steps 2–4 via `skipToMergeStep()`).
2. **Step 2 — Video Transcript**: `extractVideoFrames()` seeks through the `<video>` on an offscreen `<canvas>` at `duration/12` intervals (min step 2s), downscales to 640px wide, and JPEGs each frame to a data URL. `callOpenRouterVideoAnalysis()` sends all frames + README as a single multimodal chat message to `google/gemini-2.5-flash` and expects back a raw JSON array (`transcriptData`) of `{timestamp, action, inputs, response}`. The table is editable inline (`updateTranscriptRow`).
3. **Step 3 — Script + QA**: `generatePodcastScript()` prompts the same model for a `{dialogue: [{speaker, text, timestamp}]}` JSON script from the transcript + README, then `calculateScriptTimestamps()` reconciles each line's target timestamp against both estimated speech duration (`estimateSpeechDuration`, ~2.5 words/sec) and the transcript's visual timing, so audio never overlaps or drifts too far from the matching on-screen action. `auditPodcastScriptQuality()` immediately runs a second LLM call that scores accuracy/README-alignment/banter and returns a checklist + feedback; `refineScriptWithFeedback()` re-prompts using that feedback to auto-rewrite the script. Dialogue text must never contain literal timestamps (e.g. "at 0:24") — this is an explicit prompt constraint enforced by the QA checklist, not code.
4. **Step 4 — Voice & Audio**: per-line calls to `requestTTS()` hit OpenRouter's `/audio/speech` endpoint (`google/gemini-3.1-flash-tts-preview`, `response_format: 'pcm'`, 24kHz mono) once per dialogue line, sequentially, with a fixed 1.2s delay between calls (rate-limit avoidance — not configurable). Silence buffers are spliced in between lines so each line lands at its calculated `timestamp`; the concatenated PCM is wrapped into a WAV via `pcmToWav()`/`writeString()` (manual RIFF header, no library).
5. **Step 5 — Merge & Capture**: plays the uploaded video (`<video>`) and generated WAV (`<audio>`) together, hand-syncing `currentTime`/play/pause/seek events both directions via an `isSyncing` reentrancy guard (`goToMergeStep()`). Recording captures `video.captureStream()` video tracks + a `MediaStreamDestination` fed by a `MediaElementSource` of the `<audio>` tag, muxed into one `MediaStream` and recorded with `MediaRecorder` (`video/webm;codecs=vp9,opus`, falling back down to plain `video/webm`/`video/mp4`) — see the README's "Design Decisions" section for why this replaced an earlier FFmpeg.wasm approach (`ffmpeg-core.js`/`.wasm` remain as unused fallback assets).

### External services & storage

- **OpenRouter** is the only backend dependency; all calls are direct `fetch()` from the browser (BYOK model, no proxy). `requestOpenRouterChat()` wraps the chat completions endpoint (JSON mode by default); `extractJsonFromLlmResponse()` strips markdown code fences some models add despite `response_format: json_object`.
- **IndexedDB** (`KeyStore` class, db `podcast-narrator-store`) persists the OpenRouter API key client-side only — `validateOpenRouterKey`/`validateKeySilently` check it against the API on load and drive the header `#api-status-badge`.
- **`coi-serviceworker.js`** injects `Cross-Origin-Opener-Policy`/`Cross-Origin-Embedder-Policy` headers (needed for future WASM/threading use); `index.html` unregisters any active service worker on load, so it is currently a no-op — check before assuming COOP/COEP headers are actually active.

### Conventions to preserve when editing

- Timestamps are stored/displayed as `"MM:SS"` strings; convert with `parseTimestamp`/`formatTimestamp` rather than hand-rolling parsing.
- LLM prompts are large inline template literals — when changing a prompt's output schema, update both the prompt's example JSON block and the code that consumes the parsed result (they're not validated against each other).
- No secrets ever get written to disk in this repo other than the user's own IndexedDB — don't add server-side proxies or hardcode API keys.
