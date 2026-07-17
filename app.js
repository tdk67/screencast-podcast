import { FFmpeg } from 'https://unpkg.com/@ffmpeg/ffmpeg@0.12.7/dist/esm/index.js';
import { fetchFile } from 'https://unpkg.com/@ffmpeg/util@0.12.1/dist/esm/index.js';

// IndexedDB Helper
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

// Global state
const store = new KeyStore();
let openRouterKey = null;
let currentStep = 1;

let uploadedVideoFile = null;
let uploadedReadmeContent = "";
let uploadedVideoUrl = null;
let extractedFrames = []; // [{ timestamp, dataUrl }]

let transcriptData = []; // [{ timestamp, action, inputs, response }]
let podcastScript = []; // [{ speaker, text }]
let generatedAudioBlob = null;
let ffmpegInstance = null;

// Initialize app
window.addEventListener('DOMContentLoaded', async () => {
    await store.init();
    openRouterKey = await store.getKey('openrouter_key');
    updateApiBadge();

    // Setup drag and drop listeners
    setupDropzone('video-dropzone', 'video-input');
    setupDropzone('readme-dropzone', 'readme-input');
    setupDropzone('audio-dropzone', 'audio-input');
    
    // Check if key exists and validate
    if (openRouterKey) {
        validateKeyQuiet(openRouterKey);
    } else {
        openKeyModal();
    }
});

