import { stateStore } from '../models/stateStore.js';
import { getStoredApiKey, setStoredApiKey } from '../models/keyStorage.js';
import {
    validateOpenRouterKey,
    callOpenRouterVideoAnalysis,
    requestOpenRouterChat,
    extractJsonFromLlmResponse,
    withJsonRetry
} from '../models/apiService.js';
import { extractVideoFrames, startWalkthroughRecording, stopWalkthroughRecording } from '../models/videoService.js';
import {
    formatTimestamp,
    calculateScriptTimestamps,
    requestTTS,
    pcmToWav,
    parseTimestamp,
    concatenatePcmChunks,
    PCM_BYTES_PER_SECOND
} from '../models/audioService.js';
import { escapeHtml } from '../utils/domUtils.js';

import { initSidebarView } from '../views/sidebarView.js';
import { initWizardView, showStepLoading, hideStepLoading, updateStepProgress } from '../views/wizardView.js';
import { renderTranscriptTable } from '../views/transcriptView.js';
import { renderScriptLines, renderQaReport } from '../views/scriptView.js';
import { renderAudioPreview, renderRecordedVideoOutput, updateApiBadge, showKeyModal, hideKeyModal } from '../views/playerView.js';

export class AppController {
    constructor() {
        /** @type {string|null} Tracked so it can be revoked before reassignment. */
        this._audioPreviewUrl = null;
    }

    /**
     * Async factory — replaces direct `new AppController()` so that async
     * initialisation errors are surfaced rather than silently swallowed.
     * @returns {Promise<AppController>}
     */
    static async create() {
        const instance = new AppController();
        await instance.init();
        return instance;
    }

    async init() {
        initSidebarView();
        initWizardView();

        const storedKey = await getStoredApiKey();
        if (storedKey) {
            stateStore.setState({ openRouterKey: storedKey });
            const isValid = await validateOpenRouterKey(storedKey);
            if (isValid) {
                updateApiBadge(storedKey);
            } else {
                this._showKeyModalWithError('Stored API key is invalid or expired. Please update it.');
            }
        } else {
            showKeyModal();
        }

        this._bindWindowDelegates();
        this._initDropzones();
    }

    // ─── Event wiring ──────────────────────────────────────────────────────────
    // All HTML elements use inline event attributes (onclick / onchange) that
    // delegate to window.* functions. No addEventListener duplicates.

    _bindWindowDelegates() {
        window.handleFileSelect          = (input, type) => this.handleFileSelect(input, type);
        window.navigateToStep            = (step)        => this.navigateToStep(step);
        window.prevStep                  = ()            => this.prevStep();
        window.analyzeVideo              = (force)       => this.analyzeVideo(force);
        window.generatePodcastScript     = (force)       => this.generatePodcastScript(force);
        window.refineScriptWithFeedback  = ()            => this.refineScriptWithFeedback();
        window.generatePodcastAudio      = ()            => this.generatePodcastAudio();
        window.testVoice                 = (hostId)      => this.testVoice(hostId);
        window.goToVoiceSetup            = ()            => this.navigateToStep(4);
        window.goToMergeStep             = ()            => this.goToMergeStep();
        window.startWalkthroughRecording = ()            => this.startWalkthrough();
        window.stopWalkthroughRecording  = ()            => this.stopWalkthrough();
        window.restartWorkflow           = ()            => this.restartWorkflow();
        window.openKeyModal              = ()            => showKeyModal();
        window.closeKeyModal             = ()            => hideKeyModal();
        window.saveAndVerifyKey          = ()            => this.saveAndVerifyKey();
    }

    _initDropzones() {
        this._initDropzone('video-dropzone',  'video-input');
        this._initDropzone('readme-dropzone', 'readme-input');
        this._initDropzone('audio-dropzone',  'audio-input');
    }

    _initDropzone(dropzoneId, inputId) {
        const dropzone = document.getElementById(dropzoneId);
        const input    = document.getElementById(inputId);
        if (!dropzone || !input) return;

        dropzone.addEventListener('dragover', (e) => {
            e.preventDefault();
            dropzone.classList.add('dragover');
        });
        dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
        dropzone.addEventListener('drop', (e) => {
            e.preventDefault();
            dropzone.classList.remove('dragover');
            if (e.dataTransfer.files.length > 0) {
                input.files = e.dataTransfer.files;
                input.dispatchEvent(new Event('change'));
            }
        });
    }

