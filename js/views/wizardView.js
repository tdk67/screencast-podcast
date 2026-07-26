import { stateStore } from '../models/stateStore.js';

export function initWizardView() {
    stateStore.subscribe((newState, prevState) => {
        if (newState.currentStep !== prevState.currentStep) {
            renderWizardStep(newState.currentStep, prevState.currentStep);
        }
        updateStep1Buttons(newState);
    });
    renderWizardStep(stateStore.getState().currentStep, 1);
    updateStep1Buttons(stateStore.getState());
}

export function renderWizardStep(newStep, oldStep) {
    for (let i = 1; i <= 5; i++) {
        const card = document.getElementById(`step-card-${i}`);
        const tab = document.getElementById(`tab-step-${i}`);

        if (card) {
            if (i === newStep) {
                card.classList.add('active');
            } else {
                card.classList.remove('active');
            }
        }

        if (tab) {
            tab.classList.remove('active');
            if (i < newStep) {
                tab.classList.add('completed');
                tab.removeAttribute('disabled');
            } else if (i === newStep) {
                tab.classList.add('active');
                tab.removeAttribute('disabled');
            }
        }
    }
}

export function updateStep1Buttons(state) {
    const nextBtn = document.getElementById('btn-to-step-2');
    if (nextBtn) {
        if (state.uploadedVideoFile && state.uploadedReadmeContent && state.openRouterKey) {
            nextBtn.removeAttribute('disabled');
        } else {
            nextBtn.setAttribute('disabled', 'true');
        }
    }

    const skipBtn = document.getElementById('btn-skip-to-merge');
    if (skipBtn) {
        if (state.uploadedVideoFile) {
            skipBtn.style.display = 'inline-block';
        } else {
            skipBtn.style.display = 'none';
        }
    }
}

export function showStepLoading(stepNumber, message) {
    const overlay = document.getElementById(`loading-step-${stepNumber}`);
    if (overlay) {
        overlay.classList.add('active');
        const textEl = overlay.querySelector('.progress-text');
        if (textEl && message) {
            textEl.textContent = message;
        }
    }
}

export function hideStepLoading(stepNumber) {
    const overlay = document.getElementById(`loading-step-${stepNumber}`);
    if (overlay) {
        overlay.classList.remove('active');
    }
}

export function updateStepProgress(stepNumber, percent, text) {
    const progressBar = document.getElementById(`progress-bar-step-${stepNumber}`);
    const progressText = document.getElementById(`progress-text-step-${stepNumber}`);

    if (progressBar) {
        progressBar.style.width = `${percent}%`;
    }
    if (progressText && text) {
        progressText.textContent = text;
    }
}