// Dropzone configuration helpers
function setupDropzone(dropzoneId, inputId) {
    const dropzone = document.getElementById(dropzoneId);
    const input = document.getElementById(inputId);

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

// Handle File Selection
window.handleFileSelect = async (input, type) => {
    const file = input.files[0];
    if (!file) return;

    if (type === 'video') {
        uploadedVideoFile = file;
        showFileItem('video-file-list', file.name, file.size, () => {
            uploadedVideoFile = null;
            document.getElementById('video-file-list').innerHTML = '';
            checkInputsAndToggleNextBtn();
        });
    } else if (type === 'readme') {
        const reader = new FileReader();
        reader.onload = (e) => {
            uploadedReadmeContent = e.target.result;
            checkInputsAndToggleNextBtn();
        };
        reader.readAsText(file);
        
        showFileItem('readme-file-list', file.name, file.size, () => {
            uploadedReadmeContent = "";
            document.getElementById('readme-file-list').innerHTML = '';
            checkInputsAndToggleNextBtn();
        });
    } else if (type === 'audio') {
        generatedAudioBlob = file;
        showFileItem('audio-file-list', file.name, file.size, () => {
            generatedAudioBlob = null;
            document.getElementById('audio-file-list').innerHTML = '';
            checkInputsAndToggleNextBtn();
        });
    }

    checkInputsAndToggleNextBtn();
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

function checkInputsAndToggleNextBtn() {
    const nextBtn = document.getElementById('btn-to-step-2');
    if (uploadedVideoFile && uploadedReadmeContent && openRouterKey) {
        nextBtn.removeAttribute('disabled');
    } else {
        nextBtn.setAttribute('disabled', 'true');
    }

    const skipBtn = document.getElementById('btn-skip-to-merge');
    if (uploadedVideoFile && generatedAudioBlob) {
        skipBtn.style.display = 'inline-block';
    } else {
        skipBtn.style.display = 'none';
    }
}

window.skipToMergeStep = () => {
    const tab5 = document.getElementById('tab-step-5');
    tab5.removeAttribute('disabled');
    goToMergeStep();
};

// API Key Modal Management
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
            checkInputsAndToggleNextBtn();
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

async function validateKeyQuiet(key) {
    const isValid = await validateOpenRouterKey(key);
    if (!isValid) {
        openKeyModal();
        const errorMsg = document.getElementById('key-error-msg');
        errorMsg.textContent = 'Stored API Key is invalid. Please update it.';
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

// Wizard navigation
window.navigateToStep = (stepNumber) => {
    // Hide active step card
    document.getElementById(`step-card-${currentStep}`).classList.remove('active');
    document.getElementById(`tab-step-${currentStep}`).classList.remove('active');
    
    // Set active tab status
    document.getElementById(`tab-step-${currentStep}`).classList.add('completed');

    // Show new step card
    currentStep = stepNumber;
    document.getElementById(`step-card-${currentStep}`).classList.add('active');
    document.getElementById(`tab-step-${currentStep}`).classList.add('active');
    document.getElementById(`tab-step-${currentStep}`).removeAttribute('disabled');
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
            // Extract frames locally using off-screen video
            extractedFrames = await extractVideoFrames(uploadedVideoFile, (progress) => {
                progressBar.style.width = `${progress * 50}%`;
                progressText.textContent = `Extracting video frames: ${Math.round(progress * 100)}%`;
            });
        }

        progressText.textContent = 'Calling OpenRouter to analyze UI actions...';
        progressBar.style.width = '70%';

        // Call Gemini Multimodal analysis
        const transcriptText = await callOpenRouterVideoAnalysis(extractedFrames, uploadedReadmeContent);
        
        // Parse and populate table
        transcriptData = JSON.parse(transcriptText);
        renderTranscriptTable();

        progressBar.style.width = '100%';
        progressText.textContent = 'Analysis complete!';
        setTimeout(() => loadingOverlay.classList.remove('active'), 500);

    } catch (e) {
        console.error(e);
        progressText.textContent = 'Error: ' + e.message;
        progressBar.style.width = '0%';
        alert('Video analysis failed: ' + e.message);
        loadingOverlay.classList.remove('active');
        navigateToStep(1);
    }
};

// Canvas Video Frame Extractor
async function extractVideoFrames(file, onProgress) {
    return new Promise((resolve, reject) => {
        const video = document.createElement('video');
        if (uploadedVideoUrl) {
            URL.revokeObjectURL(uploadedVideoUrl);
        }
        uploadedVideoUrl = URL.createObjectURL(file);
        video.src = uploadedVideoUrl;
        video.muted = true;
        video.playsInline = true;

        video.onloadedmetadata = async () => {
            const duration = video.duration;
            // Frame step: select sample rate to get ~10-15 frames max
            const step = Math.max(2, Math.floor(duration / 12));
            const frames = [];
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');

            // Downscale to 640px wide to save tokens and keep requests fast
            const scale = Math.min(1, 640 / video.videoWidth);
            canvas.width = video.videoWidth * scale;
            canvas.height = video.videoHeight * scale;

            for (let time = 0; time < duration; time += step) {
                video.currentTime = time;
                await new Promise((res) => video.onseeked = res);
                
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                const dataUrl = canvas.toDataURL('image/jpeg', 0.6); // compressed JPEG
                
                // Format timestamp as MM:SS
                const minutes = Math.floor(time / 60);
                const seconds = Math.floor(time % 60);
                const timestampStr = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;

                frames.push({ timestamp: timestampStr, dataUrl });
                onProgress(time / duration);
            }

            resolve(frames);
        };

        video.onerror = (e) => reject(new Error('Failed to load video file.'));
    });
}

// Multimodal OpenRouter API Call
async function callOpenRouterVideoAnalysis(frames, readme) {
    // Interleave text timestamps and image data in the content array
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

    // Append each frame's timestamp label followed by its image URL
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

    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${openRouterKey}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            model: 'google/gemini-2.5-flash',
            messages: [
                {
                    role: 'user',
                    content: contentArray
                }
            ],
            response_format: { type: 'json_object' }
        })
    });

    if (!response.ok) {
        const errText = await response.text();
        throw new Error(`OpenRouter API failed with status ${response.status}: ${errText}`);
    }

    const data = await response.json();
    let text = data.choices[0].message.content.trim();
    
    // Clean up potential markdown formatting if JSON mode was ignored
    if (text.startsWith('```json')) text = text.substring(7, text.length - 3);
    else if (text.startsWith('```')) text = text.substring(3, text.length - 3);
    
    return text.trim();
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
}

window.updateTranscriptRow = (index, field, value) => {
    transcriptData[index][field] = value;
};