    // ─── Error display ─────────────────────────────────────────────────────────

    /**
     * Renders a persistent, accessible error block inside a step card.
     * Never uses alert() — the message stays visible for the user to read.
     * @param {number} stepNumber
     * @param {Error|string} err
     */
    showStepError(stepNumber, err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(`[Step ${stepNumber} Error]`, err);

        const card = document.getElementById(`step-card-${stepNumber}`);
        if (!card) return;

        card.querySelector('.step-error-block')?.remove();

        const block = document.createElement('div');
        block.className = 'step-error-block';
        block.style.cssText = [
            'background:#fff0f0', 'border:2px solid #D32F2F', 'border-radius:10px',
            'padding:1rem 1.25rem', 'margin:1rem 0', 'color:#B71C1C',
            'font-size:0.88rem', 'white-space:pre-wrap', 'word-break:break-word',
            'font-family:monospace'
        ].join(';');
        block.innerHTML = `<strong style="font-size:0.95rem;font-family:sans-serif;">⛔ Error in Step ${stepNumber}</strong><br><br>${escapeHtml(message)}`;

        const firstChild = card.firstElementChild;
        if (firstChild) card.insertBefore(block, firstChild);
        else card.appendChild(block);
    }

    _clearStepError(stepNumber) {
        document.querySelector(`#step-card-${stepNumber} .step-error-block`)?.remove();
    }

    _showKeyModalWithError(message) {
        showKeyModal();
        const errorEl = document.getElementById('key-error-msg');
        if (!errorEl) return;
        errorEl.textContent = message;
        errorEl.style.display = 'block';
    }

    // ─── API Key ───────────────────────────────────────────────────────────────

    async saveAndVerifyKey() {
        const input = document.getElementById('api-key-input');
        const key   = input ? input.value.trim() : '';

        if (!key) {
            const errorEl = document.getElementById('key-error-msg');
            if (errorEl) {
                errorEl.textContent = 'Please enter a valid OpenRouter API key.';
                errorEl.style.display = 'block';
            }
            return;
        }

        const isValid = await validateOpenRouterKey(key);
        if (isValid) {
            await setStoredApiKey(key);
            stateStore.setState({ openRouterKey: key });
            updateApiBadge(key);
            hideKeyModal();
        } else {
            const errorEl = document.getElementById('key-error-msg');
            if (errorEl) {
                errorEl.textContent = 'Invalid OpenRouter key or network error. Please verify your key at openrouter.ai.';
                errorEl.style.display = 'block';
            }
        }
    }

    // ─── Navigation ────────────────────────────────────────────────────────────

    navigateToStep(stepNumber) {
        stateStore.setState({ currentStep: stepNumber });
    }

    prevStep() {
        const { currentStep } = stateStore.getState();
        if (currentStep > 1) this.navigateToStep(currentStep - 1);
    }

    // ─── Step 1: File upload ───────────────────────────────────────────────────

    handleFileSelect(input, type) {
        const file = input.files[0];
        if (!file) return;

        if (type === 'video') {
            const prev = stateStore.getState().uploadedVideoUrl;
            if (prev) URL.revokeObjectURL(prev);

            // New video invalidates all downstream pipeline state.
            stateStore.setState({
                uploadedVideoFile: file,
                uploadedVideoUrl:  URL.createObjectURL(file),
                extractedFrames:   [],
                transcriptData:    [],
                podcastScript:     []
            });
            this._showFileBadge('video-file-list', file.name, file.size, () => {
                const url = stateStore.getState().uploadedVideoUrl;
                if (url) URL.revokeObjectURL(url);
                stateStore.setState({ uploadedVideoFile: null, uploadedVideoUrl: null });
                document.getElementById('video-file-list').innerHTML = '';
            });

        } else if (type === 'readme') {
            const reader = new FileReader();
            reader.onload = (e) => {
                // New README invalidates the script (may need regeneration).
                stateStore.setState({ uploadedReadmeContent: e.target.result, podcastScript: [] });
            };
            reader.readAsText(file);
            this._showFileBadge('readme-file-list', file.name, file.size, () => {
                stateStore.setState({ uploadedReadmeContent: '' });
                document.getElementById('readme-file-list').innerHTML = '';
            });

        } else if (type === 'audio') {
            stateStore.setState({ generatedAudioBlob: file });
            renderAudioPreview(file);
            this._showFileBadge('audio-file-list', file.name, file.size, () => {
                stateStore.setState({ generatedAudioBlob: null });
                document.getElementById('audio-file-list').innerHTML = '';
            });
        }
    }

