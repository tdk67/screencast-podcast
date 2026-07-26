// IndexedDB Key Storage Helper
class KeyStore {
    constructor() {
        this.dbName = 'podcast-narrator-store';
        this.storeName = 'keys';
        this.db = null;
    }

    async init() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(this.dbName, 1);
            request.onupgradeneeded = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains(this.storeName)) {
                    db.createObjectStore(this.storeName);
                }
            };
            request.onsuccess = (e) => {
                this.db = e.target.result;
                resolve();
            };
            request.onerror = (e) => reject(e);
        });
    }

    async getKey(name) {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(this.storeName, 'readonly');
            const store = transaction.objectStore(this.storeName);
            const request = store.get(name);
            request.onsuccess = () => resolve(request.result || null);
            request.onerror = () => reject(request.error);
        });
    }

    async setKey(name, value) {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(this.storeName, 'readwrite');
            const store = transaction.objectStore(this.storeName);
            const request = store.put(value, name);
            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error);
        });
    }
}

// Global Application State
const store = new KeyStore();
let openRouterKey = null;
let currentStep = 1;

let uploadedVideoFile = null;
let uploadedReadmeContent = "";
let uploadedVideoUrl = null;
let extractedFrames = [];

let transcriptData = [];
let podcastScript = [];
let generatedAudioBlob = null;

// --- API & LLM Helper Functions ---

async function requestOpenRouterChat(messages, model = 'google/gemini-2.5-flash', jsonMode = true) {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${openRouterKey}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            model: model,
            messages: messages,
            ...(jsonMode ? { response_format: { type: 'json_object' } } : {})
        })
    });

    if (!response.ok) {
        const errText = await response.text();
        throw new Error(`OpenRouter API request failed (${response.status}): ${errText}`);
    }

    const data = await response.json();
    const content = data.choices[0]?.message?.content;
    if (!content) {
        throw new Error('OpenRouter API returned an empty completion response.');
    }
    return content;
}

function extractJsonFromLlmResponse(text) {
    let raw = text.trim();
    if (raw.startsWith('```json')) {
        raw = raw.substring(7);
        if (raw.endsWith('```')) raw = raw.substring(0, raw.length - 3);
    } else if (raw.startsWith('```')) {
        raw = raw.substring(3);
        if (raw.endsWith('```')) raw = raw.substring(0, raw.length - 3);
    }
    return JSON.parse(raw.trim());
}

// --- Initialization ---

window.addEventListener('DOMContentLoaded', async () => {
    await store.init();
    openRouterKey = await store.getKey('openrouter_key');
    updateApiBadge();

    initializeDropzone('video-dropzone', 'video-input');
    initializeDropzone('readme-dropzone', 'readme-input');
    initializeDropzone('audio-dropzone', 'audio-input');
    
    if (openRouterKey) {
        validateKeySilently(openRouterKey);
    } else {
        openKeyModal();
    }
});

