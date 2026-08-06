/**
 * @typedef {Object} TranscriptRow
 * @property {string} timestamp
 * @property {string} action
 * @property {string} inputs
 * @property {string} response
 */

/**
 * @typedef {Object} DialogueTurn
 * @property {string} speaker
 * @property {string} text
 * @property {string} timestamp
 * @property {number} [duration]
 * @property {number} [playTime]
 */

/**
 * @typedef {Object} QaReport
 * @property {number} accuracyScore
 * @property {number} readmeScore
 * @property {number} banterScore
 * @property {Object} checklist
 * @property {boolean} checklist.discussesVideo
 * @property {boolean} checklist.explainsReadme
 * @property {boolean} checklist.naturalBanter
 * @property {boolean} checklist.noTimestamps
 * @property {boolean} checklist.goodPacing
 * @property {string} feedback
 */

/**
 * @typedef {Object} AppState
 * @property {number} currentStep
 * @property {string|null} openRouterKey
 * @property {File|null} uploadedVideoFile
 * @property {string|null} uploadedVideoUrl
 * @property {string} uploadedReadmeContent
 * @property {Blob|null} generatedAudioBlob
 * @property {TranscriptRow[]} transcriptData
 * @property {DialogueTurn[]} podcastScript
 * @property {string[]} extractedFrames
 * @property {number} videoDuration
 * @property {string} videoDurationFormatted
 * @property {QaReport|null} qaReport
 * @property {boolean} isRecording
 */

class StateStore {
    constructor() {
        /** @type {AppState} */
        this.state = {
            currentStep: 1,
            openRouterKey: null,
            uploadedVideoFile: null,
            uploadedVideoUrl: null,
            uploadedReadmeContent: "",
            generatedAudioBlob: null,
            transcriptData: [],
            podcastScript: [],
            extractedFrames: [],
            videoDuration: 0,
            videoDurationFormatted: "00:00",
            qaReport: null,
            isRecording: false
        };

        /** @type {Set<Function>} */
        this.listeners = new Set();
    }

    /**
     * @returns {AppState}
     */
    getState() {
        return { ...this.state };
    }

    /**
     * @param {Partial<AppState>} updates
     */
    setState(updates) {
        const prevState = { ...this.state };
        this.state = { ...this.state, ...updates };
        this.notify(this.state, prevState);
    }

    /**
     * @param {Function} listener
     * @returns {Function} Unsubscribe function
     */
    subscribe(listener) {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    notify(newState, prevState) {
        this.listeners.forEach(listener => {
            try {
                listener(newState, prevState);
            } catch (err) {
                console.error("State listener error:", err);
            }
        });
    }

    resetWorkflow() {
        if (this.state.uploadedVideoUrl) {
            URL.revokeObjectURL(this.state.uploadedVideoUrl);
        }
        this.setState({
            currentStep: 1,
            uploadedVideoFile: null,
            uploadedVideoUrl: null,
            uploadedReadmeContent: "",
            generatedAudioBlob: null,
            transcriptData: [],
            podcastScript: [],
            extractedFrames: [],
            videoDuration: 0,
            videoDurationFormatted: "00:00",
            qaReport: null,
            isRecording: false
        });
    }
}

export const stateStore = new StateStore();