    _showFileBadge(containerId, name, size, onRemove) {
        const container = document.getElementById(containerId);
        if (!container) return;
        const sizeMb = (size / (1024 * 1024)).toFixed(2);
        container.innerHTML = `
            <div class="file-item" style="background:var(--color-cream);border:1px solid var(--color-border);padding:0.6rem 1rem;border-radius:12px;display:flex;justify-content:space-between;align-items:center;margin-top:0.5rem;">
                <div style="display:flex;align-items:center;gap:0.5rem;">
                    <span>📄</span>
                    <strong style="font-size:0.9rem;color:var(--color-navy);">${escapeHtml(name)}</strong>
                    <span style="font-size:0.8rem;color:var(--color-muted);">(${sizeMb} MB)</span>
                </div>
                <button class="btn btn-ghost" style="padding:0.2rem 0.5rem;color:#D32F2F;" aria-label="Remove file">✖</button>
            </div>
        `;
        container.querySelector('.btn-ghost').addEventListener('click', onRemove);
    }

    // ─── Step 2: Video analysis ────────────────────────────────────────────────

    async analyzeVideo(forceRegenerate = false) {
        const { uploadedVideoFile, uploadedReadmeContent, extractedFrames } = stateStore.getState();
        if (!uploadedVideoFile) return;

        this._clearStepError(2);
        this.navigateToStep(2);
        showStepLoading(2, 'Loading video elements...');
        updateStepProgress(2, 0);

        try {
            let frames = extractedFrames;
            let frameMeta = stateStore.getState().frameMeta || [];
            let videoDurationFormatted = stateStore.getState().videoDurationFormatted || '00:00';

            if (frames.length === 0 || forceRegenerate) {
                const extractionResult = await extractVideoFrames(uploadedVideoFile, (progress) => {
                    updateStepProgress(2, Math.round(progress * 50), `Extracting frames: ${Math.round(progress * 100)}%`);
                });

                frames = extractionResult.frames;
                frameMeta = extractionResult.frameMeta;
                videoDurationFormatted = extractionResult.videoDurationFormatted;

                stateStore.setState({
                    extractedFrames: frames,
                    frameMeta,
                    videoDuration: extractionResult.videoDuration,
                    videoDurationFormatted
                });
            }

            updateStepProgress(2, 70, 'Analysing UI actions with AI...');

            const transcriptData = await withJsonRetry(async () => {
                const raw = await callOpenRouterVideoAnalysis(frames, uploadedReadmeContent, frameMeta, videoDurationFormatted);
                return extractJsonFromLlmResponse(raw);
            });

            stateStore.setState({ transcriptData });
            renderTranscriptTable();

            updateStepProgress(2, 100, 'Analysis complete!');
            setTimeout(() => hideStepLoading(2), 500);

        } catch (e) {
            hideStepLoading(2);
            this.showStepError(2, e);
        }
    }

    // ─── Step 3: Script generation ─────────────────────────────────────────────