function initializeDropzone(dropzoneId, inputId) {
    const dropzone = document.getElementById(dropzoneId);
    const input = document.getElementById(inputId);

    if (!dropzone || !input) {
        console.warn(`Dropzone setup skipped: element #${dropzoneId} or #${inputId} not found in DOM.`);
        return;
    }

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

// --- Step 1: File Asset Handlers ---

window.handleFileSelect = async (input, type) => {
    const file = input.files[0];
    if (!file) return;

    if (type === 'video') {
        uploadedVideoFile = file;
        if (uploadedVideoUrl) {
            URL.revokeObjectURL(uploadedVideoUrl);
        }
        uploadedVideoUrl = URL.createObjectURL(file);
        showFileItem('video-file-list', file.name, file.size, () => {
            uploadedVideoFile = null;
            if (uploadedVideoUrl) {
                URL.revokeObjectURL(uploadedVideoUrl);
                uploadedVideoUrl = null;
            }
            document.getElementById('video-file-list').innerHTML = '';
            updateStep1NavigationState();
        });
    } else if (type === 'readme') {
        const reader = new FileReader();
        reader.onload = (e) => {
            uploadedReadmeContent = e.target.result;
            updateStep1NavigationState();
        };
        reader.readAsText(file);
        
        showFileItem('readme-file-list', file.name, file.size, () => {
            uploadedReadmeContent = "";
            document.getElementById('readme-file-list').innerHTML = '';
            updateStep1NavigationState();
        });
    } else if (type === 'audio') {
        generatedAudioBlob = file;
        showFileItem('audio-file-list', file.name, file.size, () => {
            generatedAudioBlob = null;
            document.getElementById('audio-file-list').innerHTML = '';
            updateStep1NavigationState();
        });
    }

    updateStep1NavigationState();
};

function showFileItem(containerId, name, size, onRemove) {
    const container = document.getElementById(containerId);
    const sizeStr = (size / (1024 * 1024)).toFixed(2) + ' MB';
    container.innerHTML = `
        <div class="file-item">
            <div class="file-info">
                <span style="font-size: 1.25rem;">📎</span>
                <div>
                    <div class="file-name">${name}</div>
                    <div class="file-size">${sizeStr}</div>
                </div>
            </div>
            <button class="action-icon-btn" style="color: #D32F2F;" id="btn-remove-${containerId}">❌</button>
        </div>
    `;
    document.getElementById(`btn-remove-${containerId}`).addEventListener('click', onRemove);
}

function updateStep1NavigationState() {
    const nextBtn = document.getElementById('btn-to-step-2');
    if (uploadedVideoFile && uploadedReadmeContent && openRouterKey) {
        nextBtn.removeAttribute('disabled');
    } else {
        nextBtn.setAttribute('disabled', 'true');
    }

    const skipBtn = document.getElementById('btn-skip-to-merge');
    if (skipBtn) {
        if (uploadedVideoFile) {
            skipBtn.style.display = 'inline-block';
        } else {
            skipBtn.style.display = 'none';
        }
    }

    updateSidebarState();
}

function updateSidebarState() {
    // 1. Sync Left Sidebar Active Assets
    const videoNameEl = document.getElementById('sidebar-video-name');
    if (videoNameEl) {
        videoNameEl.textContent = uploadedVideoFile ? uploadedVideoFile.name : 'No video uploaded';
    }

    const readmeNameEl = document.getElementById('sidebar-readme-name');
    if (readmeNameEl) {
        readmeNameEl.textContent = uploadedReadmeContent ? 'project-readme.md' : 'No README uploaded';
    }

    // 2. Sync Pipeline Progress Checklist
    for (let i = 1; i <= 5; i++) {
        const item = document.getElementById(`pipe-step-${i}`);
        if (item) {
            const checkSpan = item.querySelector('.pipe-check');
            item.classList.remove('active', 'completed');
            if (i < currentStep) {
                item.classList.add('completed');
                if (checkSpan) checkSpan.textContent = '☑';
            } else if (i === currentStep) {
                item.classList.add('active');
                if (checkSpan) checkSpan.textContent = '☑';
            } else {
                if (checkSpan) checkSpan.textContent = '☐';
            }
        }
    }

    // 3. Sync Right Sidebar API Key Status
    const keyStatusEl = document.getElementById('sidebar-key-status');
    if (keyStatusEl) {
        if (openRouterKey) {
            keyStatusEl.innerHTML = '<span class="dot-green">●</span> Active status';
        } else {
            keyStatusEl.innerHTML = '<span style="color: #D32F2F;">●</span> Key Required';
        }
    }

    // 4. Sync AI Agent Tasks
    const agentTranscript = document.getElementById('agent-transcript-status');
    if (agentTranscript) {
        if (transcriptData && transcriptData.length > 0) {
            agentTranscript.className = 'agent-status-item done';
            agentTranscript.innerHTML = '☑ Transcript Generation: Complete';
        } else {
            agentTranscript.className = 'agent-status-item';
            agentTranscript.innerHTML = '☐ Transcript Generation: Pending';
        }
    }

    const agentScript = document.getElementById('agent-script-status');
    if (agentScript) {
        if (podcastScript && podcastScript.length > 0) {
            agentScript.className = 'agent-status-item done';
            agentScript.innerHTML = '☑ Script Generation: Complete';
        } else {
            agentScript.className = 'agent-status-item';
            agentScript.innerHTML = '☐ Script Generation: Pending';
        }
    }

    const agentQa = document.getElementById('agent-qa-status');
    if (agentQa) {
        const qaSection = document.getElementById('qa-report-section');
        if (qaSection && qaSection.style.display !== 'none') {
            agentQa.className = 'agent-status-item done';
            agentQa.innerHTML = '☑ QA Audit: Complete';
        } else {
            agentQa.className = 'agent-status-item';
            agentQa.innerHTML = '☐ QA Audit: Pending';
        }
    }
}

window.skipToMergeStep = () => {
    const tab5 = document.getElementById('tab-step-5');
    tab5.removeAttribute('disabled');
    goToMergeStep();
};

// --- API Key Modal Management ---

window.openKeyModal = () => {
    document.getElementById('key-modal').classList.add('active');
    if (openRouterKey) {
        document.getElementById('api-key-input').value = openRouterKey;
    }
};

window.closeKeyModal = () => {
    document.getElementById('key-modal').classList.remove('active');
};

window.saveAndVerifyKey = async () => {
    const keyInput = document.getElementById('api-key-input').value.trim();
    const errorMsg = document.getElementById('key-error-msg');
    const saveBtn = document.getElementById('btn-save-key');
    
    if (!keyInput) {
        errorMsg.textContent = 'Please enter a key.';
        errorMsg.style.display = 'block';
        return;
    }

    saveBtn.setAttribute('disabled', 'true');
    saveBtn.textContent = 'Validating...';
    errorMsg.style.display = 'none';

    try {
        const isValid = await validateOpenRouterKey(keyInput);
        if (isValid) {
            openRouterKey = keyInput;
            await store.setKey('openrouter_key', keyInput);
            updateApiBadge();
            closeKeyModal();
            updateStep1NavigationState();
        } else {
            errorMsg.textContent = 'Invalid OpenRouter Key. Check status and credentials.';
            errorMsg.style.display = 'block';
        }
    } catch (e) {
        errorMsg.textContent = 'Validation error: ' + e.message;
        errorMsg.style.display = 'block';
    } finally {
        saveBtn.removeAttribute('disabled');
        saveBtn.textContent = 'Validate & Save';
    }
};

async function validateOpenRouterKey(key) {
    try {
        const response = await fetch('https://openrouter.ai/api/v1/auth/key', {
            method: 'GET',
            headers: {
                'Authorization': `Bearer ${key}`
            }
        });
        return response.status === 200;
    } catch (e) {
        console.error('Key validation request failed', e);
        return false;
    }
}

async function validateKeySilently(key) {
    const isValid = await validateOpenRouterKey(key);
    if (!isValid) {
        openKeyModal();
        const errorMsg = document.getElementById('key-error-msg');
        errorMsg.textContent = 'Stored API Key is invalid or expired. Please update it.';
        errorMsg.style.display = 'block';
    }
    updateApiBadge();
}

function updateApiBadge() {
    const badge = document.getElementById('api-status-badge');
    const text = document.getElementById('api-status-text');
    if (openRouterKey) {
        badge.className = 'api-badge';
        text.textContent = 'OpenRouter Key Loaded';
    } else {
        badge.className = 'api-badge unconfigured';
        text.textContent = 'Configure API Key';
    }
}

// --- Wizard Navigation ---

window.navigateToStep = (stepNumber) => {
    document.getElementById(`step-card-${currentStep}`).classList.remove('active');
    document.getElementById(`tab-step-${currentStep}`).classList.remove('active');
    document.getElementById(`tab-step-${currentStep}`).classList.add('completed');

    currentStep = stepNumber;
    document.getElementById(`step-card-${currentStep}`).classList.add('active');
    document.getElementById(`tab-step-${currentStep}`).classList.add('active');
    document.getElementById(`tab-step-${currentStep}`).removeAttribute('disabled');

    updateSidebarState();
};

window.prevStep = () => {
    if (currentStep > 1) {
        navigateToStep(currentStep - 1);
    }
};

// --- STAGE 2: Video Analysis Frame Extraction ---

window.analyzeVideo = async (forceRegenerate = false) => {
    if (!uploadedVideoFile) return;

    navigateToStep(2);
    const loadingOverlay = document.getElementById('loading-step-2');
    const progressBar = document.getElementById('progress-bar-step-2');
    const progressText = document.getElementById('progress-text-step-2');

    loadingOverlay.classList.add('active');
    progressBar.style.width = '0%';
    progressText.textContent = 'Loading video elements...';

    try {
        if (extractedFrames.length === 0 || forceRegenerate) {
            extractedFrames = await extractVideoFrames(uploadedVideoFile, (progress) => {
                progressBar.style.width = `${progress * 50}%`;
                progressText.textContent = `Extracting video frames: ${Math.round(progress * 100)}%`;
            });
        }

        progressText.textContent = 'Calling OpenRouter to analyze UI actions...';
        progressBar.style.width = '70%';

        const transcriptText = await callOpenRouterVideoAnalysis(extractedFrames, uploadedReadmeContent);
        transcriptData = JSON.parse(transcriptText);
        renderTranscriptTable();

        progressBar.style.width = '100%';
        progressText.textContent = 'Analysis complete!';
        setTimeout(() => loadingOverlay.classList.remove('active'), 500);

    } catch (e) {
        console.error("Video analysis error:", e);
        progressText.textContent = 'Error: ' + e.message;
        progressBar.style.width = '0%';
        alert('Video analysis failed: ' + e.message);
        loadingOverlay.classList.remove('active');
        navigateToStep(1);
    }
};

async function extractVideoFrames(file, onProgress) {
    return new Promise((resolve, reject) => {
        const video = document.createElement('video');
        if (!uploadedVideoUrl) {
            uploadedVideoUrl = URL.createObjectURL(file);
        }
        video.src = uploadedVideoUrl;
        video.muted = true;
        video.playsInline = true;

        video.onloadedmetadata = async () => {
            const duration = video.duration;
            const step = Math.max(2, Math.floor(duration / 12));
            const frames = [];
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');

            const scale = Math.min(1, 640 / video.videoWidth);
            canvas.width = video.videoWidth * scale;
            canvas.height = video.videoHeight * scale;

            for (let time = 0; time < duration; time += step) {
                video.currentTime = time;
                await new Promise((res) => video.onseeked = res);
                
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                const dataUrl = canvas.toDataURL('image/jpeg', 0.6);
                
                const minutes = Math.floor(time / 60);
                const seconds = Math.floor(time % 60);
                const timestampStr = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;

                frames.push({ timestamp: timestampStr, dataUrl });
                onProgress(time / duration);
            }

            resolve(frames);
        };

        video.onerror = () => reject(new Error('Failed to load video file for frame extraction.'));
    });
}

async function callOpenRouterVideoAnalysis(frames, readme) {
    const contentArray = [
        { 
            type: 'text', 
            text: `You are a technical screen recording analyzer. I have provided a series of sequential screen frames from a silent screencast walkthrough of a web app. Each frame is prefixed with its exact timestamp in the video. I also provide the project README.md context below.

README.md Context:
"""
${readme}
"""

Analyze these images sequentially, mapping each UI action to its corresponding timestamp. Output a detailed JSON array describing the UI walkthrough. The array must contain objects with exactly these fields:
- "timestamp": The exact timestamp provided for the frame (e.g. "00:00", "00:24", "00:48", etc.)
- "action": What visual actions or UI elements are shown on the screen in this frame
- "inputs": Any user inputs, keystrokes, clicks or selections detected in this frame (if none, write "none")
- "response": The visual output or system response visible in this frame (if none, write "none")

Provide ONLY a raw valid JSON array. Do not include markdown code block formatting (like \`\`\`json) or any extra conversational text.`
        }
    ];

    frames.forEach((f, idx) => {
        contentArray.push({
            type: 'text',
            text: `[Frame ${idx + 1} - Timestamp: ${f.timestamp}]`
        });
        contentArray.push({
            type: 'image_url',
            image_url: {
                url: f.dataUrl
            }
        });
    });

    const responseContent = await requestOpenRouterChat([
        {
            role: 'user',
            content: contentArray
        }
    ]);
    
    return responseContent.trim();
}

function renderTranscriptTable() {
    const tbody = document.getElementById('transcript-table-body');
    tbody.innerHTML = '';

    transcriptData.forEach((row, index) => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><span class="timestamp-badge">${row.timestamp}</span></td>
            <td><textarea id="action-${index}" onchange="updateTranscriptRow(${index}, 'action', this.value)">${row.action}</textarea></td>
            <td><textarea id="inputs-${index}" onchange="updateTranscriptRow(${index}, 'inputs', this.value)">${row.inputs}</textarea></td>
            <td><textarea id="response-${index}" onchange="updateTranscriptRow(${index}, 'response', this.value)">${row.response}</textarea></td>
        `;
        tbody.appendChild(tr);
    });

    updateSidebarState();
}

window.updateTranscriptRow = (index, field, value) => {
    transcriptData[index][field] = value;
};

// --- STAGE 3: Podcast Script Generation ---

window.generatePodcastScript = async (forceRegenerate = false) => {
    navigateToStep(3);
    const loadingOverlay = document.getElementById('loading-step-3');
    if (loadingOverlay) {
        loadingOverlay.classList.add('active');
        const loadingText = loadingOverlay.querySelector('.progress-text') || loadingOverlay.querySelector('span:last-of-type');
        if (loadingText) loadingText.textContent = "Drafting podcast script...";
    }

    try {
        if (podcastScript.length === 0 || forceRegenerate) {
            const transcriptText = JSON.stringify(transcriptData, null, 2);
            
            const prompt = `You are an expert audio podcast scriptwriter. Create a dialogue between two hosts:
- **Mark (Male Host)**: Highly technical, enthusiastic, enjoys diving into implementation details.
- **Sarah (Female Host)**: Focuses on user experience, product usefulness, asks great questions, keeps the conversation moving.

They are reviewing a silent screencast walkthrough video based on the following second-by-second action log and the project README.md.

README.md:
"""
${uploadedReadmeContent}
"""

Video UI Action Logs:
"""
${transcriptText}
"""

Create an engaging, witty, and natural conversation. They should talk about what they see happening in the video walkthrough (narrating the actions naturally), while explaining what the product does and why it's cool. Include natural banter, questions, and transitions.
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

            const responseContent = await requestOpenRouterChat([{ role: 'user', content: prompt }]);
            const parsed = extractJsonFromLlmResponse(responseContent);
            podcastScript = parsed.dialogue;
            calculateScriptTimestamps();
        }

        renderScriptLines();
        await auditPodcastScriptQuality();
        if (loadingOverlay) loadingOverlay.classList.remove('active');

    } catch (e) {
        console.error("Script generation error:", e);
        alert('Script generation failed: ' + e.message);
        if (loadingOverlay) loadingOverlay.classList.remove('active');
        navigateToStep(2);
    }
};

