import { stateStore } from './stateStore.js';

// ─── Constants ────────────────────────────────────────────────────────────────

/**
 * PCM byte length per second of audio produced by the TTS model.
 * Mono 16-bit signed integer at 24 kHz: 24000 samples/s × 2 bytes/sample = 48000 bytes/s.
 */
export const PCM_BYTES_PER_SECOND = 24000 * 2;

// ─── Timestamp helpers ────────────────────────────────────────────────────────

export function formatTimestamp(ts) {
    if (ts === undefined || ts === null || ts === '') return '00:00';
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

export function parseTimestamp(tsStr) {
    if (!tsStr) return 0;
    const parts = String(tsStr).trim().split(':');
    if (parts.length === 1) return parseFloat(parts[0]) || 0;
    const minutes = parseInt(parts[0], 10) || 0;
    const seconds = parseFloat(parts[1]) || 0;
    return (minutes * 60) + seconds;
}

export function estimateSpeechDuration(text) {
    if (!text) return 2.5;
    const words = text.trim().split(/\s+/).filter(w => w.length > 0).length;
    return Math.max(2.5, Math.ceil((words / 2.5) * 10) / 10);
}

// ─── Script timing ────────────────────────────────────────────────────────────

/**
 * Recalculates timestamps on each dialogue turn so that:
 * - Turn 0 always starts at 00:00
 * - Each subsequent turn starts at max(speech-end-of-prev, LLM-provided-timestamp)
 * This respects the LLM-provided timestamps (which span the full video) while
 * ensuring turns never overlap with the preceding line's speech duration.
 *
 * @param {import('./stateStore.js').DialogueTurn[]} podcastScript  Mutated in place.
 */
export function calculateScriptTimestamps(podcastScript) {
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

            // Honour the LLM-provided timestamp; never let audio overlap previous line.
            const llmTime = parseTimestamp(line.timestamp);
            currentTime = Math.max(minNextTime, llmTime);
            line.timestamp = formatTimestamp(currentTime);
        }
    });
}

// ─── PCM utilities ────────────────────────────────────────────────────────────

/**
 * Concatenates an array of Uint8Array PCM chunks into a single buffer.
 * @param {Uint8Array[]} chunks
 * @returns {Uint8Array}
 */
export function concatenatePcmChunks(chunks) {
    const totalLength = chunks.reduce((sum, c) => sum + c.length, 0);
    const combined = new Uint8Array(totalLength);
    let offset = 0;
    for (const chunk of chunks) {
        combined.set(chunk, offset);
        offset += chunk.length;
    }
    return combined;
}

/**
 * Wraps a raw PCM buffer in a valid WAV container.
 * @param {Uint8Array} pcmBuffer  Raw 16-bit signed-integer PCM samples.
 * @param {number} sampleRate   Samples per second (default 24 000 Hz).
 * @param {number} numChannels  Number of channels (default 1 = mono).
 * @param {number} sampleWidth  Bytes per sample (default 2 = 16-bit).
 * @returns {Blob}
 */
export function pcmToWav(pcmBuffer, sampleRate = 24000, numChannels = 1, sampleWidth = 2) {
    const buffer = new ArrayBuffer(44 + pcmBuffer.length);
    const view = new DataView(buffer);

    _writeString(view, 0, 'RIFF');
    view.setUint32(4, 36 + pcmBuffer.length, true);
    _writeString(view, 8, 'WAVE');
    _writeString(view, 12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * numChannels * sampleWidth, true);
    view.setUint16(32, numChannels * sampleWidth, true);
    view.setUint16(34, sampleWidth * 8, true);
    _writeString(view, 36, 'data');
    view.setUint32(40, pcmBuffer.length, true);

    new Uint8Array(buffer, 44).set(pcmBuffer);

    return new Blob([buffer], { type: 'audio/wav' });
}

function _writeString(view, offset, string) {
    for (let i = 0; i < string.length; i++) {
        view.setUint8(offset + i, string.charCodeAt(i));
    }
}

// ─── TTS API ──────────────────────────────────────────────────────────────────