    async generatePodcastScript(forceRegenerate = false) {
        this._clearStepError(3);
        this.navigateToStep(3);
        showStepLoading(3, 'Drafting podcast script...');

        try {
            const { podcastScript, transcriptData, uploadedReadmeContent, videoDurationFormatted } = stateStore.getState();

            if (podcastScript.length === 0 || forceRegenerate) {
                const prompt = this._buildScriptPrompt(transcriptData, uploadedReadmeContent, videoDurationFormatted);
                const parsed = await withJsonRetry(async () => {
                    const raw = await requestOpenRouterChat([{ role: 'user', content: prompt }]);
                    return extractJsonFromLlmResponse(raw);
                });
                stateStore.setState({ podcastScript: parsed.dialogue });
            }

            renderScriptLines();
            await this._auditPodcastScriptQuality();
            hideStepLoading(3);

        } catch (e) {
            hideStepLoading(3);
            this.showStepError(3, e);
        }
    }

    _buildScriptPrompt(transcriptData, readme, videoDurationFormatted = '00:00') {
        return `You are an expert audio podcast scriptwriter. Create a dialogue between two hosts:
- **Mark (Male Host)**: Highly knowledgeable but conversational. Speaks naturally, like a real senior engineer discussing a project with a colleague.
- **Sarah (Female Host)**: Insightful product manager. Asks probing questions. Real conversational tone — no radio-host clichés.

They are reviewing a silent screencast walkthrough based on the following action log and README.md.

TOTAL VIDEO DURATION: ${videoDurationFormatted}

README.md:
"""
${readme}
"""

Video UI Action Logs:
"""
${JSON.stringify(transcriptData, null, 2)}
"""

Create an engaging, natural conversation. Avoid fake laughter, patronising explanations, or filler phrases.
The conversation should have 12–16 dialogue turns that naturally cover the full progression of the video from start (00:00) to end (near ${videoDurationFormatted}).

**CRITICAL INSTRUCTION 1**: Do NOT include any timestamps or time references in the spoken dialogue text. Use natural transitions ("next we see…", "after that…", "finally…").
**CRITICAL INSTRUCTION 2**: For each turn, provide a target video timestamp (format "MM:SS") spanning the ENTIRE video duration up to ${videoDurationFormatted}. The first turn starts at "00:00" and the final dialogue turns MUST reach near ${videoDurationFormatted}.

Output raw JSON only:
{
  "dialogue": [
    { "speaker": "Mark",  "text": "…", "timestamp": "00:00" },
    { "speaker": "Sarah", "text": "…", "timestamp": "00:15" }
  ]
}`;
    }

    async _auditPodcastScriptQuality() {
        showStepLoading(3, 'Running AI QA validation...');
        const { uploadedReadmeContent, transcriptData, podcastScript, videoDurationFormatted } = stateStore.getState();

        const qaPrompt = `You are a strict QA auditor for an AI-generated video walkthrough podcast. Evaluate the script against the transcript and README.

TOTAL VIDEO DURATION: ${videoDurationFormatted || '00:00'}

README.md:
"""
${uploadedReadmeContent}
"""

Video UI Action Logs:
"""
${JSON.stringify(transcriptData, null, 2)}
"""

Podcast Script:
"""
${JSON.stringify(podcastScript, null, 2)}
"""

Audit criteria:
1. Video Accuracy — does dialogue describe video actions in the correct order?
2. README Alignment — are key terms and features from the README explained?
3. Banter & Wit — is the conversation natural, engaging, and witty?
4. No Timestamps — is the dialogue completely free of explicit time references (e.g. "at 0:24")?
5. Video Pacing — do BOTH the transcript action logs AND the script timestamps span the ENTIRE video duration up to ${videoDurationFormatted}?
   CRITICAL PACING AUDIT REQUIREMENT: Check the last timestamp in Video UI Action Logs and the last timestamp in Podcast Script. If either cuts off early (for example, ending at 00:48 or 02:39 when the total video duration is ${videoDurationFormatted}), you MUST set "goodPacing": false and explicitly state in the feedback that the transcript/script cut off early and does not cover the full ${videoDurationFormatted} video length.

Output raw JSON only:
{
  "accuracyScore": 90,
  "readmeScore": 90,
  "banterScore": 90,
  "feedback": "Concise 2-sentence summary of quality and pacing alignment with video duration ${videoDurationFormatted}.",
  "checklist": {
    "discussesVideo": true,
    "explainsReadme": true,
    "naturalBanter": true,
    "noTimestamps": true,
    "goodPacing": true
  }
}`;

        // Errors bubble to the caller (generatePodcastScript) and are shown via showStepError.
        const audit = await withJsonRetry(async () => {
            const raw = await requestOpenRouterChat([{ role: 'user', content: qaPrompt }]);
            return extractJsonFromLlmResponse(raw);
        });
        renderQaReport(audit);
    }

