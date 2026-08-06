import { stateStore } from './stateStore.js';

// ─── Constants ────────────────────────────────────────────────────────────────

const MAX_RETRIES = 3;
const BASE_RETRY_DELAY_MS = 2000;

// HTTP status codes that should NOT be retried (permanent failures)
const NON_RETRIABLE_STATUS = new Set([400, 401, 402, 403, 404, 422]);

// ─── Error classification ─────────────────────────────────────────────────────

/**
 * Parses an OpenRouter HTTP error response and throws a descriptive, typed Error.
 * Always throws — never returns.
 * @param {number} status
 * @param {string} rawBody
 */
export function throwClassifiedApiError(status, rawBody) {
    let detail = rawBody;
    try {
        const parsed = JSON.parse(rawBody);
        // OpenRouter wraps errors in { error: { message, code } }
        detail = parsed?.error?.message || parsed?.message || rawBody;
    } catch (_) { /* use raw body */ }

    let userMessage;
    switch (status) {
        case 401:
            userMessage = `Authentication failed (401): Your OpenRouter API key is invalid or has been revoked. Please update your key.`;
            break;
        case 402:
            userMessage = `Insufficient credits (402): Your OpenRouter account has run out of credits. Please top up at openrouter.ai.`;
            break;
        case 403:
            userMessage = `Access denied (403): The model or endpoint is not accessible with your current plan. Detail: ${detail}`;
            break;
        case 429: {
            userMessage = `Rate limit reached (429): Too many requests to OpenRouter. Please wait a moment and try again. Detail: ${detail}`;
            break;
        }
        case 422:
            userMessage = `Invalid request (422): The request was rejected by the model provider. Detail: ${detail}`;
            break;
        case 500:
        case 502:
        case 503:
        case 504:
            userMessage = `OpenRouter server error (${status}): The AI service is temporarily unavailable. Detail: ${detail}`;
            break;
        default:
            userMessage = `OpenRouter API error (${status}): ${detail}`;
    }

    const err = new Error(userMessage);
    err.statusCode = status;
    err.apiDetail = detail;
    throw err;
}

// ─── JSON sanitization & extraction ──────────────────────────────────────────

/**
 * Strips ASCII control characters (except normal whitespace) that cause
 * "Bad control character in string literal" JSON parse errors.
 */
function sanitizeJsonString(text) {
    // Remove control chars 0x00-0x1F except \t (9) \n (10) \r (13)
    // eslint-disable-next-line no-control-regex
    return text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
}

/**
 * Extracts and parses a JSON value from a (potentially messy) LLM response.
 * Applies three strategies in order:
 *  1. Strip markdown fences + sanitize control chars → JSON.parse
 *  2. Extract the outermost {...} or [...] span → JSON.parse
 *  3. Fail with a clear, actionable message
 */
export function extractJsonFromLlmResponse(text) {
    if (!text) throw new Error('Empty response received from AI model.');

    // Strategy 1: strip markdown fences and sanitize
    let candidate = text.trim();
    if (candidate.startsWith('```json')) {
        candidate = candidate.replace(/^```json\s*/, '').replace(/\s*```$/, '');
    } else if (candidate.startsWith('```')) {
        candidate = candidate.replace(/^```\s*/, '').replace(/\s*```$/, '');
    }
    candidate = sanitizeJsonString(candidate);

    try {
        return JSON.parse(candidate);
    } catch (firstErr) {
        // Strategy 2: find outermost JSON structure
        const firstBrace = candidate.indexOf('{');
        const firstBracket = candidate.indexOf('[');
        let startIdx = -1;
        if (firstBrace !== -1 && firstBracket !== -1) startIdx = Math.min(firstBrace, firstBracket);
        else if (firstBrace !== -1) startIdx = firstBrace;
        else if (firstBracket !== -1) startIdx = firstBracket;

        if (startIdx !== -1) {
            const lastBrace = candidate.lastIndexOf('}');
            const lastBracket = candidate.lastIndexOf(']');
            const endIdx = Math.max(lastBrace, lastBracket);
            if (endIdx > startIdx) {
                const extracted = candidate.substring(startIdx, endIdx + 1);
                try {
                    return JSON.parse(extracted);
                } catch (secondErr) {
                    console.error('[apiService] JSON parse failed after extraction. Raw snippet (first 500 chars):', extracted.substring(0, 500));
                    throw new Error(
                        `Could not parse valid JSON from AI response.\n` +
                        `Parse error: ${secondErr.message}\n` +
                        `This usually means the model returned malformed or truncated JSON. ` +
                        `Try regenerating.`
                    );
                }
            }
        }

        console.error('[apiService] No JSON structure found in LLM response. Raw (first 500 chars):', candidate.substring(0, 500));
        throw new Error(
            `AI model returned a response without valid JSON.\n` +
            `Parse error: ${firstErr.message}\n` +
            `The model may have returned plain text instead of the expected JSON. Try regenerating.`
        );
    }
}

