import { stateStore } from './stateStore.js';

export async function extractVideoFrames(file, onProgress) {
    return new Promise((resolve, reject) => {
        const video = document.createElement('video');
        const url = URL.createObjectURL(file);
        video.src = url;
        video.muted = true;
        video.playsInline = true;

        video.onloadedmetadata = async () => {
            const duration = video.duration;
            const step = Math.max(2, Math.floor(duration / 12));
            const frames = [];
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');

            canvas.width = Math.min(640, video.videoWidth || 640);
            canvas.height = Math.min(360, video.videoHeight || 360);

            let currentTime = 0;
            while (currentTime < duration && frames.length < 12) {
                video.currentTime = currentTime;
                await new Promise(res => {
                    video.onseeked = () => {
                        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                        frames.push(canvas.toDataURL('image/jpeg', 0.6));
                        res(true);
                    };
                });
                currentTime += step;
                if (onProgress) onProgress(frames.length / 12);
            }

            URL.revokeObjectURL(url);
            resolve(frames);
        };

        video.onerror = (e) => reject(new Error("Video loading error: " + e.message));
    });
}

let activeMediaRecorder = null;
let recordedChunks = [];
let activeAudioCtx = null;

export async function startWalkthroughRecording(videoEl, audioEl, onStatusChange) {
    const { generatedAudioBlob, uploadedVideoUrl } = stateStore.getState();
    if (!uploadedVideoUrl || !generatedAudioBlob) {
        alert("Video and Podcast Audio must be available to record.");
        return;
    }

    try {
        if (!audioEl.src) {
            audioEl.src = URL.createObjectURL(generatedAudioBlob);
        }
        if (!videoEl.src) {
            videoEl.src = uploadedVideoUrl;
        }

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        canvas.width = videoEl.videoWidth || 1280;
        canvas.height = videoEl.videoHeight || 720;

        const canvasStream = canvas.captureStream(30);

        try {
            if (!audioEl._mediaElementSource) {
                if (!activeAudioCtx || activeAudioCtx.state === 'closed') {
                    activeAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
                }
                audioEl._mediaElementSource = activeAudioCtx.createMediaElementSource(audioEl);
                audioEl._audioDestination = activeAudioCtx.createMediaStreamDestination();
                audioEl._mediaElementSource.connect(audioEl._audioDestination);
                audioEl._mediaElementSource.connect(activeAudioCtx.destination);
            } else if (activeAudioCtx && activeAudioCtx.state === 'suspended') {
                await activeAudioCtx.resume();
            }
        } catch (mediaErr) {
            console.warn("MediaElementSource connection reuse notice:", mediaErr);
            if (!audioEl._audioDestination && activeAudioCtx) {
                audioEl._audioDestination = activeAudioCtx.createMediaStreamDestination();
            }
        }
        const audioDestination = audioEl._audioDestination || (activeAudioCtx ? activeAudioCtx.createMediaStreamDestination() : null);

        const combinedStream = new MediaStream([
            ...canvasStream.getVideoTracks(),
            ...audioDestination.stream.getAudioTracks()
        ]);

        let mimeType = 'video/webm;codecs=vp9,opus';
        if (!MediaRecorder.isTypeSupported(mimeType)) {
            mimeType = 'video/webm';
        }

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
        function drawFrame() {
            if (!isDrawing) return;
            ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
            requestAnimationFrame(drawFrame);
        }
        drawFrame();

        activeMediaRecorder.start();
        videoEl.currentTime = 0;
        audioEl.currentTime = 0;

        await Promise.all([videoEl.play(), audioEl.play()]);
        stateStore.setState({ isRecording: true });
        if (onStatusChange) onStatusChange('recording');

        videoEl.onended = () => {
            isDrawing = false;
            stopWalkthroughRecording(videoEl, audioEl, onStatusChange);
        };

    } catch (e) {
        console.error("Recording error:", e);
        alert("Failed to start browser walkthrough recording: " + e.message);
    }
}

export function stopWalkthroughRecording(videoEl, audioEl, onStatusChange) {
    if (activeMediaRecorder && activeMediaRecorder.state !== 'inactive') {
        activeMediaRecorder.stop();
    }
    if (videoEl) videoEl.pause();
    if (audioEl) audioEl.pause();
    if (activeAudioCtx) {
        activeAudioCtx.close();
        activeAudioCtx = null;
    }
    stateStore.setState({ isRecording: false });
}
