import { stateStore } from './stateStore.js';

export function formatTimestamp(ts) {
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

export function calculateScriptTimestamps(podcastScript, transcriptData) {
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

/**
 * Executes a Text-to-Speech API request using Gemini 3.1 Flash TTS model.
 * NO FALLBACKS: Throws an explicit error if the API key is missing or if the API returns an error.
 */
export async function requestTTS(text, voiceA, voiceB, activeSpeaker) {
    const { openRouterKey } = stateStore.getState();
    if (!openRouterKey) {
        throw new Error("API key is missing. Please click 'Configure API Key' in the header to set your OpenRouter or Gemini API Key.");
    }

    const isDirectGeminiKey = openRouterKey.startsWith("AIzaSy");
    const defaultVoice = activeSpeaker === 'Mark' ? voiceA : voiceB;

    if (isDirectGeminiKey) {
        // Direct Google Gemini API endpoint
        const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-tts-preview:generateContent?key=${openRouterKey}`;
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                contents: [{ parts: [{ text: text }] }],
                generationConfig: {
                    responseModalities: ["AUDIO"],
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
                }
            })
        });

        if (!response.ok) {
            const errText = await response.text();
            throw new Error(`Direct Gemini TTS API call failed (${response.status}): ${errText}`);
        }

        const data = await response.json();
        if (data.candidates && data.candidates[0]?.content?.parts[0]?.inlineData?.data) {
            const b64 = data.candidates[0].content.parts[0].inlineData.data;
            const binaryStr = window.atob(b64);
            const len = binaryStr.length;
            const bytes = new Uint8Array(len);
            for (let i = 0; i < len; i++) {
                bytes[i] = binaryStr.charCodeAt(i);
            }
            // If binary starts with RIFF header, strip the 44-byte WAV header to return raw PCM
            if (bytes.length > 44 && bytes[0] === 82 && bytes[1] === 73 && bytes[2] === 70 && bytes[3] === 70) {
                return bytes.subarray(44);
            }
            return bytes;
        } else {
            throw new Error("Invalid response structure from Gemini TTS API: " + JSON.stringify(data));
        }
    } else {
        // OpenRouter API endpoint
        const url = "https://openrouter.ai/api/v1/audio/speech";
        const response = await fetch(url, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${openRouterKey}`,
                'Content-Type': 'application/json',
                'HTTP-Referer': window.location.href,
                'X-Title': 'Screencast Podcast Generator'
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
            throw new Error(`OpenRouter TTS API call failed (${response.status}): ${errText}`);
        }

        const arrayBuffer = await response.arrayBuffer();
        return new Uint8Array(arrayBuffer);
    }
}

export function pcmToWav(pcmBuffer, sampleRate = 24000, numChannels = 1, sampleWidth = 2) {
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
