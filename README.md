# ScreenCast Podcast Generator

A 100% client-side web application that transforms silent screencast walkthroughs and project READMEs into engaging, professional video podcasts featuring two AI hosts discussing your project.

---

## 📖 Table of Contents
1. [Overview & Problem Solved](#-overview--problem-solved)
2. [How it Works](#-how-it-works)
3. [Market Comparison & Differentiation](#-market-comparison--differentiation)
4. [Tech Stack](#-tech-stack)
5. [Architecture](#-architecture)
6. [Design Decisions & Rationale](#-design-decisions--rationale)
7. [Installation & Local Setup](#-installation--local-setup)
8. [Usage Walkthrough](#-usage-walkthrough)
9. [File Structure](#-file-structure)

---

## 💡 Overview & Problem Solved

### The Problem
When launching a software project, developers usually face a dilemma in demonstrating their product:
*   **Silent screen recordings** are easy to record but dry and fail to explain the underlying architecture, terms, or context.
*   **Manual voice narration** requires a quiet recording environment, multiple takes, scriptwriting, and editing skills.
*   **Professional video production** is expensive, time-consuming, and hard to update when UI features change.

### The Solution
The **ScreenCast Podcast Generator** solves this by automating the creation of high-fidelity, conversational video walkthroughs. You provide a silent screen recording of your app and the project's `README.md`. The tool automatically drafts a natural, witty conversation between two AI hosts — **Mark (the technical host)** and **Sarah (the UX-focused host)** — who narrate what's happening on screen while explaining the features and architectural details from the README.

---

## 🛠️ How it Works

The application operates as a 5-step wizard pipeline:

1.  **Asset Ingestion:** Upload your screencast (`.mp4` / `.webm`) and your project `README.md`.
    *   *Optional shortcut:* Upload a previously generated podcast audio `.wav` here and use **⏩ Skip to Merge & Save** to bypass Steps 2–4 and record your video instantly.
2.  **Multimodal UI Analysis:** Frames are extracted locally at calculated intervals using an HTML5 Canvas with exact timestamps, then sent to Gemini via OpenRouter. Gemini transcribes what is happening on screen second-by-second.
3.  **Conversational Scripting & QA Audit:**
    *   Generates a witty, engaging conversation detailing the walkthrough without robotic timestamp callouts.
    *   Runs an automated **AI QA Auditor** checking video accuracy, README alignment, banter quality, timestamp removal, and pacing across the full video duration.
    *   Allows manual editing of script lines and **one-click Auto-Refinement** that feeds QA feedback back into the LLM.
4.  **Speech Synthesis (TTS):** Assigns unique voices to Mark and Sarah, previews them, then synthesises the script line-by-line with silence padding to keep speech in sync with on-screen actions.
5.  **Synchronized Capture & Export:** Plays the video and generated audio track together. Click **Record** to capture the mixed output in real time and export a shareable WebM walkthrough video.

---

## ⚖️ Market Comparison & Differentiation

| Feature / Product | Loom | Descript | NotebookLM | **Screencast-to-Podcast** |
| :--- | :--- | :--- | :--- | :--- |
| **Input Source** | Screen Capture | Audio / Video | Text Documents | **Screen Recording + README.md** |
| **Primary Output** | Raw Video Share | Text-edited Video | Audio Discussion | **Conversational Video Walkthrough** |
| **AI Co-Host Banter**| No | No | Yes (Audio only) | **Yes (Synchronized Video + Audio)** |
| **UI Context Aware** | No | No | No | **Yes (Tracks screen clicks & inputs)** |
| **Privacy / Storage**| Cloud Hosted | Cloud Hosted | Cloud Hosted | **100% Client-Side (IndexedDB)** |

*   **VS. Loom:** Loom is a recording tool that requires *you* to talk. Our tool narrates silent videos automatically in a professional podcast format.
*   **VS. NotebookLM:** NotebookLM generates beautiful podcasts from text, but cannot ingest videos to talk about what is visually happening on the screen.
*   **VS. Descript:** Descript is designed for editing video via text transcripts. Our tool generates brand-new conversational narrations from scratch.

---

## 💻 Tech Stack

All logic runs in the browser — zero backend, zero build step, zero dependencies to install:

*   **HTML5 & Vanilla CSS3:** Structural layouts with CSS custom properties, flexible grids, and transition animations. Handwritten accents use the Google Font `Caveat`.
*   **ES Modules (JavaScript):** Clean modular architecture without any bundler (Webpack/Vite/etc.).
*   **OpenRouter API:** Communicates with `google/gemini-2.5-flash` for multimodal frame analysis, script drafting, and QA auditing. Calls `google/gemini-3.1-flash-tts-preview` for speech synthesis. API key validation uses the free `GET /api/v1/auth/key` endpoint — no credits consumed on startup.
*   **IndexedDB (KeyStore):** Secure browser database to persist the user's OpenRouter API key across reloads, fulfilling a Bring-Your-Own-Key (BYOK) privacy design.
*   **Web Audio API:** Routes the audio element through a `MediaElementSource → MediaStreamDestination` graph so the podcast track can be mixed into the recording stream in real time.
*   **MediaRecorder API & Canvas `captureStream`:** Captures the video player canvas at 30 fps, combines it with the Web Audio mix stream, and records the result directly in the browser — no native codecs or plugins required.

---

## 🏗️ Architecture

The codebase follows an **MVC ES Module** pattern. All source lives under `js/`:

```
js/
├── app.js                     ← Entry point (async factory, error boundary)
├── controllers/
│   └── appController.js       ← Orchestrates all pipeline steps
├── models/
│   ├── apiService.js          ← OpenRouter API calls (video analysis, chat, TTS, key validation)
│   ├── audioService.js        ← PCM/WAV utilities, TTS dispatch, timestamp helpers
│   ├── keyStorage.js          ← IndexedDB API key persistence
│   ├── stateStore.js          ← Central observable state (Observer pattern)
│   └── videoService.js        ← Frame extraction, canvas recording, audio context routing
├── utils/
│   └── domUtils.js            ← Shared DOM helpers (escapeHtml)
└── views/
    ├── playerView.js          ← Audio preview, recording output, API badge
    ├── scriptView.js          ← Dialogue editor, QA report renderer
    ├── sidebarView.js         ← Live pipeline status, QA score panel
    ├── transcriptView.js      ← Editable UI action transcript table
    └── wizardView.js          ← Step navigation, loading overlays, progress bars
```

State changes flow **unidirectionally**: Controller → StateStore → Views (via subscriptions). No view directly mutates state.

---

## 📐 Design Decisions & Rationale

*   **Native MediaRecorder vs. FFmpeg.wasm:**
    *   *Initial path:* We prototyped client-side WebAssembly FFmpeg multiplexing.
    *   *The pivot:* Loading a 30 MB WASM binary is slow, triggers browser `SecurityError` blocks due to Web Worker cross-origin policies, and required a COI service worker that forced a page reload on every visit.
    *   *Our solution:* Native `captureStream(30)` on the canvas + Web Audio `MediaStreamDestination`. The browser records the mixed file in real time with near-zero overhead and no external dependencies.

*   **Timestamp-Free Dialogue Constraint:**
    *   *Why:* Traditional transcripts say things like *"at 0:24 we click submit"*. Spoken aloud this sounds robotic and dry.
    *   *Our solution:* LLM prompts strictly forbid raw timestamp text. Hosts narrate using flow phrases (e.g. *"Now they're pulling up the settings panel…"*). The QA auditor enforces this with a dedicated `noTimestamps` checklist item.

*   **QA → Refine Loop:**
    *   *Why:* Ensures the generated script doesn't hallucinate actions, misrepresent the README, or lose pacing across the full video duration.
    *   *Our solution:* An automated AI critic runs immediately after script drafting. It scores on five criteria (video accuracy, README alignment, banter quality, no timestamps, good pacing) and provides actionable feedback. One click sends that feedback as a dedicated refinement prompt — not a plain regeneration.

*   **File Upload Resets Downstream State:**
    *   Uploading a new video resets `extractedFrames`, `transcriptData`, and `podcastScript`. Uploading a new README resets `podcastScript`. This prevents stale pipeline results from silently carrying over between sessions.

---

## 🚀 Installation & Local Setup

The app is pure static HTML/CSS/JS — no build step, no package manager.

### Serve Locally

Because the app uses HTML5 Video, Canvas APIs, and IndexedDB, it must run from a local HTTP server (not via `file://`). Choose any option:

#### Option A: Node.js (npx)
```bash
npx serve .
```
Then open **[http://localhost:3000](http://localhost:3000)** in your browser.

#### Option B: VS Code Live Server
Install the **Live Server** extension, right-click `index.html` → **Open with Live Server**.

#### Option C: Any static file server
Any HTTP server serving the project root works (nginx, Caddy, Deno, etc.).

### API Key
You need a free [OpenRouter](https://openrouter.ai) API key. On first load the app shows a key configuration dialog. The key is stored in IndexedDB — it never leaves your browser.

---

## 📖 Usage Walkthrough

1.  **Configure API Key:** Click the status badge in the header, enter your OpenRouter key, and click **Validate & Save**.
2.  **Upload Files:** Drag and drop your silent MP4/WebM screen recording and your project `README.md`. Click **Analyze Video**.
3.  **Verify UI Actions:** Review the extracted action table. Edit any timestamps, actions, or response values if needed. Click **Draft Podcast Script**.
4.  **Audit the Dialogue:** Review the Mark & Sarah conversation. Check the **QA Validation Report** at the bottom. If scores are low, click **Refine Script with QA Feedback**. When satisfied, click **Go to Voice Configuration**.
5.  **Render Audio:** Select prebuilt voice models for Mark and Sarah. Test voices with sample text. Click **Synthesize Podcast Audio** to batch-render all speech tracks.
6.  **Capture Walkthrough Video:** Play the preview to check sync. Click **Record Walkthrough** to start recording. When the video ends the recording stops automatically — download your final walkthrough video.

---

## 📂 File Structure

```
podcast_narrator/
├── index.html            ← Single-page wizard UI (all steps, modals, player elements)
├── style.css             ← CSS entry point (@imports from css/)
├── css/
│   ├── variables.css     ← Design tokens (colors, fonts, transitions)
│   ├── base.css          ← Reset, typography, global elements
│   ├── layout.css        ← 3-column dashboard, sidebar, responsive grid
│   ├── components.css    ← Buttons, badges, cards, modals
│   └── wizard.css        ← Step cards, dropzones, transcript table, script editor, voice grid
├── js/                   ← ES Module source (see Architecture above)
├── ABOUT.md              ← Extended project narrative
├── PRD.md                ← Product Requirements Document
└── TEST_PLAN.md          ← Manual QA test scenarios
```
