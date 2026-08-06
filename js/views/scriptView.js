import { stateStore } from '../models/stateStore.js';
import {
    formatTimestamp,
    calculateScriptTimestamps
} from '../models/audioService.js';

export function renderScriptLines() {
    const container = document.getElementById('script-lines-container');
    if (!container) return;

    const { podcastScript } = stateStore.getState();
    calculateScriptTimestamps(podcastScript);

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
                        <input type="text" class="timestamp-input" data-index="${index}" style="width: 54px; min-width: 54px; border: none; background: transparent; font-family: monospace; font-size: 0.85rem; color: var(--color-ink); text-align: center; outline: none; padding: 0;" value="${formatTimestamp(line.timestamp)}">
                    </div>
                    <div class="line-actions">
                        <button class="action-icon-btn btn-swap" data-index="${index}">🔄 Swap Speaker</button>
                        <button class="action-icon-btn btn-delete" style="color: #D32F2F;" data-index="${index}">🗑️ Delete</button>
                    </div>
                </div>
                <textarea data-index="${index}">${line.text}</textarea>
            </div>
        `;
        container.appendChild(lineDiv);
    });

    // Event Bindings for Dialogue Cards
    container.querySelectorAll('textarea').forEach(textarea => {
        textarea.addEventListener('change', (e) => {
            const idx = parseInt(e.target.dataset.index, 10);
            const script = [...stateStore.getState().podcastScript];
            script[idx].text = e.target.value;
            stateStore.setState({ podcastScript: script });
        });
    });

    container.querySelectorAll('.timestamp-input').forEach(input => {
        input.addEventListener('change', (e) => {
            const idx = parseInt(e.target.dataset.index, 10);
            const script = [...stateStore.getState().podcastScript];
            script[idx].timestamp = formatTimestamp(e.target.value);
            stateStore.setState({ podcastScript: script });
        });
    });

    container.querySelectorAll('.btn-swap').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const idx = parseInt(e.target.dataset.index, 10);
            const script = [...stateStore.getState().podcastScript];
            script[idx].speaker = script[idx].speaker.toLowerCase() === 'mark' ? 'Sarah' : 'Mark';
            stateStore.setState({ podcastScript: script });
            renderScriptLines();
        });
    });

    container.querySelectorAll('.btn-delete').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const idx = parseInt(e.target.dataset.index, 10);
            const script = [...stateStore.getState().podcastScript];
            script.splice(idx, 1);
            stateStore.setState({ podcastScript: script });
            renderScriptLines();
        });
    });
}

export function renderQaReport(audit) {
    stateStore.setState({ qaReport: audit });

    const accuracyEl = document.getElementById('qa-accuracy-score');
    const readmeEl = document.getElementById('qa-readme-score');
    const banterEl = document.getElementById('qa-banter-score');
    const feedbackEl = document.getElementById('qa-feedback-text');
    const section = document.getElementById('qa-report-section');

    if (accuracyEl) accuracyEl.textContent = `${audit.accuracyScore}/100`;
    if (readmeEl) readmeEl.textContent = `${audit.readmeScore}/100`;
    if (banterEl) banterEl.textContent = `${audit.banterScore}/100`;

    updateChecklistItem('chk-video-accuracy',  audit.checklist.discussesVideo, 'Discusses video actions sequentially');
    updateChecklistItem('chk-readme-alignment', audit.checklist.explainsReadme,  'Explains details from README');
    updateChecklistItem('chk-natural-banter',   audit.checklist.naturalBanter,   'Natural engaging dialogue');
    updateChecklistItem('chk-no-timestamps',    audit.checklist.noTimestamps,    'Free of explicit timestamp references');
    updateChecklistItem('chk-good-pacing',      audit.checklist.goodPacing,      'Good pacing across entire video duration');

    if (feedbackEl) feedbackEl.textContent = audit.feedback;
    if (section) section.style.display = 'block';
}

function updateChecklistItem(id, success, text) {
    const li = document.getElementById(id);
    if (!li) return;
    if (success) {
        li.innerHTML = `✅ <span style="color: #2E7D32;">${text}</span>`;
    } else {
        li.innerHTML = `❌ <span style="color: #C62828;">${text}</span>`;
    }
}