// --- STAGE 3: Podcast Script Generation ---
window.generatePodcastScript = async (forceRegenerate = false) => {
    navigateToStep(3);
    const loadingOverlay = document.getElementById('loading-step-3');
    const loadingText = loadingOverlay.querySelector('.progress-text') || loadingOverlay.querySelector('span:last-of-type');
    
    loadingOverlay.classList.add('active');
    if (loadingText) loadingText.textContent = "Drafting podcast script...";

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

**CRITICAL INSTRUCTION**: Do NOT include any timestamps or explicit time references (such as "at 0:24", "at 1:12", "at the 2-minute mark", etc.) in the dialogue. Instead, describe the progression of events naturally using transitions (e.g. "now we see...", "next, they check...", "after clicking that...", "finally...").

Provide the script as a raw JSON object containing an array of dialogue turns. Format:
{
  "dialogue": [
    { "speaker": "Mark", "text": "Wow Sarah, this project dashboard looks clean!" },
    { "speaker": "Sarah", "text": "It does! I notice at the start that we are clicking on..." }
  ]
}

Provide ONLY the raw valid JSON. Do not include markdown code block formatting (like \`\`\`json) or conversational text outside the JSON.`;

            const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${openRouterKey}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    model: 'google/gemini-2.5-flash',
                    messages: [{ role: 'user', content: prompt }],
                    response_format: { type: 'json_object' }
                })
            });

            if (!response.ok) {
                const errText = await response.text();
                throw new Error(`OpenRouter Script generation failed: ${errText}`);
            }

            const data = await response.json();
            let text = data.choices[0].message.content.trim();
            
            if (text.startsWith('```json')) text = text.substring(7, text.length - 3);
            else if (text.startsWith('```')) text = text.substring(3, text.length - 3);

            const parsed = JSON.parse(text.trim());
            podcastScript = parsed.dialogue;
        }

        renderScriptLines();
        
        // Auto-run QA Validation
        await runScriptQAAndDisplay();
        
        loadingOverlay.classList.remove('active');

    } catch (e) {
        console.error(e);
        alert('Script generation failed: ' + e.message);
        loadingOverlay.classList.remove('active');
        navigateToStep(2);
    }
};

// QA Audit Call
async function runScriptQAAndDisplay() {
    const loadingOverlay = document.getElementById('loading-step-3');
    const loadingText = loadingOverlay.querySelector('.progress-text') || loadingOverlay.querySelector('span:last-of-type');
    if (loadingText) loadingText.textContent = "Running AI QA Validation check...";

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

        const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${openRouterKey}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                model: 'google/gemini-2.5-flash',
                messages: [{ role: 'user', content: qaPrompt }],
                response_format: { type: 'json_object' }
            })
        });

        if (!response.ok) {
            console.warn("QA Audit call failed, skipping display.");
            return;
        }

        const data = await response.json();
        let text = data.choices[0].message.content.trim();
        if (text.startsWith('```json')) text = text.substring(7, text.length - 3);
        else if (text.startsWith('```')) text = text.substring(3, text.length - 3);

        const audit = JSON.parse(text.trim());

        // Update scores in UI
        document.getElementById('qa-accuracy-score').textContent = `${audit.accuracyScore}/100`;
        document.getElementById('qa-readme-score').textContent = `${audit.readmeScore}/100`;
        document.getElementById('qa-banter-score').textContent = `${audit.banterScore}/100`;

        // Update checklist
        updateChecklistItem('chk-video-accuracy', audit.checklist.discussesVideo, 'Discusses video actions sequentially');
        updateChecklistItem('chk-readme-alignment', audit.checklist.explainsReadme, 'Explains details from README');
        updateChecklistItem('chk-natural-banter', audit.checklist.naturalBanter, 'Natural engaging dialogue');
        updateChecklistItem('chk-no-timestamps', audit.checklist.noTimestamps, 'Free of explicit timestamp references');

        // Update feedback
        document.getElementById('qa-feedback-text').textContent = audit.feedback;

        // Show section
        document.getElementById('qa-report-section').style.display = 'block';

    } catch (e) {
        console.error("Failed to run QA check", e);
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

// Script auto-refinement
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

Rewrite the dialogue script between Mark and Sarah. Ensure:
- It addresses all points raised in the QA Audit Feedback.
- It describes the video actions in order.
- It explains key project details from the README.
- It is highly engaging, witty, and conversational.
- **CRITICAL**: Do NOT include any timestamps or explicit time references (like "at 0:24", "at 1:12", "at the 20-second mark", etc.) in the dialogue. Instead, describe the progression of events naturally.

Provide the script as a raw JSON object containing an array of dialogue turns:
{
  "dialogue": [
    { "speaker": "Mark", "text": "..." },
    { "speaker": "Sarah", "text": "..." }
  ]
}

Provide ONLY the raw valid JSON. Do not include markdown code block formatting or extra text.`;

        const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${openRouterKey}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                model: 'google/gemini-2.5-flash',
                messages: [{ role: 'user', content: refinePrompt }],
                response_format: { type: 'json_object' }
            })
        });

        if (!response.ok) {
            const errText = await response.text();
            throw new Error(`OpenRouter refinement failed: ${errText}`);
        }

        const data = await response.json();
        let text = data.choices[0].message.content.trim();
        if (text.startsWith('```json')) text = text.substring(7, text.length - 3);
        else if (text.startsWith('```')) text = text.substring(3, text.length - 3);

        const parsed = JSON.parse(text.trim());
        podcastScript = parsed.dialogue;

        renderScriptLines();
        
        // Re-run QA Validation to audit the refined script
        await runScriptQAAndDisplay();
        
        loadingOverlay.classList.remove('active');

    } catch (e) {
        console.error(e);
        alert('Script refinement failed: ' + e.message);
        loadingOverlay.classList.remove('active');
    }
};

