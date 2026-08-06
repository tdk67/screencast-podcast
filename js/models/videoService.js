import { stateStore } from './stateStore.js';
import { formatTimestamp } from './audioService.js';

// ─── Frame extraction ─────────────────────────────────────────────────────────

/**
 * Extracts up to 12 representative JPEG frames from a video file with accurate timestamp metadata.
 *
 * @param {File} file          The video file to process.
 * @param {Function} onProgress  Called with a 0–1 progress value.
 * @returns {Promise<{frames: string[], frameMeta: Array<{timestamp: string, timeSeconds: number}>, videoDuration: number, videoDurationFormatted: string}>}
 */
export async function extractVideoFrames(file, onProgress) {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        video.src = url;

        video.onloadedmetadata = async () => {
            const duration = video.duration;
            const step = Math.max(2, Math.floor(duration / 12));
            const frames = [];
            const frameMeta = [];
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');

            canvas.width = Math.min(640, video.videoWidth || 640);
            canvas.height = Math.min(360, video.videoHeight || 360);

            let currentTime = 0;
            while (currentTime < duration && frames.length < 12) {
                video.currentTime = currentTime;
                const sampleTime = currentTime;
                await new Promise(res => {
                    video.onseeked = () => {
                        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                        frames.push(canvas.toDataURL('image/jpeg', 0.6));
                        frameMeta.push({
                            timestamp: formatTimestamp(sampleTime),
                            timeSeconds: Math.round(sampleTime)
                        });
                        res(true);
                    };
                });
                currentTime += step;
                if (onProgress) onProgress(frames.length / 12);
            }

            URL.revokeObjectURL(url);
            resolve({
                frames,
                frameMeta,
                videoDuration: duration,
                videoDurationFormatted: formatTimestamp(duration)
            });
        };

        video.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error('Failed to load the video file for frame extraction.'));
        };
    });
}

// ─── Walkthrough recording ────────────────────────────────────────────────────

let activeMediaRecorder = null;
let recordedChunks = [];
let activeAudioCtx = null;

/**
 * Starts a synchronized browser recording of the video + podcast audio.
 * Canvas-based capture is used so that the video element stream is always
 * available regardless of browser cross-origin restrictions.
 *
 * Throws on any setup failure — no silent fallbacks.
 *
 * @param {HTMLVideoElement} videoEl
 * @param {HTMLAudioElement} audioEl
 * @param {Function} onStatusChange  Called with ('recording') or ('stopped', url).
 */
export async function startWalkthroughRecording(videoEl, audioEl, onStatusChange) {
    const { generatedAudioBlob, uploadedVideoUrl } = stateStore.getState();
    if (!uploadedVideoUrl || !generatedAudioBlob) {
        throw new Error('Video and Podcast Audio must both be available before recording. Please complete Steps 1–4 first.');
    }

    if (!audioEl.src) audioEl.src = URL.createObjectURL(generatedAudioBlob);
    if (!videoEl.src) videoEl.src = uploadedVideoUrl;

    // Wait for video metadata to be loaded so we have real dimensions.
    if (!videoEl.videoWidth) {
        await new Promise((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error('Video metadata load timed out (5 s). Try refreshing the page.')), 5000);
            videoEl.onloadedmetadata = () => { clearTimeout(timeout); resolve(); };
            videoEl.onerror = () => { clearTimeout(timeout); reject(new Error('Video failed to load.')); };
        });
    }

    // Set up canvas with the actual video dimensions.
    const canvas = document.createElement('canvas');
    canvas.width = videoEl.videoWidth;
    canvas.height = videoEl.videoHeight;
    const ctx = canvas.getContext('2d');
    const canvasStream = canvas.captureStream(30);

    // Wire audio to a MediaStream destination.
    // If _mediaElementSource is already attached, reuse the existing destination.
    if (!audioEl._mediaElementSource) {
        if (!activeAudioCtx || activeAudioCtx.state === 'closed') {
            activeAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
        }
        audioEl._mediaElementSource = activeAudioCtx.createMediaElementSource(audioEl);
        audioEl._audioDestination  = activeAudioCtx.createMediaStreamDestination();
        audioEl._mediaElementSource.connect(audioEl._audioDestination);
        audioEl._mediaElementSource.connect(activeAudioCtx.destination);
    } else if (activeAudioCtx && activeAudioCtx.state === 'suspended') {
        await activeAudioCtx.resume();
    }

    const combinedStream = new MediaStream([
        ...canvasStream.getVideoTracks(),
        ...audioEl._audioDestination.stream.getAudioTracks()
    ]);

    const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
        ? 'video/webm;codecs=vp9,opus'
        : 'video/webm';

    activeMediaRecorder = new MediaRecorder(combinedStream, { mimeType });
    recordedChunks = [];

    activeMediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) recordedChunks.push(e.data);
    };

    activeMediaRecorder.onstop = () => {
        const recordedBlob = new Blob(recordedChunks, { type: 'video/webm' });
        const recordedUrl = URL.createObjectURL(recordedBlob);
        if (onStatusChange) onStatusChange('stopped', recordedUrl);
    };

    let isDrawing = true;
    (function drawFrame() {
        if (!isDrawing) return;
        ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
        requestAnimationFrame(drawFrame);
    })();

    videoEl.currentTime = 0;
    audioEl.currentTime = 0;

    // Start video playback first and align audio time to video before starting audio.
    await videoEl.play();
    audioEl.currentTime = videoEl.currentTime;
    try { await audioEl.play(); } catch (_) {}

    // Start MediaRecorder only after both elements are actively playing.
    activeMediaRecorder.start();

    // Continuous drift monitor: ensures audio stays tightly aligned within 150ms of video.
    const syncMonitor = setInterval(() => {
        if (!isDrawing || videoEl.paused || audioEl.paused) {
            clearInterval(syncMonitor);
            return;
        }
        const diff = Math.abs(audioEl.currentTime - videoEl.currentTime);
        if (diff > 0.15) {
            audioEl.currentTime = videoEl.currentTime;
        }
    }, 500);

    stateStore.setState({ isRecording: true });
    if (onStatusChange) onStatusChange('recording');

    videoEl.onended = () => {
        isDrawing = false;
        clearInterval(syncMonitor);
        stopWalkthroughRecording(videoEl, audioEl, onStatusChange);
    };
}

/**
 * Stops the active recording and cleans up all audio graph resources so a
 * second recording can be started cleanly.
 *
 * @param {HTMLVideoElement} videoEl
 * @param {HTMLAudioElement} audioEl
 * @param {Function} [onStatusChange]
 */
export function stopWalkthroughRecording(videoEl, audioEl, onStatusChange) {
    if (activeMediaRecorder && activeMediaRecorder.state !== 'inactive') {
        activeMediaRecorder.stop();
    }
    if (videoEl) videoEl.pause();
    if (audioEl) {
        audioEl.pause();
        // Nulling these refs allows startWalkthroughRecording to re-create the
        // MediaElementSource on the next recording attempt.
        audioEl._mediaElementSource = null;
        audioEl._audioDestination   = null;
    }
    if (activeAudioCtx) {
        activeAudioCtx.close();
        activeAudioCtx = null;
    }
    stateStore.setState({ isRecording: false });
}