async function auditPodcastScriptQuality() {
    const loadingOverlay = document.getElementById('loading-step-3');
    if (loadingOverlay) {
        const loadingText = loadingOverlay.querySelector('.progress-text') || loadingOverlay.querySelector('span:last-of-type');
        if (loadingText) loadingText.textContent = "Running AI QA Validation check...";
    }

    try {
        const qaPrompt = `You are a strict QA auditor for an AI-generated video walkthrough podcast. Your task is to evaluate this podcast script against the video actions transcript and project README.md.

README.md Context:
"""
${uploadedReadmeContent}
"""

Video UI Action Logs:
"""
${JSON.stringify(transcriptData, null, 2)}
"""

Generated Podcast Script:
"""
${JSON.stringify(podcastScript, null, 2)}
"""

Audit the script carefully based on these criteria:
1. **Video Accuracy**: Does the dialogue describe what is happening in the video actions in the correct sequential order? (Check if they hallucinate actions or get the sequence wrong).
2. **README Alignment**: Does the dialogue explain key terms, features, or architectural details mentioned in the README.md?
3. **Banter & Wit**: Is the conversation natural, engaging, witty, and does it feel like a real podcast rather than reading a list?
4. **No Timestamps**: Does the script contain ANY explicit timestamp or time references (e.g. "at 0:24", "at 1:12", "at the 20-second mark", etc.)? This is strictly forbidden.

Evaluate each criteria out of 100.
Also output a boolean checklist:
- "discussesVideo": true if it describes video actions sequentially
- "explainsReadme": true if it explains README features
- "naturalBanter": true if it has witty, natural dialogue
- "noTimestamps": true if it contains absolutely NO time references (like "at 0:24")

Provide your report as a raw JSON object only. Format:
{
  "accuracyScore": 95,
  "readmeScore": 90,
  "banterScore": 98,
  "feedback": "The dialogue is natural and covers the main UI actions. Suggest explaining the LLM Guardrail feature more clearly.",
  "checklist": {
    "discussesVideo": true,
    "explainsReadme": true,
    "naturalBanter": true,
    "noTimestamps": true
  }
}

Provide ONLY the raw valid JSON. Do not include markdown code block formatting (like \`\`\`json) or conversational text outside the JSON.`;

        const responseContent = await requestOpenRouterChat([{ role: 'user', content: qaPrompt }]);
        const audit = extractJsonFromLlmResponse(responseContent);

        document.getElementById('qa-accuracy-score').textContent = `${audit.accuracyScore}/100`;
        document.getElementById('qa-readme-score').textContent = `${audit.readmeScore}/100`;
        document.getElementById('qa-banter-score').textContent = `${audit.banterScore}/100`;

        // Sync Right Sidebar QA Overview Scores
        const sideAccuracy = document.getElementById('sidebar-qa-accuracy');
        const sideReadme = document.getElementById('sidebar-qa-readme');
        const sideBanter = document.getElementById('sidebar-qa-banter');
        const sideMsg = document.getElementById('sidebar-qa-msg');

        if (sideAccuracy) sideAccuracy.textContent = `${audit.accuracyScore}/100`;
        if (sideReadme) sideReadme.textContent = `${audit.readmeScore}/100`;
        if (sideBanter) sideBanter.textContent = `${audit.banterScore}/100`;
        if (sideMsg) sideMsg.textContent = audit.feedback;

        updateChecklistItem('chk-video-accuracy', audit.checklist.discussesVideo, 'Discusses video actions sequentially');
        updateChecklistItem('chk-readme-alignment', audit.checklist.explainsReadme, 'Explains details from README');
        updateChecklistItem('chk-natural-banter', audit.checklist.naturalBanter, 'Natural engaging dialogue');
        updateChecklistItem('chk-no-timestamps', audit.checklist.noTimestamps, 'Free of explicit timestamp references');

        document.getElementById('qa-feedback-text').textContent = audit.feedback;
        document.getElementById('qa-report-section').style.display = 'block';

        updateSidebarState();

    } catch (e) {
        console.error("QA Validation Audit encountered an issue:", e);
        document.getElementById('qa-feedback-text').textContent = "QA Audit notice: Could not complete automated validation check (" + e.message + "). You can still proceed with your script.";
        document.getElementById('qa-report-section').style.display = 'block';
        updateSidebarState();
    }
}