function renderScriptLines() {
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

// TTS Audio Helper (Pulls binary stream and wraps in WAV)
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

// Test individual voice configuration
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
        console.error(e);
        alert('Voice test failed: ' + e.message);
    } finally {
        btn.textContent = originalText;
        btn.removeAttribute('disabled');
    }
};

// Synthesize fully concatenated WAV podcast
window.generatePodcastAudio = async () => {
    const voiceA = document.getElementById('host-a-voice-select').value;
    const voiceB = document.getElementById('host-b-voice-select').value;

    const loadingOverlay = document.getElementById('loading-step-4');
    const progressBar = document.getElementById('progress-bar-step-4');
    const progressText = document.getElementById('progress-text-step-4');

    loadingOverlay.classList.add('active');
    progressBar.style.width = '0%';
    
    try {
        const totalLines = podcastScript.length;
        let combinedPcmLength = 0;
        const pcmChunks = [];

        for (let i = 0; i < totalLines; i++) {
            const line = podcastScript[i];
            progressText.textContent = `Rendering line ${i + 1} of ${totalLines}: "${line.text.substring(0, 40)}..."`;
            progressBar.style.width = `${((i) / totalLines) * 100}%`;

            // Call OpenRouter line by line
            const pcmBytes = await requestTTS(line.text, voiceA, voiceB, line.speaker);
            pcmChunks.push(pcmBytes);
            combinedPcmLength += pcmBytes.length;

            // Wait 1.2 seconds to prevent aggressive rate limits on OpenRouter
            await new Promise(res => setTimeout(res, 1200));
        }

        // Concatenate PCM buffers
        const combinedPcm = new Uint8Array(combinedPcmLength);
        let offset = 0;
        for (const chunk of pcmChunks) {
            combinedPcm.set(chunk, offset);
            offset += chunk.length;
        }

        // Convert PCM into a standard playable WAV file
        generatedAudioBlob = pcmToWav(combinedPcm);
        
        // Populate preview player
        const player = document.getElementById('podcast-audio-player');
        player.src = URL.createObjectURL(generatedAudioBlob);
        document.getElementById('podcast-audio-preview-section').style.display = 'block';

        progressBar.style.width = '100%';
        progressText.textContent = 'Audio rendering complete!';
        setTimeout(() => {
            loadingOverlay.classList.remove('active');
            document.getElementById('btn-to-step-5').removeAttribute('disabled');
        }, 800);

    } catch (e) {
        console.error(e);
        alert('Audio generation failed: ' + e.message);
        loadingOverlay.classList.remove('active');
    }
};