    async refineScriptWithFeedback() {
        this._clearStepError(3);
        const { qaReport, podcastScript, transcriptData, uploadedReadmeContent, videoDurationFormatted } = stateStore.getState();
        const feedback = qaReport?.feedback ?? '(no feedback available)';

        showStepLoading(3, `Refining script based on QA feedback…`);

        try {
            const refinePrompt = `You are an expert audio podcast scriptwriter. Refine the following podcast script to directly address the QA feedback provided.

TOTAL VIDEO DURATION: ${videoDurationFormatted || '00:00'}

Original Script:
"""
${JSON.stringify(podcastScript, null, 2)}
"""

QA Audit Feedback to address:
"""
${feedback}
"""

Video UI Action Logs:
"""
${JSON.stringify(transcriptData, null, 2)}
"""

README.md Context:
"""
${uploadedReadmeContent}
"""

Rewrite the dialogue between Mark and Sarah so it:
- Directly addresses every point in the QA Audit Feedback
- Spans the ENTIRE video duration from 00:00 up to near ${videoDurationFormatted}
- Describes video actions in order
- Explains key project details from the README
- Is engaging and conversational without radio-host clichés or filler phrases

**CRITICAL INSTRUCTION 1**: Do NOT include any timestamps or time references in the spoken dialogue text. Use natural transitions.
**CRITICAL INSTRUCTION 2**: For each turn, provide a target video timestamp (format "MM:SS") spanning the ENTIRE video duration up to ${videoDurationFormatted}.

Output raw JSON only:
{
  "dialogue": [
    { "speaker": "Mark",  "text": "…", "timestamp": "00:00" }
  ]
}`;

            const parsed = await withJsonRetry(async () => {
                const raw = await requestOpenRouterChat([{ role: 'user', content: refinePrompt }]);
                return extractJsonFromLlmResponse(raw);
            });
            stateStore.setState({ podcastScript: parsed.dialogue });
            renderScriptLines();
            await this._auditPodcastScriptQuality();
            hideStepLoading(3);

        } catch (e) {
            hideStepLoading(3);
            this.showStepError(3, e);
        }
    }

    // ─── Step 4: Voice config & TTS ────────────────────────────────────────────

    async testVoice(hostId) {
        const isHostA   = hostId === 'host-a';
        const select    = document.getElementById(isHostA ? 'host-a-voice-select' : 'host-b-voice-select');
        const voiceName = select?.value ?? (isHostA ? 'Puck' : 'Kore');
        const speaker   = isHostA ? 'Mark' : 'Sarah';
        const testText  = isHostA
            ? 'Hey Sarah! Welcome to our screencast walkthrough podcast.'
            : 'Thanks Mark! I am excited to walk through this product design together.';

        try {
            const pcmBytes = await requestTTS(testText, voiceName, voiceName, speaker);
            const wavBlob  = pcmToWav(pcmBytes);
            new Audio(URL.createObjectURL(wavBlob)).play();
        } catch (e) {
            this.showStepError(4, e);
        }
    }

