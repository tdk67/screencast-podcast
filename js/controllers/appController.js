import { stateStore } from '../models/stateStore.js';
import { getStoredApiKey, setStoredApiKey } from '../models/keyStorage.js';
import { validateOpenRouterKey, callOpenRouterVideoAnalysis, requestOpenRouterChat, extractJsonFromLlmResponse, withJsonRetry } from '../models/apiService.js';
import { extractVideoFrames, startWalkthroughRecording, stopWalkthroughRecording } from '../models/videoService.js';
import { calculateScriptTimestamps, requestTTS, pcmToWav, parseTimestamp } from '../models/audioService.js';

import { initSidebarView } from '../views/sidebarView.js';
import { initWizardView, showStepLoading, hideStepLoading, updateStepProgress } from '../views/wizardView.js';
import { renderTranscriptTable } from '../views/transcriptView.js';
import { renderScriptLines, renderQaReport } from '../views/scriptView.js';
import { renderAudioPreview, renderRecordedVideoOutput, updateApiBadge, showKeyModal, hideKeyModal } from '../views/playerView.js';

export class AppController {
    constructor() {
        this.init();
    }

    async init() {
        initSidebarView();
        initWizardView();

        // Load OpenRouter Key from IndexedDB
        const storedKey = await getStoredApiKey();
        if (storedKey) {
            stateStore.setState({ openRouterKey: storedKey });
            const isValid = await validateOpenRouterKey(storedKey);
            if (isValid) {
                updateApiBadge(storedKey);
            } else {
                this.promptKeyModal("Stored API Key is invalid or expired. Please update it.");
            }
        } else {
            this.promptKeyModal();
        }

        this.bindEvents();
    }

    bindEvents() {
        // Dropzones
        this.initializeDropzone('video-dropzone', 'video-input');
        this.initializeDropzone('readme-dropzone', 'readme-input');
        this.initializeDropzone('audio-dropzone', 'audio-input');

        // File Inputs
        const videoInput = document.getElementById('video-input');
        if (videoInput) videoInput.addEventListener('change', (e) => this.handleFileSelect(e.target, 'video'));

        const readmeInput = document.getElementById('readme-input');
        if (readmeInput) readmeInput.addEventListener('change', (e) => this.handleFileSelect(e.target, 'readme'));

        const audioInput = document.getElementById('audio-input');
        if (audioInput) audioInput.addEventListener('change', (e) => this.handleFileSelect(e.target, 'audio'));

        // Step Navigation & Modal Buttons
        this.bindClick('api-status-badge', () => showKeyModal());
        this.bindClick('btn-to-step-2', () => this.analyzeVideo());
        this.bindClick('btn-skip-to-merge', () => this.skipToMergeStep());
        this.bindClick('btn-save-key', () => this.saveAndVerifyKey());
        this.bindClick('btn-record-walkthrough', () => this.startWalkthrough());
        this.bindClick('btn-stop-recording', () => this.stopWalkthrough());

        // Attach global window delegates for HTML onclick handlers
        window.handleFileSelect = (input, type) => this.handleFileSelect(input, type);
        window.navigateToStep = (step) => this.navigateToStep(step);
        window.prevStep = () => this.prevStep();
        window.analyzeVideo = (force) => this.analyzeVideo(force);
        window.generatePodcastScript = (force) => this.generatePodcastScript(force);
        window.refineScriptWithFeedback = () => this.refineScriptWithFeedback();
        window.generatePodcastAudio = () => this.generatePodcastAudio();
        window.testVoice = (hostId) => this.testVoice(hostId);
        window.goToVoiceSetup = () => this.navigateToStep(4);
        window.goToMergeStep = () => this.goToMergeStep();
        window.startWalkthroughRecording = () => this.startWalkthrough();
        window.stopWalkthroughRecording = () => this.stopWalkthrough();
        window.skipToMergeStep = () => this.skipToMergeStep();
        window.restartWorkflow = () => this.restartWorkflow();
        window.openKeyModal = () => showKeyModal();
        window.closeKeyModal = () => hideKeyModal();
        window.saveAndVerifyKey = () => this.saveAndVerifyKey();
    }