function updateChecklistItem(id, success, text) {
    const li = document.getElementById(id);
    if (success) {
        li.innerHTML = `✅ <span style="color: #2E7D32;">${text}</span>`;
    } else {
        li.innerHTML = `❌ <span style="color: #C62828;">${text}</span>`;
    }
}

window.refineScriptWithFeedback = async () => {
    const loadingOverlay = document.getElementById('loading-step-3');
    const loadingText = loadingOverlay.querySelector('.progress-text') || loadingOverlay.querySelector('span:last-of-type');
    
    loadingOverlay.classList.add('active');
    if (loadingText) loadingText.textContent = "Refining script with QA feedback...";

    const qaFeedback = document.getElementById('qa-feedback-text').textContent;

    try {
        const refinePrompt = `You are an expert audio podcast scriptwriter. Refine the following podcast script to address the QA audit feedback.

Original Script:
"""
${JSON.stringify(podcastScript, null, 2)}
"""

QA Audit Feedback:
"""
${qaFeedback}
"""

Video UI Action Logs:
"""
${JSON.stringify(transcriptData, null, 2)}
"""

README.md Context:
"""
${uploadedReadmeContent}
"""

Rewrite the dialogue script between Mark and Sarah.
- It addresses all points raised in the QA Audit Feedback.
- It describes the video actions in order.
- It explains key project details from the README.
- It is highly engaging, witty, and conversational.
- **CRITICAL INSTRUCTION 1**: Do NOT include any timestamps or explicit time references (like "at 0:24", "at 1:12", "at the 20-second mark", etc.) in the spoken dialogue text. Instead, describe the progression of events naturally.
- **CRITICAL INSTRUCTION 2**: For each dialogue turn, you must also provide the target video timestamp (format "MM:SS") when this part of the conversation should start, based on when that action occurs in the Video UI Action Logs.

Provide the script as a raw JSON object containing an array of dialogue turns:
{
  "dialogue": [
    { "speaker": "Mark", "text": "...", "timestamp": "00:00" },
    { "speaker": "Sarah", "text": "...", "timestamp": "00:15" }
  ]
}

Provide ONLY the raw valid JSON. Do not include markdown code block formatting or extra text.`;

        const responseContent = await requestOpenRouterChat([{ role: 'user', content: refinePrompt }]);
        const parsed = extractJsonFromLlmResponse(responseContent);
        podcastScript = parsed.dialogue;
        calculateScriptTimestamps();

        renderScriptLines();
        await auditPodcastScriptQuality();
        loadingOverlay.classList.remove('active');

    } catch (e) {
        console.error("Script refinement error:", e);
        alert('Script refinement failed: ' + e.message);
        loadingOverlay.classList.remove('active');
    }
};