// ─── Core API call with retry ─────────────────────────────────────────────────

/**
 * Calls the OpenRouter chat completions endpoint.
 * Retries up to MAX_RETRIES times on transient server errors (5xx, 429).
 * Throws immediately for permanent errors (4xx except 429).
 *
 * @param {Array} messages
 * @param {string} model
 * @param {boolean} jsonMode
 * @returns {Promise<string>} Raw LLM response text
 */
export async function requestOpenRouterChat(messages, model = 'google/gemini-2.5-flash', jsonMode = true) {
    const { openRouterKey } = stateStore.getState();
    if (!openRouterKey) {
        throw new Error('OpenRouter API key is missing. Please configure your key.');
    }

    const bodyObj = { model, messages };
    if (jsonMode) {
        bodyObj.response_format = { type: 'json_object' };
    }

    let lastError;
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
        const isLastAttempt = attempt === MAX_RETRIES;

        let response;
        try {
            response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${openRouterKey}`,
                    'HTTP-Referer': window.location.href,
                    'X-Title': 'Screencast Podcast Generator',
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(bodyObj)
            });
        } catch (networkErr) {
            // Network-level failure (offline, DNS, CORS)
            lastError = new Error(`Network error contacting OpenRouter: ${networkErr.message}. Check your internet connection.`);
            if (isLastAttempt) throw lastError;
            console.warn(`[apiService] Network error on attempt ${attempt}/${MAX_RETRIES}. Retrying in ${BASE_RETRY_DELAY_MS * attempt}ms...`, networkErr);
            await delay(BASE_RETRY_DELAY_MS * attempt);
            continue;
        }

        if (!response.ok) {
            const rawBody = await response.text();
            // Non-retriable: throw immediately with a classified message
            if (NON_RETRIABLE_STATUS.has(response.status)) {
                throwClassifiedApiError(response.status, rawBody);
            }
            // Rate limit (429) or server errors (5xx): retry with backoff
            lastError = buildApiError(response.status, rawBody);
            if (isLastAttempt) throw lastError;
            const waitMs = response.status === 429
                ? getRetryAfterMs(response, BASE_RETRY_DELAY_MS * attempt)
                : BASE_RETRY_DELAY_MS * attempt;
            console.warn(`[apiService] HTTP ${response.status} on attempt ${attempt}/${MAX_RETRIES}. Retrying in ${waitMs}ms...`, rawBody);
            await delay(waitMs);
            continue;
        }

        let data;
        try {
            data = await response.json();
        } catch (parseErr) {
            lastError = new Error(`Failed to parse OpenRouter response as JSON: ${parseErr.message}`);
            if (isLastAttempt) throw lastError;
            await delay(BASE_RETRY_DELAY_MS * attempt);
            continue;
        }

        const content = data?.choices?.[0]?.message?.content;
        if (content == null) {
            lastError = new Error(
                `OpenRouter returned an unexpected response structure. ` +
                `'choices[0].message.content' is missing. Raw: ${JSON.stringify(data).substring(0, 300)}`
            );
            if (isLastAttempt) throw lastError;
            await delay(BASE_RETRY_DELAY_MS * attempt);
            continue;
        }

        return content;
    }

    // Should not reach here, but just in case
    throw lastError || new Error('OpenRouter request failed after maximum retries.');
}

/**
 * Retries `fn` up to `maxRetries` times when it throws a JSON parse error.
 * This is used on top of requestOpenRouterChat to handle malformed JSON responses.
 *
 * @param {() => Promise<any>} fn  Async function that calls the LLM and parses JSON
 * @param {number} maxRetries
 * @returns {Promise<any>}
 */
export async function withJsonRetry(fn, maxRetries = MAX_RETRIES) {
    let lastError;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            return await fn();
        } catch (err) {
            lastError = err;
            const isJsonError = err.message.includes('JSON') || err.message.includes('parse');
            const isRetriable = !err.statusCode || !NON_RETRIABLE_STATUS.has(err.statusCode);

            if (!isJsonError || !isRetriable || attempt === maxRetries) {
                throw err;
            }

            console.warn(`[apiService] JSON parse failure on attempt ${attempt}/${maxRetries}. Retrying LLM call...`, err.message);
            await delay(BASE_RETRY_DELAY_MS * attempt);
        }
    }
    throw lastError;
}

// ─── Key validation ───────────────────────────────────────────────────────────

export async function validateOpenRouterKey(key) {
    if (!key) return false;
    try {
        const response = await fetch('https://openrouter.ai/api/v1/auth/key', {
            method: 'GET',
            headers: { 'Authorization': `Bearer ${key}` }
        });
        return response.status === 200;
    } catch (e) {
        console.error('Key validation request failed:', e);
        return false;
    }
}

// ─── Video analysis ───────────────────────────────────────────────────────────

export async function callOpenRouterVideoAnalysis(frames, readme, frameMeta = [], videoDurationFormatted = '00:00') {
    const frameTimestampsText = frameMeta.length > 0
        ? frameMeta.map((m, i) => `Frame ${i + 1}: ${m.timestamp}`).join(', ')
        : 'Sequentially extracted across video';

    const prompt = `You are a high-precision computer vision AI assistant analyzing a silent screencast video walkthrough of a software project.

Context from README.md:
"""
${readme}
"""

VIDEO METADATA:
Total Video Duration: ${videoDurationFormatted}
Frame Timestamps: ${frameTimestampsText}

Attached are representative image frames extracted sequentially across the ENTIRE video duration.
Analyze these frames chronologically and build a structured table log of visual UI actions, user inputs, and system responses.

CRITICAL INSTRUCTION ON TIMESTAMPS:
Each entry in your JSON array MUST use the accurate video timestamp corresponding to when that frame/action occurs in the video (spanning from 00:00 up to ${videoDurationFormatted}).
Do NOT compress or invent early timestamps (like stopping at 00:48) if the video duration is ${videoDurationFormatted}. Use the actual frame timestamps provided above.

Output ONLY a raw JSON array of objects with the exact schema:
[
  {
    "timestamp": "MM:SS",
    "action": "Description of visual screen state or user action observed in frame",
    "inputs": "Observed typed text, clicked buttons, or 'none'",
    "response": "Observed system output, modal popup, or visual response"
  }
]
`;

    const content = [
        { type: 'text', text: prompt },
        ...frames.map(base64 => ({
            type: 'image_url',
            image_url: { url: base64 }
        }))
    ];

    return await requestOpenRouterChat([{ role: 'user', content: content }]);
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function delay(ms) {
    return new Promise(res => setTimeout(res, ms));
}

function buildApiError(status, rawBody) {
    let detail = rawBody;
    try {
        const parsed = JSON.parse(rawBody);
        detail = parsed?.error?.message || parsed?.message || rawBody;
    } catch (_) { /* use raw body */ }
    const err = new Error(`OpenRouter API error (${status}): ${detail}`);
    err.statusCode = status;
    err.apiDetail = detail;
    return err;
}

function getRetryAfterMs(response, defaultMs) {
    const header = response.headers.get('Retry-After');
    if (header) {
        const seconds = parseFloat(header);
        if (!isNaN(seconds)) return seconds * 1000;
    }
    return defaultMs;
}