    bindClick(id, handler) {
        const el = document.getElementById(id);
        if (el) el.addEventListener('click', handler);
    }

    /**
     * Shows a persistent error banner inside a step's loading overlay.
     * No alert(), no hiding — full error text is visible to the user.
     * @param {number} stepNumber
     * @param {Error|string} err
     */
    showStepError(stepNumber, err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(`[Step ${stepNumber} Error]`, err);

        // Attempt to insert an error block into the step card
        const card = document.getElementById(`step-card-${stepNumber}`);
        if (card) {
            // Remove any existing error block first
            const existing = card.querySelector('.step-error-block');
            if (existing) existing.remove();

            const block = document.createElement('div');
            block.className = 'step-error-block';
            block.style.cssText = [
                'background: #fff0f0',
                'border: 2px solid #D32F2F',
                'border-radius: 10px',
                'padding: 1rem 1.25rem',
                'margin: 1rem 0',
                'color: #B71C1C',
                'font-size: 0.88rem',
                'white-space: pre-wrap',
                'word-break: break-word',
                'font-family: monospace'
            ].join(';');
            block.innerHTML = `<strong style="font-size:0.95rem;font-family:sans-serif;">⛔ Error in Step ${stepNumber}</strong><br><br>${this.escapeHtml(message)}`;
            // Insert at top of card content area
            const firstChild = card.firstElementChild;
            if (firstChild) card.insertBefore(block, firstChild);
            else card.appendChild(block);
        }
    }

    escapeHtml(str) {
        return str
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    initializeDropzone(dropzoneId, inputId) {
        const dropzone = document.getElementById(dropzoneId);
        const input = document.getElementById(inputId);
        if (!dropzone || !input) return;

        dropzone.addEventListener('dragover', (e) => {
            e.preventDefault();
            dropzone.classList.add('dragover');
        });

        dropzone.addEventListener('dragleave', () => {
            dropzone.classList.remove('dragover');
        });

        dropzone.addEventListener('drop', (e) => {
            e.preventDefault();
            dropzone.classList.remove('dragover');
            if (e.dataTransfer.files.length > 0) {
                input.files = e.dataTransfer.files;
                input.dispatchEvent(new Event('change'));
            }
        });
    }

    async handleFileSelect(input, type) {
        const file = input.files[0];
        if (!file) return;

        if (type === 'video') {
            const url = URL.createObjectURL(file);
            stateStore.setState({ uploadedVideoFile: file, uploadedVideoUrl: url });
            this.showFileBadge('video-file-list', file.name, file.size, () => {
                stateStore.setState({ uploadedVideoFile: null, uploadedVideoUrl: null });
                document.getElementById('video-file-list').innerHTML = '';
            });
        } else if (type === 'readme') {
            const reader = new FileReader();
            reader.onload = (e) => {
                stateStore.setState({ uploadedReadmeContent: e.target.result });
            };
            reader.readAsText(file);
            this.showFileBadge('readme-file-list', file.name, file.size, () => {
                stateStore.setState({ uploadedReadmeContent: "" });
                document.getElementById('readme-file-list').innerHTML = '';
            });
        } else if (type === 'audio') {
            stateStore.setState({ generatedAudioBlob: file });
            renderAudioPreview(file);
            this.showFileBadge('audio-file-list', file.name, file.size, () => {
                stateStore.setState({ generatedAudioBlob: null });
                document.getElementById('audio-file-list').innerHTML = '';
            });
        }
    }

    showFileBadge(containerId, name, size, onRemove) {
        const container = document.getElementById(containerId);
        if (!container) return;
        const sizeMb = (size / (1024 * 1024)).toFixed(2);
        container.innerHTML = `
            <div class="file-item" style="background: var(--color-cream); border: 1px solid var(--color-border); padding: 0.6rem 1rem; border-radius: 12px; display: flex; justify-content: space-between; align-items: center; margin-top: 0.5rem;">
                <div style="display: flex; align-items: center; gap: 0.5rem;">
                    <span>📄</span>
                    <strong style="font-size: 0.9rem; color: var(--color-navy);">${name}</strong>
                    <span style="font-size: 0.8rem; color: var(--color-muted);">(${sizeMb} MB)</span>
                </div>
                <button class="btn btn-ghost" style="padding: 0.2rem 0.5rem; color: #D32F2F;">✖</button>
            </div>
        `;
        container.querySelector('.btn-ghost').addEventListener('click', onRemove);
    }

    promptKeyModal(errorMsg = '') {
        showKeyModal();
        const errorEl = document.getElementById('key-error-msg');
        if (errorEl) {
            if (errorMsg) {
                errorEl.textContent = errorMsg;
                errorEl.style.display = 'block';
            } else {
                errorEl.style.display = 'none';
            }
        }
    }

    async saveAndVerifyKey() {
        const input = document.getElementById('api-key-input');
        const key = input ? input.value.trim() : '';
        if (!key) {
            alert('Please enter a valid OpenRouter API Key.');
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
                errorEl.textContent = 'Invalid OpenRouter Key or network error. Please verify your key.';
                errorEl.style.display = 'block';
            }
        }
    }