function renderScriptLines() {
    calculateScriptTimestamps();
    const container = document.getElementById('script-lines-container');
    container.innerHTML = '';

    podcastScript.forEach((line, index) => {
        const isSarah = line.speaker.toLowerCase() === 'sarah';
        const speakerClass = isSarah ? 'female' : '';
        const avatarChar = line.speaker.substring(0, 1);

        const lineDiv = document.createElement('div');
        lineDiv.className = 'script-line';
        lineDiv.innerHTML = `
            <div class="speaker-avatar ${speakerClass}">${avatarChar}</div>
            <div class="line-content">
                <div class="speaker-header">
                    <span class="speaker-name">${line.speaker}</span>
                    <div style="display: inline-flex; gap: 0.25rem; align-items: center; background: var(--color-bg); padding: 4px 8px; border-radius: 20px; border: 1px solid var(--color-border); white-space: nowrap;">
                        <span style="font-size: 0.8rem; font-weight: 600; color: var(--color-navy);">Start:</span>
                        <input type="text" class="timestamp-input" style="width: 54px; min-width: 54px; border: none; background: transparent; font-family: monospace; font-size: 0.85rem; color: var(--color-ink); text-align: center; outline: none; padding: 0;" value="${formatTimestamp(line.timestamp)}" onchange="updateScriptTimestamp(${index}, this.value)">
                    </div>
                    <div class="line-actions">
                        <button class="action-icon-btn" onclick="swapSpeaker(${index})">🔄 Swap Speaker</button>
                        <button class="action-icon-btn" style="color: #D32F2F;" onclick="deleteScriptLine(${index})">🗑️ Delete</button>
                    </div>
                </div>
                <textarea onchange="updateScriptLine(${index}, this.value)">${line.text}</textarea>
            </div>
        `;
        container.appendChild(lineDiv);
    });
}

