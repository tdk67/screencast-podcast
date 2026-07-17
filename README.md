# ScreenCast Podcast Generator

A 100% client-side web application designed to transform silent screencast walkthroughs and project READMEs into engaging, professional video podcasts featuring two AI hosts discussing your project.

The visual style utilizes warm cream backgrounds, deep navy elements, pill buttons, responsive cards, and handwritten accent cues.

---

## 📖 Table of Contents
1. [Overview & Problem Solved](#-overview--problem-solved)
2. [How it Works](#-how-it-works)
3. [Market Comparison & Differentiation](#-market-comparison--differentiation)
4. [Tech Stack & Libraries](#-tech-stack--libraries)
5. [Design Decisions & Rationale](#-design-decisions--rationale)
6. [Installation & Local Setup](#-installation--local-setup)
7. [Usage Walkthrough](#-usage-walkthrough)
8. [File Structure](#-file-structure)

---

## 💡 Overview & Problem Solved

### The Problem
When launching a software project, developers usually face a dilemma in demonstrating their product:
*   **Silent screen recordings** are easy to record but dry and fail to explain the underlying architecture, terms, or context.
*   **Manual voice narration** requires a quiet recording environment, multiple takes, scriptwriting, and editing skills.
*   **Professional video production** is expensive, time-consuming, and hard to update when UI features change.

### The Solution
The **ScreenCast Podcast Generator** solves this by automating the creation of high-fidelity, conversational video walkthroughs. You provide a silent screen recording of your app and the project's `README.md`. The tool automatically drafts a natural, witty conversation between two hosts—**Mark (the technical host)** and **Sarah (the UX-focused host)**—who narrate what's happening on the screen while explaining the features and architectural details from the README.

---

## 🛠️ How it Works

The application operates as a 5-step wizard pipeline:
1.  **Asset Ingestion:** Upload your screencast (`.mp4`/`.webm`) and your project `README.md`.
    *   *Optional Shortcut:* You can also upload a previously generated podcast audio `.wav` file here. This unlocks a **⏩ Skip to Merge & Save** button, letting you bypass steps 2, 3, and 4 to record your video instantly.
2.  **Multimodal UI Analysis:** The app extracts frames locally at calculated intervals using an HTML5 Canvas, attaches exact timestamps, and sends them to Gemini via OpenRouter. Gemini transcribes what is happening on screen second-by-second.
3.  **Conversational Scripting & QA Audit:**
    *   Generates a witty, engaging conversation detailing the walkthrough without dry timestamp callouts.
    *   Runs an automated **AI QA Auditor** checking for video accuracy, README alignment, banter quality, and time reference removal.
    *   Allows manual editing of script lines and **Auto-Refinement** using the QA feedback.
4.  **Speech Synthesis (TTS):** Assigns unique voices to Mark and Sarah, tests them, and synthesizes the script line-by-line using high-fidelity text-to-speech models.
5.  **Synchronized Capture & Export:** Plays the video and generated audio track in perfect synchronization, recording the mixed output in real time to produce a shareable walkthrough video.

---

## ⚖️ Market Comparison & Differentiation

Here is how our solution compares to similar products in the video and audio content space:

| Feature / Product | Loom | Descript | NotebookLM | **Screencast-to-Podcast** |
| :--- | :--- | :--- | :--- | :--- |
| **Input Source** | Screen Capture | Audio / Video | Text Documents | **Screen Recording + README.md** |
| **Primary Output** | Raw Video Share | Text-edited Video | Audio Discussion | **Conversational Video Walkthrough** |
| **AI Co-Host Banter**| No | No | Yes (Audio only) | **Yes (Synchronized Video + Audio)** |
| **UI Context Aware** | No | No | No | **Yes (Tracks screen clicks & inputs)** |
| **Privacy / Storage**| Cloud Hosted | Cloud Hosted | Cloud Hosted | **100% Client-Side (Offline DB)** |

*   **VS. Loom:** Loom is a recording tool that requires *you* to talk. Our tool narrates silent videos for you automatically in a professional podcast format.
*   **VS. NotebookLM:** NotebookLM generates beautiful podcasts from text, but cannot ingest videos to talk about what is visually happening on the screen.
*   **VS. Descript:** Descript is designed for editing video via text transcripts. Our tool focuses on generating brand-new conversational narrations from scratch.

---

## 💻 Tech Stack & Libraries

To keep the application fast, secure, and easy to deploy, the tech stack is kept strictly frontend-only:

*   **HTML5 & Vanilla CSS3:** Structural layouts built with modern variables, flexible grids, and transition animations. Custom handwriting details use the Google Font `Caveat`.
*   **ES Modules (Javascript):** Clean modular script organisation without bundling overhead (Webpack/Vite).
*   **OpenRouter API Client:** Communicates with `google/gemini-2.5-flash` for multimodal frame analysis, script drafting, and QA auditing. It also calls the `google/gemini-3.1-flash-tts-preview` model for speech synthesis.
*   **IndexedDB (KeyStore):** Secure browser database to persist the user's OpenRouter API key across reloads, complying with Bring-Your-Own-Key (BYOK) privacy design.
*   **Web Audio API:** Orchestrates audio buffering, destination node routing, and mixes the synthetic voice speech track dynamically in real-time.
*   **MediaRecorder API:** Natively captures the synchronized video player canvas and Web Audio mix stream directly in-browser to export the final WebM/MP4 video file.
*   **coi-serviceworker.js:** Service worker managing security headers (`Cross-Origin-Opener-Policy` and `Cross-Origin-Embedder-Policy`) to enable advanced multi-threaded capabilities locally.

---

## 📐 Design Decisions & Rationale

*   **Native MediaRecorder vs. FFmpeg.wasm:**
    *   *Initial Path:* We experimented with client-side WebAssembly FFmpeg multiplexing.
    *   *The Pivot:* Loading a 30MB WASM binary is slow, heavy, and frequently triggers browser `SecurityError` blocks due to Web Worker cross-origin policies.
    *   *Our Solution:* We pivoted to a native WebRTC/MediaRecorder capture system. By capturing the video track stream directly from the player and combining it with the Web Audio destination stream, the browser records the combined file in real time with near-zero resource overhead and absolute stability.
*   **Timestamp-Free Dialogue Constraint:**
    *   *Why:* Traditional transcript summaries say things like *"at 0:24 we click submit"*. If read aloud by AI voice hosts, this sounds robotic and dry.
    *   *Our Solution:* The LLM prompts strictly forbid raw timestamps in the speech text. The hosts are guided to narrate actions logically using flow phrases (e.g. *"Now they're pulling up the settings panel..."*).
*   **Interactive QA Audit Loop:**
    *   *Why:* To ensure the generated podcast script doesn't hallucinate actions, misinterpret the README, or read dry text.
    *   *Our Solution:* An automated AI critic runs right after script drafting. It scores the output across four criteria and provides actionable feedback. The user can auto-refine the script with one click.

---

## 🚀 Installation & Local Setup

### 1. Serve Locally
Because the app utilizes HTML5 Video, Canvas, and Service Workers, it must be run from a secure origin (like `localhost`). You can launch it using any lightweight HTTP server:

#### Option A: Python (Recommended)
From your terminal, navigate to the `podcast_narrator` directory and run:
```bash
python -m http.server 8000
```
Then open **[http://localhost:8000/](http://localhost:8000/)** in your browser.

#### Option B: Node.js static server
If you have npm installed, run:
```bash
npx serve -l 8000
```
Then open **[http://localhost:8000/](http://localhost:8000/)** in your browser.

---

## 📖 Usage Walkthrough

1.  **Configure API Key:** Click the **API Key** button in the header, enter your OpenRouter key, and validate it.
2.  **Upload Files:** Drag and drop your silent MP4/WebM screen recording and your project `README.md`. Click **Analyze Video Screen**.
3.  **Verify UI Actions:** Review the extracted action table. You can edit timestamps, visual actions, or response values. Click **Draft Podcast Script**.
4.  **Audit the Dialogue:** Review the dialogue between Mark and Sarah. Look at the **QA Validation Report** at the bottom of the page. If the scores are low, click **Auto-Refine Script using QA Feedback**. When satisfied, click **Go to Voice Configuration**.
5.  **Render Audio:** Select prebuilt voice models for Mark and Sarah. Test their voices with sample text. Click **Synthesize Podcast Audio** to batch render the speech tracks.
6.  **Capture Walkthrough Video:** Play the preview to check the sync. Click **Record Walkthrough** to start recording. Once the video ends, download your final recorded walkthrough video!

---

## 📂 File Structure

*   `index.html` — Wizard UI pages, upload forms, and preview players.
*   `style.css` — Core theme layouts, cream/navy variables, and Caveat handwritten animations.
*   `app.js` — Core javascript logic (IndexedDB storage, frame extraction, OpenRouter prompts, Web Audio node routing, and MediaRecorder capture).
*   `ffmpeg-core.js` / `ffmpeg-core.wasm` — Local fallback assets to support same-origin executions.
*   `coi-serviceworker.js` — Cross-origin isolation headers builder.
*   `PRD.md` — Product Requirement Document containing technical features, details, and competitor matrices.
