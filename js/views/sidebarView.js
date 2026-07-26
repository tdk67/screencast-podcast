import { stateStore } from '../models/stateStore.js';

export function initSidebarView() {
    stateStore.subscribe((newState) => {
        renderSidebar(newState);
    });
    renderSidebar(stateStore.getState());
}

export function renderSidebar(state) {
    // 1. Sync Left Sidebar Active Assets
    const videoNameEl = document.getElementById('sidebar-video-name');
    if (videoNameEl) {
        videoNameEl.textContent = state.uploadedVideoFile ? state.uploadedVideoFile.name : 'No video uploaded';
    }

    const readmeNameEl = document.getElementById('sidebar-readme-name');
    if (readmeNameEl) {
        readmeNameEl.textContent = state.uploadedReadmeContent ? 'project-readme.md' : 'No README uploaded';
    }

    // 2. Sync Pipeline Progress Checklist
    for (let i = 1; i <= 5; i++) {
        const item = document.getElementById(`pipe-step-${i}`);
        if (item) {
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
    }

    // 3. Sync Right Sidebar API Key Status
    const keyStatusEl = document.getElementById('sidebar-key-status');
    if (keyStatusEl) {
        if (state.openRouterKey) {
            keyStatusEl.innerHTML = '<span class="dot-green">●</span> Active status';
        } else {
            keyStatusEl.innerHTML = '<span style="color: #D32F2F;">●</span> Key Required';
        }
    }

    // 4. Sync AI Agent Tasks
    const agentTranscript = document.getElementById('agent-transcript-status');
    if (agentTranscript) {
        if ((state.transcriptData && state.transcriptData.length > 0) || state.currentStep >= 2) {
            agentTranscript.className = 'agent-status-item done';
            agentTranscript.innerHTML = '☑ Transcript Generation: Complete';
        } else {
            agentTranscript.className = 'agent-status-item';
            agentTranscript.innerHTML = '☐ Transcript Generation: Pending';
        }
    }

    const agentScript = document.getElementById('agent-script-status');
    if (agentScript) {
        if ((state.podcastScript && state.podcastScript.length > 0) || state.currentStep >= 3) {
            agentScript.className = 'agent-status-item done';
            agentScript.innerHTML = '☑ Script Generation: Complete';
        } else {
            agentScript.className = 'agent-status-item';
            agentScript.innerHTML = '☐ Script Generation: Pending';
        }
    }

    const agentQa = document.getElementById('agent-qa-status');
    if (agentQa) {
        if (state.qaReport || state.currentStep >= 4) {
            agentQa.className = 'agent-status-item done';
            agentQa.innerHTML = '☑ QA Audit: Complete';
        } else {
            agentQa.className = 'agent-status-item';
            agentQa.innerHTML = '☐ QA Audit: Pending';
        }
    }

    // 5. Sync QA Auditor Scores
    if (state.qaReport) {
        const sideAccuracy = document.getElementById('sidebar-qa-accuracy');
        const sideReadme = document.getElementById('sidebar-qa-readme');
        const sideBanter = document.getElementById('sidebar-qa-banter');
        const sideMsg = document.getElementById('sidebar-qa-msg');

        if (sideAccuracy) sideAccuracy.textContent = `${state.qaReport.accuracyScore}/100`;
        if (sideReadme) sideReadme.textContent = `${state.qaReport.readmeScore}/100`;
        if (sideBanter) sideBanter.textContent = `${state.qaReport.banterScore}/100`;
        if (sideMsg) sideMsg.textContent = state.qaReport.feedback || 'Audit complete.';
    }
}