window.updateScriptLine = (index, value) => {
    podcastScript[index].text = value;
};

window.updateScriptTimestamp = (index, value) => {
    podcastScript[index].timestamp = formatTimestamp(value);
};

window.swapSpeaker = (index) => {
    const line = podcastScript[index];
    line.speaker = line.speaker.toLowerCase() === 'mark' ? 'Sarah' : 'Mark';
    renderScriptLines();
};

window.deleteScriptLine = (index) => {
    podcastScript.splice(index, 1);
    renderScriptLines();
};

window.goToVoiceSetup = () => {
    navigateToStep(4);
    document.getElementById('btn-to-step-5').setAttribute('disabled', 'true');
};

// --- STAGE 4: Voice Config & TTS Generation ---

async function requestTTS(text, voiceA, voiceB, activeSpeaker) {
    const defaultVoice = activeSpeaker === 'Mark' ? voiceA : voiceB;
    
    const response = await fetch('https://openrouter.ai/api/v1/audio/speech', {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${openRouterKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': 'https://github.com/Antigravity',
            'X-Title': 'Podcast Generator'
        },
        body: JSON.stringify({
            model: 'google/gemini-3.1-flash-tts-preview',
            input: text,
            voice: defaultVoice,
            response_format: 'pcm',
            speechConfig: {
                multiSpeakerVoiceConfig: {
                    speakerVoiceConfigs: [
                        {
                            speaker: 'Mark', 
                            voiceConfig: { prebuiltVoiceConfig: { voiceName: voiceA } }
                        },
                        {
                            speaker: 'Sarah', 
                            voiceConfig: { prebuiltVoiceConfig: { voiceName: voiceB } }
                        }
                    ]
                }
            }
        })
    });

    if (!response.ok) {
        const errText = await response.text();
        throw new Error(`TTS API Call failed with status ${response.status}: ${errText}`);
    }

    const arrayBuffer = await response.arrayBuffer();
    return new Uint8Array(arrayBuffer);
}

window.testVoice = async (hostId) => {
    const voiceA = document.getElementById('host-a-voice-select').value;
    const voiceB = document.getElementById('host-b-voice-select').value;
    
    const isHostA = hostId === 'host-a';
    const speaker = isHostA ? 'Mark' : 'Sarah';
    const sampleText = isHostA 
        ? "Hey everyone, Mark here. Let's look at this awesome project walkthrough." 
        : "Hi there, I am Sarah! I can't wait to discuss how the UX works.";

    const btn = event.target;
    const originalText = btn.textContent;
    btn.textContent = '🔊 Generating...';
    btn.setAttribute('disabled', 'true');

    try {
        const pcmBytes = await requestTTS(sampleText, voiceA, voiceB, speaker);
        const wavBlob = pcmToWav(pcmBytes);
        
        const audioUrl = URL.createObjectURL(wavBlob);
        const audio = new Audio(audioUrl);
        audio.play();
    } catch (e) {
        console.error("Voice test error:", e);
        alert('Voice test failed: ' + e.message);
    } finally {
        btn.textContent = originalText;
        btn.removeAttribute('disabled');
    }
};

