import { AppController } from './controllers/appController.js';

window.addEventListener('DOMContentLoaded', async () => {
    try {
        await AppController.create();
    } catch (err) {
        console.error('[App] Fatal initialisation error:', err);
        document.body.innerHTML = `
            <div style="font-family:sans-serif;padding:2rem;color:#B71C1C;background:#fff0f0;border-radius:8px;margin:2rem;border:2px solid #D32F2F;">
                <strong>⛔ Application failed to start</strong><br><br>${err.message}
            </div>`;
    }
});
