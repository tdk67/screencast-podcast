import { stateStore } from '../models/stateStore.js';

export function renderAudioPreview(blob) {
    const player = document.getElementById('podcast-audio-player');
    const previewSection = document.getElementById('podcast-audio-preview-section');
    const btnToStep5 = document.getElementById('btn-to-step-5');

    if (player && blob) {
        player.src = URL.createObjectURL(blob);
    }
    if (previewSection && blob) {
        previewSection.style.display = 'block';
    }
    if (btnToStep5 && blob) {
        btnToStep5.removeAttribute('disabled');
    }
}

export function renderRecordedVideoOutput(status, videoUrl) {
    const container = document.getElementById('recorded-output-container');
    const recordedPlayer = document.getElementById('recorded-video-player');
    const downloadBtn = document.getElementById('btn-download-recorded-video');
    const recordBtn = document.getElementById('btn-record-walkthrough');
    const stopBtn = document.getElementById('btn-stop-recording');
    const statusText = document.getElementById('recording-status-text');

    if (status === 'recording') {
        if (recordBtn) recordBtn.style.display = 'none';
        if (stopBtn) stopBtn.style.display = 'inline-block';
        if (statusText) statusText.style.display = 'block';
    } else if (status === 'stopped') {
        if (recordBtn) recordBtn.style.display = 'inline-block';
        if (stopBtn) stopBtn.style.display = 'none';
        if (statusText) statusText.style.display = 'none';

        if (container) container.style.display = 'block';
        if (recordedPlayer && videoUrl) recordedPlayer.src = videoUrl;
        if (downloadBtn && videoUrl) downloadBtn.href = videoUrl;
    }
}

export function updateApiBadge(openRouterKey) {
    const badge = document.getElementById('api-status-badge');
    const text = document.getElementById('api-status-text');
    if (badge && text) {
        if (openRouterKey) {
            badge.className = 'api-badge';
            text.textContent = 'OpenRouter Key Loaded';
        } else {
            badge.className = 'api-badge unconfigured';
            text.textContent = 'Configure API Key';
        }
    }
}

export function showKeyModal() {
    const modal = document.getElementById('key-modal');
    if (modal) {
        modal.classList.add('active');
    }
}

export function hideKeyModal() {
    const modal = document.getElementById('key-modal');
    if (modal) {
        modal.classList.remove('active');
    }
}