    navigateToStep(stepNumber) {
        stateStore.setState({ currentStep: stepNumber });
    }

    prevStep() {
        const { currentStep } = stateStore.getState();
        if (currentStep > 1) {
            this.navigateToStep(currentStep - 1);
        }
    }

    async analyzeVideo(forceRegenerate = false) {
        const { uploadedVideoFile, uploadedReadmeContent, extractedFrames } = stateStore.getState();
        if (!uploadedVideoFile) return;

        // Clear any previous errors
        const prevError = document.querySelector('#step-card-2 .step-error-block');
        if (prevError) prevError.remove();

        this.navigateToStep(2);
        showStepLoading(2, 'Loading video elements...');
        updateStepProgress(2, 0);

        try {
            let frames = extractedFrames;
            if (frames.length === 0 || forceRegenerate) {
                frames = await extractVideoFrames(uploadedVideoFile, (progress) => {
                    updateStepProgress(2, Math.round(progress * 50), `Extracting video frames: ${Math.round(progress * 100)}%`);
                });
                stateStore.setState({ extractedFrames: frames });
            }

            updateStepProgress(2, 70, 'Calling OpenRouter to analyze UI actions...');

            // withJsonRetry: retries the full LLM call + JSON parse on malformed JSON responses
            const transcriptData = await withJsonRetry(async () => {
                const transcriptText = await callOpenRouterVideoAnalysis(frames, uploadedReadmeContent);
                return extractJsonFromLlmResponse(transcriptText);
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

    async generatePodcastScript(forceRegenerate = false) {
        // Clear any previous errors
        const prevError = document.querySelector('#step-card-3 .step-error-block');
        if (prevError) prevError.remove();

        this.navigateToStep(3);
        showStepLoading(3, 'Drafting podcast script with OpenRouter...');

        try {
            const { podcastScript, transcriptData, uploadedReadmeContent } = stateStore.getState();
            if (podcastScript.length === 0 || forceRegenerate) {
                const transcriptText = JSON.stringify(transcriptData, null, 2);

                const prompt = `You are an expert audio podcast scriptwriter. Create a dialogue between two hosts:
- **Mark (Male Host)**: Highly knowledgeable but conversational. Avoids sounding overly enthusiastic or artificial. Speaks naturally, like a real senior engineer discussing a project with a colleague.
- **Sarah (Female Host)**: Insightful product manager. Speaks naturally and professionally. Asks probing questions without sounding like she's feigning ignorance or being patronized. Real conversational tone.

They are reviewing a silent screencast walkthrough video based on the following second-by-second action log and the project README.md.

README.md:
"""
${uploadedReadmeContent}
"""

Video UI Action Logs:
"""
${transcriptText}
"""

Create an engaging and completely natural conversation. They should talk about what they see happening in the video walkthrough, explaining what the product does and why it's cool.
CRITICAL TONE REQUIREMENT: Avoid radio-host clichés, fake laughter, or patronizing explanations. They should speak like two intelligent professionals having a genuine, relaxed conversation. Do not talk down to the listener or each other.
The conversation should have about 10-15 total dialogue lines.

**CRITICAL INSTRUCTION 1**: Do NOT include any timestamps or explicit time references (such as "at 0:24", "at 1:12", "at the 2-minute mark", etc.) in the spoken dialogue text. Instead, describe the progression of events naturally using transitions (e.g. "now we see...", "next, they check...", "after clicking that...", "finally...").

**CRITICAL INSTRUCTION 2**: For each dialogue turn, you must also provide the target video timestamp (format "MM:SS") when this part of the conversation should start, based on when that action occurs in the Video UI Action Logs.

Provide the script as a raw JSON object containing an array of dialogue turns. Format:
{
  "dialogue": [
    { "speaker": "Mark", "text": "Wow Sarah, this project dashboard looks clean!", "timestamp": "00:00" },
    { "speaker": "Sarah", "text": "It does! I notice at the start that we are clicking on...", "timestamp": "00:00" },
    { "speaker": "Mark", "text": "Right, that's the main login page.", "timestamp": "00:15" }
  ]
}

Provide ONLY the raw valid JSON. Do not include markdown code block formatting (like \`\`\`json) or conversational text outside the JSON.`;

                const parsed = await withJsonRetry(async () => {
                    const responseContent = await requestOpenRouterChat([{ role: 'user', content: prompt }]);
                    return extractJsonFromLlmResponse(responseContent);
                });
                stateStore.setState({ podcastScript: parsed.dialogue });
            }

            renderScriptLines();
            await this.auditPodcastScriptQuality();
            hideStepLoading(3);

        } catch (e) {
            hideStepLoading(3);
            this.showStepError(3, e);
        }
    }

    async auditPodcastScriptQuality() {
        showStepLoading(3, 'Running AI QA Validation check...');
        const { uploadedReadmeContent, transcriptData, podcastScript } = stateStore.getState();

        // No try/catch fallback here — errors bubble up to generatePodcastScript and are shown transparently
        const qaPrompt = `You are a strict QA auditor for an AI-generated video walkthrough podcast. Your task is to evaluate this podcast script against the video actions transcript and project README.md.

README.md Context:
"""
${uploadedReadmeContent}
"""

Video UI Action Logs:
"""
${JSON.stringify(transcriptData, null, 2)}
"""

Podcast Script Draft to Audit:
"""
${JSON.stringify(podcastScript, null, 2)}
"""

Evaluate the script strictly and output raw JSON with exact schema:
{
  "accuracyScore": 85,
  "readmeScore": 90,
  "banterScore": 95,
  "feedback": "Concise 2-sentence summary of script quality, alignment with video actions, and any suggested improvements.",
  "checklist": {
    "discussesVideo": true,
    "explainsReadme": true,
    "naturalBanter": true,
    "noTimestamps": true
  }
}
Provide ONLY valid JSON.`;

        const audit = await withJsonRetry(async () => {
            const responseContent = await requestOpenRouterChat([{ role: 'user', content: qaPrompt }]);
            return extractJsonFromLlmResponse(responseContent);
        });
        renderQaReport(audit);
    }

    async refineScriptWithFeedback() {
        const { qaReport } = stateStore.getState();
        const feedback = qaReport ? qaReport.feedback : '';
        showStepLoading(3, `Refining script with QA Feedback: "${feedback.substring(0, 30)}..."`);
        await this.generatePodcastScript(true);
    }

    async testVoice(hostId) {
        const isHostA = hostId === 'host-a';
        const select = document.getElementById(isHostA ? 'host-a-voice-select' : 'host-b-voice-select');
        const voiceName = select ? select.value : (isHostA ? 'Puck' : 'Kore');
        const speaker = isHostA ? 'Mark' : 'Sarah';
        const testText = isHostA ? "Hey Sarah! Welcome to our screencast walkthrough podcast." : "Thanks Mark! I am excited to walk through this product design together.";

        try {
            const pcmBytes = await requestTTS(testText, voiceName, voiceName, speaker);
            const wavBlob = pcmToWav(pcmBytes);
            const audio = new Audio(URL.createObjectURL(wavBlob));
            audio.play();
        } catch (e) {
            alert("Voice preview error: " + e.message);
        }
    }

    async generatePodcastAudio() {
        const { podcastScript } = stateStore.getState();
        if (!podcastScript || podcastScript.length === 0) {
            alert("No podcast script available. Please generate a script first.");
            return;
        }

        const voiceA = document.getElementById('host-a-voice-select')?.value || 'Puck';
        const voiceB = document.getElementById('host-b-voice-select')?.value || 'Kore';

        showStepLoading(4, 'Synthesizing audio...');
        updateStepProgress(4, 0);

        try {
            const totalLines = podcastScript.length;
            const pcmChunks = [];
            let accumulatedTime = 0;

            for (let i = 0; i < totalLines; i++) {
                const line = podcastScript[i];
                updateStepProgress(4, ((i) / totalLines) * 100, `Rendering line ${i + 1} of ${totalLines}: "${line.text.substring(0, 30)}..."`);

                const pcmBytes = await requestTTS(line.text, voiceA, voiceB, line.speaker);
                const duration = pcmBytes.length / 48000;
                line.duration = duration;

                const targetTime = parseTimestamp(line.timestamp);
                if (targetTime > accumulatedTime) {
                    const silenceDuration = targetTime - accumulatedTime;
                    const silenceBytesLength = Math.round(silenceDuration * 48000);
                    const alignedLength = silenceBytesLength % 2 === 0 ? silenceBytesLength : silenceBytesLength + 1;
                    pcmChunks.push(new Uint8Array(alignedLength));
                    line.playTime = targetTime;
                    accumulatedTime = targetTime + duration;
                } else {
                    line.playTime = accumulatedTime;
                    accumulatedTime += duration;
                }

                pcmChunks.push(pcmBytes);
                await new Promise(res => setTimeout(res, 1200));
            }

            let combinedLength = 0;
            pcmChunks.forEach(chunk => combinedLength += chunk.length);

            const combinedPcm = new Uint8Array(combinedLength);
            let offset = 0;
            pcmChunks.forEach(chunk => {
                combinedPcm.set(chunk, offset);
                offset += chunk.length;
            });

            const generatedAudioBlob = pcmToWav(combinedPcm);
            stateStore.setState({ generatedAudioBlob });
            renderAudioPreview(generatedAudioBlob);

            updateStepProgress(4, 100, 'Audio rendering complete!');
            setTimeout(() => hideStepLoading(4), 600);

        } catch (e) {
            console.error("Audio generation error:", e);
            alert('Audio generation failed: ' + e.message);
            hideStepLoading(4);
        }
    }

    async goToMergeStep() {
        const previewAudio = document.getElementById('preview-audio-player');
        if (previewAudio) {
            previewAudio.pause();
        }

        const { uploadedVideoUrl, generatedAudioBlob } = stateStore.getState();
        this.navigateToStep(5);

        const syncVideo = document.getElementById('sync-video-player');
        const syncAudio = document.getElementById('sync-audio-player');

        if (syncVideo && uploadedVideoUrl) syncVideo.src = uploadedVideoUrl;
        if (syncAudio && generatedAudioBlob) syncAudio.src = URL.createObjectURL(generatedAudioBlob);

        if (syncVideo && syncAudio) {
            syncVideo.onplay = () => {
                if (syncAudio.src) {
                    syncAudio.currentTime = syncVideo.currentTime;
                    syncAudio.play();
                }
            };
            syncVideo.onpause = () => {
                syncAudio.pause();
            };
            syncVideo.onseeked = () => {
                syncAudio.currentTime = syncVideo.currentTime;
            };
        }

        const fallbackBtn = document.getElementById('btn-download-audio-fallback');
        if (fallbackBtn && generatedAudioBlob) {
            fallbackBtn.href = URL.createObjectURL(generatedAudioBlob);
        }
    }

    async startWalkthrough() {
        const syncVideo = document.getElementById('sync-video-player');
        const syncAudio = document.getElementById('sync-audio-player');
        await startWalkthroughRecording(syncVideo, syncAudio, (status, url) => {
            renderRecordedVideoOutput(status, url);
        });
    }

    stopWalkthrough() {
        const syncVideo = document.getElementById('sync-video-player');
        const syncAudio = document.getElementById('sync-audio-player');
        stopWalkthroughRecording(syncVideo, syncAudio, (status, url) => {
            renderRecordedVideoOutput(status, url);
        });
    }

    skipToMergeStep() {
        this.goToMergeStep();
    }

    restartWorkflow() {
        stateStore.resetWorkflow();
    }
}