/**
 * Builds the speaker-voice configuration array shared by both Gemini and
 * OpenRouter TTS request payloads.
 * @param {string} voiceA  Voice name for Mark (male host).
 * @param {string} voiceB  Voice name for Sarah (female host).
 * @returns {Array}
 */
function buildSpeakerVoiceConfigs(voiceA, voiceB) {
    return [
        { speaker: 'Mark',  voiceConfig: { prebuiltVoiceConfig: { voiceName: voiceA } } },
        { speaker: 'Sarah', voiceConfig: { prebuiltVoiceConfig: { voiceName: voiceB } } }
    ];
}

/**
 * Synthesises one dialogue line via TTS and returns raw PCM bytes.
 *
 * Supports two providers based on the key prefix:
 *  - Keys starting with "AIzaSy" → Direct Google Generative Language API
 *  - All other keys              → OpenRouter audio/speech endpoint
 *
 * Throws explicitly on any API error — no silent fallbacks.
 *
 * @param {string} text           Text to synthesise.
 * @param {string} voiceA         Voice name for the Mark speaker.
 * @param {string} voiceB         Voice name for the Sarah speaker.
 * @param {string} activeSpeaker  'Mark' or 'Sarah' — used as the primary voice.
 * @returns {Promise<Uint8Array>} Raw 16-bit mono PCM at 24 kHz.
 */
export async function requestTTS(text, voiceA, voiceB, activeSpeaker) {
    const { openRouterKey } = stateStore.getState();
    if (!openRouterKey) {
        throw new Error("API key is missing. Please click 'Configure API Key' to set your OpenRouter or Gemini API key.");
    }

    const speakerVoiceConfigs = buildSpeakerVoiceConfigs(voiceA, voiceB);

    if (openRouterKey.startsWith('AIzaSy')) {
        return _requestGeminiTTS(text, speakerVoiceConfigs, openRouterKey);
    }
    return _requestOpenRouterTTS(text, speakerVoiceConfigs, activeSpeaker === 'Mark' ? voiceA : voiceB, openRouterKey);
}

async function _requestGeminiTTS(text, speakerVoiceConfigs, apiKey) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-tts-preview:generateContent?key=${apiKey}`;
    const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            contents: [{ parts: [{ text }] }],
            generationConfig: {
                responseModalities: ['AUDIO'],
                speechConfig: { multiSpeakerVoiceConfig: { speakerVoiceConfigs } }
            }
        })
    });

    if (!response.ok) {
        const errText = await response.text();
        throw new Error(`Gemini TTS API error (${response.status}): ${errText}`);
    }

    const data = await response.json();
    const b64 = data?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!b64) {
        throw new Error(`Unexpected Gemini TTS response structure: ${JSON.stringify(data).substring(0, 200)}`);
    }

    const binaryStr = atob(b64);
    const bytes = new Uint8Array(binaryStr.length);
    for (let i = 0; i < binaryStr.length; i++) {
        bytes[i] = binaryStr.charCodeAt(i);
    }

    // Strip the 44-byte WAV header if present (RIFF magic bytes: 82 73 70 70)
    if (bytes.length > 44 && bytes[0] === 82 && bytes[1] === 73 && bytes[2] === 70 && bytes[3] === 70) {
        return bytes.subarray(44);
    }
    return bytes;
}

async function _requestOpenRouterTTS(text, speakerVoiceConfigs, defaultVoice, apiKey) {
    const response = await fetch('https://openrouter.ai/api/v1/audio/speech', {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': window.location.href,
            'X-Title': 'Screencast Podcast Generator'
        },
        body: JSON.stringify({
            model: 'google/gemini-3.1-flash-tts-preview',
            input: text,
            voice: defaultVoice,
            response_format: 'pcm',
            speechConfig: { multiSpeakerVoiceConfig: { speakerVoiceConfigs } }
        })
    });

    if (!response.ok) {
        const errText = await response.text();
        throw new Error(`OpenRouter TTS API error (${response.status}): ${errText}`);
    }

    return new Uint8Array(await response.arrayBuffer());
}
