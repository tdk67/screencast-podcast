import { stateStore } from '../models/stateStore.js';

export function initSidebarView() {
    stateStore.subscribe((newState) => renderSidebar(newState));
    renderSidebar(stateStore.getState());
}

export function renderSidebar(state) {
    // 1. Active asset names
    _setText('sidebar-video-name',  state.uploadedVideoFile ? state.uploadedVideoFile.name : 'No video uploaded');
    _setText('sidebar-readme-name', state.uploadedReadmeContent ? 'project-readme.md' : 'No README uploaded');

    // 2. Pipeline progress checklist
    for (let i = 1; i <= 5; i++) {
        const item = document.getElementById(`pipe-step-${i}`);
        if (!item) continue;
        const checkSpan = item.querySelector('.pipe-check');
        item.classList.remove('active', 'completed');
        if (i < state.currentStep) {
            item.classList.add('completed');
            if (checkSpan) checkSpan.textContent = '☑';
        } else if (i === state.currentStep) {
            item.classList.add('active');
            if (checkSpan) checkSpan.textContent = '☑';
        } else {
            if (checkSpan) checkSpan.textContent = '☐';
        }
    }

    // 3. API key status
    const keyStatusEl = document.getElementById('sidebar-key-status');
    if (keyStatusEl) {
        keyStatusEl.innerHTML = state.openRouterKey
            ? '<span class="dot-green">●</span> Active status'
            : '<span style="color:#D32F2F;">●</span> Key Required';
    }

    // 4. AI agent task status
    _setAgentStatusItem('agent-transcript-status',
        state.transcriptData?.length > 0 || state.currentStep >= 2,
        'Transcript Generation');
    _setAgentStatusItem('agent-script-status',
        state.podcastScript?.length > 0 || state.currentStep >= 3,
        'Script Generation');
    _setAgentStatusItem('agent-qa-status',
        !!state.qaReport || state.currentStep >= 4,
        'QA Audit');

    // 5. QA score panel
    if (state.qaReport) {
        _setText('sidebar-qa-accuracy', `${state.qaReport.accuracyScore}/100`);
        _setText('sidebar-qa-readme',   `${state.qaReport.readmeScore}/100`);
        _setText('sidebar-qa-banter',   `${state.qaReport.banterScore}/100`);
        _setText('sidebar-qa-msg',      state.qaReport.feedback || 'Audit complete.');
    }
}

// ─── Private helpers ──────────────────────────────────────────────────────────

/**
 * Sets textContent on an element by ID; no-ops if the element is missing.
 * @param {string} id
 * @param {string} text
 */
function _setText(id, text) {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
}

/**
 * Updates an agent status list item with the correct class, tick/cross, and
 * completion label — eliminating the repeated innerHTML pattern.
 * @param {string}  id     Element ID.
 * @param {boolean} done   Whether the stage is complete.
 * @param {string}  label  Human-readable stage name (e.g. 'Transcript Generation').
 */
function _setAgentStatusItem(id, done, label) {
    const el = document.getElementById(id);
    if (!el) return;
    el.className = `agent-status-item${done ? ' done' : ''}`;
    el.innerHTML = `${done ? '☑' : '☐'} ${label}: ${done ? 'Complete' : 'Pending'}`;
}