    async generatePodcastAudio() {
        const { podcastScript } = stateStore.getState();
        if (!podcastScript || podcastScript.length === 0) {
            this.showStepError(4, new Error('No podcast script available. Please generate a script in Step 3 first.'));
            return;
        }

        const voiceA = document.getElementById('host-a-voice-select')?.value ?? 'Puck';
        const voiceB = document.getElementById('host-b-voice-select')?.value ?? 'Kore';

        showStepLoading(4, 'Synthesising audio…');
        updateStepProgress(4, 0);

        try {
            const totalLines = podcastScript.length;
            const pcmChunks  = [];
            let accumulatedTime = 0;

            for (let i = 0; i < totalLines; i++) {
                const line = podcastScript[i];
                updateStepProgress(
                    4,
                    (i / totalLines) * 100,
                    `Rendering line ${i + 1} of ${totalLines}: "${line.text.substring(0, 30)}…"`
                );

                const pcmBytes = await requestTTS(line.text, voiceA, voiceB, line.speaker);
                // PCM_BYTES_PER_SECOND = 24 000 samples/s × 2 bytes/sample = 48 000 bytes/s
                const duration = pcmBytes.length / PCM_BYTES_PER_SECOND;
                line.duration  = duration;

                const targetTime = parseTimestamp(line.timestamp);
                if (targetTime > accumulatedTime) {
                    const silenceDuration = targetTime - accumulatedTime;
                    const silenceBytes = Math.round(silenceDuration * PCM_BYTES_PER_SECOND);
                    pcmChunks.push(new Uint8Array(silenceBytes % 2 === 0 ? silenceBytes : silenceBytes + 1));
                    line.playTime   = targetTime;
                } else {
                    line.playTime   = accumulatedTime;
                }
                line.timestamp  = formatTimestamp(line.playTime);
                accumulatedTime = line.playTime + duration;

                pcmChunks.push(pcmBytes);
                // Brief delay to avoid hitting rate limits on rapid sequential TTS calls.
                await new Promise(res => setTimeout(res, 1200));
            }

            const generatedAudioBlob = pcmToWav(concatenatePcmChunks(pcmChunks));
            stateStore.setState({ podcastScript: [...podcastScript], generatedAudioBlob });
            renderScriptLines();
            renderAudioPreview(generatedAudioBlob);

            updateStepProgress(4, 100, 'Audio rendering complete!');
            setTimeout(() => hideStepLoading(4), 600);

        } catch (e) {
            hideStepLoading(4);
            this.showStepError(4, e);
        }
    }

    // ─── Step 5: Merge / sync ──────────────────────────────────────────────────

    async goToMergeStep() {
        document.getElementById('podcast-audio-player')?.pause();

        const { uploadedVideoUrl, generatedAudioBlob } = stateStore.getState();
        this.navigateToStep(5);

        const syncVideo = document.getElementById('sync-video-player');
        const syncAudio = document.getElementById('sync-audio-player');

        if (syncVideo && uploadedVideoUrl) syncVideo.src = uploadedVideoUrl;

        // Revoke the previous audio object URL before creating a new one.
        if (this._audioPreviewUrl) {
            URL.revokeObjectURL(this._audioPreviewUrl);
            this._audioPreviewUrl = null;
        }
        if (generatedAudioBlob) {
            this._audioPreviewUrl = URL.createObjectURL(generatedAudioBlob);
            if (syncAudio) syncAudio.src = this._audioPreviewUrl;
        }

        if (syncVideo && syncAudio) {
            syncVideo.onplay   = async () => {
                syncAudio.currentTime = syncVideo.currentTime;
                try { await syncAudio.play(); } catch (_) {}
            };
            syncVideo.onpause  = () => { syncAudio.pause(); };
            syncVideo.onseeking = () => { syncAudio.currentTime = syncVideo.currentTime; };
            syncVideo.onseeked = () => { syncAudio.currentTime = syncVideo.currentTime; };
        }
    }

    async startWalkthrough() {
        const syncVideo = document.getElementById('sync-video-player');
        const syncAudio = document.getElementById('sync-audio-player');
        try {
            await startWalkthroughRecording(syncVideo, syncAudio, (status, url) => {
                renderRecordedVideoOutput(status, url);
            });
        } catch (e) {
            this.showStepError(5, e);
        }
    }

    stopWalkthrough() {
        const syncVideo = document.getElementById('sync-video-player');
        const syncAudio = document.getElementById('sync-audio-player');
        stopWalkthroughRecording(syncVideo, syncAudio, (status, url) => {
            renderRecordedVideoOutput(status, url);
        });
    }

    restartWorkflow() {
        if (this._audioPreviewUrl) {
            URL.revokeObjectURL(this._audioPreviewUrl);
            this._audioPreviewUrl = null;
        }
        stateStore.resetWorkflow();
    }
}