function formatTimestamp(ts) {
    if (ts === undefined || ts === null || ts === "") return "00:00";
    if (typeof ts === 'number') {
        const m = Math.floor(ts / 60);
        const s = Math.floor(ts % 60);
        return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }
    const str = String(ts).trim();
    if (str.includes(':')) {
        const parts = str.split(':');
        const m = parseInt(parts[0], 10) || 0;
        const s = parseInt(parts[1], 10) || 0;
        return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }
    const sec = parseFloat(str) || 0;
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function parseTimestamp(tsStr) {
    if (!tsStr) return 0;
    const parts = String(tsStr).trim().split(':');
    if (parts.length === 1) return parseFloat(parts[0]) || 0;
    const minutes = parseInt(parts[0], 10) || 0;
    const seconds = parseFloat(parts[1]) || 0;
    return (minutes * 60) + seconds;
}

function estimateSpeechDuration(text) {
    if (!text) return 2.5;
    const words = text.trim().split(/\s+/).filter(w => w.length > 0).length;
    return Math.max(2.5, Math.ceil((words / 2.5) * 10) / 10);
}

function calculateScriptTimestamps() {
    if (!podcastScript || podcastScript.length === 0) return;

    let currentTime = 0;
    
    podcastScript.forEach((line, idx) => {
        if (idx === 0) {
            currentTime = 0;
            line.timestamp = formatTimestamp(0);
        } else {
            const prevLine = podcastScript[idx - 1];
            const prevDuration = estimateSpeechDuration(prevLine.text);
            const minNextTime = currentTime + prevDuration;
            
            let visualTime = 0;
            if (transcriptData && transcriptData.length > 0) {
                const trIdx = Math.min(idx, transcriptData.length - 1);
                visualTime = parseTimestamp(transcriptData[trIdx].timestamp);
            }
            
            currentTime = Math.max(minNextTime, visualTime);
            line.timestamp = formatTimestamp(currentTime);
        }
    });
}

window.generatePodcastAudio = async () => {
    const voiceA = document.getElementById('host-a-voice-select').value;
    const voiceB = document.getElementById('host-b-voice-select').value;

    const loadingOverlay = document.getElementById('loading-step-4');
    const progressBar = document.getElementById('progress-bar-step-4');
    const progressText = document.getElementById('progress-text-step-4');

    if (loadingOverlay) loadingOverlay.classList.add('active');
    if (progressBar) progressBar.style.width = '0%';
    
    try {
        const totalLines = podcastScript.length;
        const pcmChunks = [];
        let accumulatedTime = 0;

        for (let i = 0; i < totalLines; i++) {
            const line = podcastScript[i];
            if (progressText) progressText.textContent = `Rendering line ${i + 1} of ${totalLines}: "${line.text.substring(0, 40)}..."`;
            if (progressBar) progressBar.style.width = `${((i) / totalLines) * 100}%`;

            const pcmBytes = await requestTTS(line.text, voiceA, voiceB, line.speaker);
            
            const duration = pcmBytes.length / 48000;
            line.duration = duration;
            
            const targetTime = parseTimestamp(line.timestamp);
            if (targetTime > accumulatedTime) {
                const silenceDuration = targetTime - accumulatedTime;
                const silenceBytesLength = Math.round(silenceDuration * 48000);
                const alignedSilenceBytesLength = silenceBytesLength % 2 === 0 ? silenceBytesLength : silenceBytesLength + 1;
                const silenceBuffer = new Uint8Array(alignedSilenceBytesLength);
                
                pcmChunks.push(silenceBuffer);
                line.playTime = targetTime;
                accumulatedTime = targetTime + duration;
            } else {
                line.playTime = accumulatedTime;
                accumulatedTime += duration;
            }
            
            pcmChunks.push(pcmBytes);
            await new Promise(res => setTimeout(res, 1200));
        }

        let combinedPcmLength = 0;
        for (const chunk of pcmChunks) {
            combinedPcmLength += chunk.length;
        }

        const combinedPcm = new Uint8Array(combinedPcmLength);
        let offset = 0;
        for (const chunk of pcmChunks) {
            combinedPcm.set(chunk, offset);
            offset += chunk.length;
        }

        generatedAudioBlob = pcmToWav(combinedPcm);
        
        const player = document.getElementById('podcast-audio-player');
        player.src = URL.createObjectURL(generatedAudioBlob);
        document.getElementById('podcast-audio-preview-section').style.display = 'block';

        if (progressBar) progressBar.style.width = '100%';
        if (progressText) progressText.textContent = 'Audio rendering complete!';
        setTimeout(() => {
            if (loadingOverlay) loadingOverlay.classList.remove('active');
            const btn5 = document.getElementById('btn-to-step-5');
            if (btn5) btn5.removeAttribute('disabled');
        }, 800);

    } catch (e) {
        console.error("Audio generation error:", e);
        alert('Audio generation failed: ' + e.message);
        if (loadingOverlay) loadingOverlay.classList.remove('active');
    }
};

function pcmToWav(pcmBuffer, sampleRate = 24000, numChannels = 1, sampleWidth = 2) {
    const buffer = new ArrayBuffer(44 + pcmBuffer.length);
    const view = new DataView(buffer);
    
    writeString(view, 0, 'RIFF');
    view.setUint32(4, 36 + pcmBuffer.length, true);
    writeString(view, 8, 'WAVE');
    writeString(view, 12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * numChannels * sampleWidth, true);
    view.setUint16(32, numChannels * sampleWidth, true);
    view.setUint16(34, sampleWidth * 8, true);
    writeString(view, 36, 'data');
    view.setUint32(40, pcmBuffer.length, true);
    
    const pcmView = new Uint8Array(buffer, 44);
    pcmView.set(pcmBuffer);
    
    return new Blob([buffer], { type: 'audio/wav' });
}

function writeString(view, offset, string) {
    for (let i = 0; i < string.length; i++) {
        view.setUint8(offset + i, string.charCodeAt(i));
    }
}

// --- STAGE 5: Synchronized Player & MediaRecorder Walkthrough Capture ---

let mediaRecorderInstance = null;
let recordedChunks = [];
let audioCtx = null;
let audioSource = null;
let audioDestination = null;
let isSyncing = false;

window.goToMergeStep = async () => {
    navigateToStep(5);
    
    const video = document.getElementById('sync-video-player');
    const audio = document.getElementById('sync-audio-player');
    
    isSyncing = false;
    
    if (uploadedVideoUrl) {
        video.src = uploadedVideoUrl;
    }
    
    if (generatedAudioBlob) {
        const audioUrl = URL.createObjectURL(generatedAudioBlob);
        audio.src = audioUrl;
        document.getElementById('btn-download-audio-fallback').href = audioUrl;
    }
    
    video.onerror = () => {
        console.error("Video element error:", video.error);
        const code = video.error ? video.error.code : 'unknown';
        const msg = video.error ? video.error.message : 'Failed to load video element';
        alert(`Video player error (Code ${code}): ${msg}`);
    };

    audio.onerror = () => {
        console.error("Audio element error:", audio.error);
        const code = audio.error ? audio.error.code : 'unknown';
        const msg = audio.error ? audio.error.message : 'Failed to load audio element';
        alert(`Audio player error (Code ${code}): ${msg}`);
    };

    video.onplay = () => {
        if (!isSyncing) {
            isSyncing = true;
            audio.play().catch(e => {
                console.warn("Audio play rejected:", e);
            }).finally(() => {
                isSyncing = false;
            });
        }
    };
    
    video.onpause = () => {
        if (!isSyncing) {
            isSyncing = true;
            audio.pause();
            isSyncing = false;
        }
    };
    
    video.onseeking = () => {
        if (!isSyncing) {
            isSyncing = true;
            audio.currentTime = video.currentTime;
            isSyncing = false;
        }
    };
    
    video.onseeked = () => {
        if (!isSyncing) {
            isSyncing = true;
            audio.currentTime = video.currentTime;
            isSyncing = false;
        }
    };
    
    video.onratechange = () => {
        audio.playbackRate = video.playbackRate;
    };

    video.controls = true;
    
    document.getElementById('recorded-output-container').style.display = 'none';
    document.getElementById('btn-record-walkthrough').style.display = 'inline-block';
    document.getElementById('btn-stop-recording').style.display = 'none';
    document.getElementById('recording-status-text').style.display = 'none';
};

window.startWalkthroughRecording = async () => {
    const video = document.getElementById('sync-video-player');
    const audio = document.getElementById('sync-audio-player');
    
    video.currentTime = 0;
    audio.currentTime = 0;
    
    try {
        let videoStream;
        if (video.captureStream) {
            videoStream = video.captureStream();
        } else if (video.mozCaptureStream) {
            videoStream = video.mozCaptureStream();
        } else {
            throw new Error("Your browser does not support capturing media streams from video elements.");
        }
        
        if (!audioCtx) {
            audioCtx = new (window.AudioContext || window.webkitAudioContext)();
            audioSource = audioCtx.createMediaElementSource(audio);
            audioDestination = audioCtx.createMediaStreamDestination();
            audioSource.connect(audioDestination);
            audioSource.connect(audioCtx.destination);
        }
        
        const audioStream = audioDestination.stream;
        
        const mixedStream = new MediaStream([
            ...videoStream.getVideoTracks(),
            ...audioStream.getAudioTracks()
        ]);
        
        let mimeType = 'video/webm;codecs=vp9,opus';
        if (!MediaRecorder.isTypeSupported(mimeType)) {
            mimeType = 'video/webm;codecs=vp8,opus';
        }
        if (!MediaRecorder.isTypeSupported(mimeType)) {
            mimeType = 'video/webm';
        }
        if (!MediaRecorder.isTypeSupported(mimeType)) {
            mimeType = 'video/mp4';
        }
        
        recordedChunks = [];
        mediaRecorderInstance = new MediaRecorder(mixedStream, { mimeType });
        
        mediaRecorderInstance.onerror = (e) => {
            console.error("MediaRecorder Error:", e);
            alert("Walkthrough recorder error: " + (e.error ? e.error.message : "MediaRecorder failed"));
        };

        mediaRecorderInstance.ondataavailable = (e) => {
            if (e.data && e.data.size > 0) {
                recordedChunks.push(e.data);
            }
        };
        
        mediaRecorderInstance.onstop = () => {
            const recordedBlob = new Blob(recordedChunks, { type: mimeType });
            const recordedUrl = URL.createObjectURL(recordedBlob);
            
            const previewPlayer = document.getElementById('recorded-video-player');
            previewPlayer.src = recordedUrl;
            
            const downloadBtn = document.getElementById('btn-download-recorded-video');
            downloadBtn.href = recordedUrl;
            const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
            downloadBtn.download = `screencast_podcast_walkthrough.${ext}`;
            
            document.getElementById('recorded-output-container').style.display = 'block';
        };
        
        mediaRecorderInstance.start();
        await video.play();
        
        document.getElementById('btn-record-walkthrough').style.display = 'none';
        document.getElementById('btn-stop-recording').style.display = 'inline-block';
        document.getElementById('recording-status-text').style.display = 'inline-block';
        
        video.onended = () => {
            window.stopWalkthroughRecording();
        };
        
    } catch (e) {
        console.error("Recording initialization failed:", e);
        alert("Failed to start walkthrough recording: " + e.message);
    }
};

window.stopWalkthroughRecording = () => {
    const video = document.getElementById('sync-video-player');
    const audio = document.getElementById('sync-audio-player');
    
    if (mediaRecorderInstance && mediaRecorderInstance.state !== 'inactive') {
        mediaRecorderInstance.stop();
    }
    
    video.pause();
    audio.pause();
    video.onended = null;
    
    document.getElementById('btn-record-walkthrough').style.display = 'inline-block';
    document.getElementById('btn-stop-recording').style.display = 'none';
    document.getElementById('recording-status-text').style.display = 'none';
};

window.restartWorkflow = () => {
    uploadedVideoFile = null;
    uploadedReadmeContent = "";
    extractedFrames = [];
    transcriptData = [];
    podcastScript = [];
    generatedAudioBlob = null;
    if (uploadedVideoUrl) {
        URL.revokeObjectURL(uploadedVideoUrl);
        uploadedVideoUrl = null;
    }

    const video = document.getElementById('sync-video-player');
    const audio = document.getElementById('sync-audio-player');
    if (video) {
        video.pause();
        video.src = "";
        video.load();
    }
    if (audio) {
        audio.pause();
        audio.src = "";
        audio.load();
    }
    if (mediaRecorderInstance && mediaRecorderInstance.state !== 'inactive') {
        mediaRecorderInstance.stop();
    }
    mediaRecorderInstance = null;
    recordedChunks = [];
    
    document.getElementById('video-file-list').innerHTML = '';
    document.getElementById('readme-file-list').innerHTML = '';
    document.getElementById('podcast-audio-preview-section').style.display = 'none';
    if (document.getElementById('video-merge-success')) {
        document.getElementById('video-merge-success').style.display = 'none';
    }
    document.getElementById('recorded-output-container').style.display = 'none';
    document.getElementById('ffmpeg-fallback-panel').style.display = 'none';

    for (let i = 2; i <= 5; i++) {
        const tab = document.getElementById(`tab-step-${i}`);
        tab.setAttribute('disabled', 'true');
        tab.classList.remove('completed');
    }
    
    navigateToStep(1);
    updateStep1NavigationState();
};