// PCM to WAV helper
function pcmToWav(pcmBuffer, sampleRate = 24000, numChannels = 1, sampleWidth = 2) {
    const buffer = new ArrayBuffer(44 + pcmBuffer.length);
    const view = new DataView(buffer);
    
    writeString(view, 0, 'RIFF');
    view.setUint32(4, 36 + pcmBuffer.length, true);
    writeString(view, 8, 'WAVE');
    writeString(view, 12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // raw PCM format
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


// --- STAGE 5: WebAssembly FFmpeg Muxing ---
// --- STAGE 5: Synchronized Player & MediaRecorder Walkthrough Capture ---
let mediaRecorderInstance = null;
let recordedChunks = [];
let audioCtx = null;
let audioSource = null;
let audioDestination = null;

window.goToMergeStep = async () => {
    navigateToStep(5);
    
    const video = document.getElementById('sync-video-player');
    const audio = document.getElementById('sync-audio-player');
    
    // Set up source URLs
    if (uploadedVideoUrl) {
        video.src = uploadedVideoUrl;
    }
    
    const audioUrl = URL.createObjectURL(generatedAudioBlob);
    audio.src = audioUrl;
    
    // Set backup download link
    document.getElementById('btn-download-audio-fallback').href = audioUrl;
    
    // Synchronize play, pause, seek, and rate changes
    video.onplay = () => audio.play();
    video.onpause = () => audio.pause();
    video.onseeking = () => {
        audio.currentTime = video.currentTime;
    };
    video.onseeked = () => {
        audio.currentTime = video.currentTime;
    };
    video.onratechange = () => {
        audio.playbackRate = video.playbackRate;
    };

    // Make sure we have controls
    video.controls = true;
    
    // Reset display
    document.getElementById('recorded-output-container').style.display = 'none';
    document.getElementById('btn-record-walkthrough').style.display = 'inline-block';
    document.getElementById('btn-stop-recording').style.display = 'none';
    document.getElementById('recording-status-text').style.display = 'none';
};

window.startWalkthroughRecording = async () => {
    const video = document.getElementById('sync-video-player');
    const audio = document.getElementById('sync-audio-player');
    
    // Reset timeline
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
        
        // Initialize Web Audio mixing for the speech track
        if (!audioCtx) {
            audioCtx = new (window.AudioContext || window.webkitAudioContext)();
            audioSource = audioCtx.createMediaElementSource(audio);
            audioDestination = audioCtx.createMediaStreamDestination();
            audioSource.connect(audioDestination);
            audioSource.connect(audioCtx.destination); // feed sound to speakers so user can hear it
        }
        
        const audioStream = audioDestination.stream;
        
        // Merge video frames and speech track
        const mixedStream = new MediaStream([
            ...videoStream.getVideoTracks(),
            ...audioStream.getAudioTracks()
        ]);
        
        // Choose best supported format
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
        
        // Start recording and synchronized playback
        mediaRecorderInstance.start();
        await video.play();
        
        // Show status
        document.getElementById('btn-record-walkthrough').style.display = 'none';
        document.getElementById('btn-stop-recording').style.display = 'inline-block';
        document.getElementById('recording-status-text').style.display = 'inline-block';
        
        // Auto-stop when video reaches the end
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
    
    // Toggle UI elements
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

    // Reset synchronized player and audio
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
    
    // Clear list items
    document.getElementById('video-file-list').innerHTML = '';
    document.getElementById('readme-file-list').innerHTML = '';
    document.getElementById('podcast-audio-preview-section').style.display = 'none';
    if (document.getElementById('video-merge-success')) {
        document.getElementById('video-merge-success').style.display = 'none';
    }
    document.getElementById('recorded-output-container').style.display = 'none';
    document.getElementById('ffmpeg-fallback-panel').style.display = 'none';

    // Disable all steps except 1
    for (let i = 2; i <= 5; i++) {
        const tab = document.getElementById(`tab-step-${i}`);
        tab.setAttribute('disabled', 'true');
        tab.classList.remove('completed');
    }
    
    navigateToStep(1);
    checkInputsAndToggleNextBtn();
};
