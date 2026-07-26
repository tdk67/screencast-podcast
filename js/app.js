import { AppController } from './controllers/appController.js';

let appInstance = null;

window.addEventListener('DOMContentLoaded', () => {
    console.log("🚀 Initializing Screencast Podcast Generator (MVC ES Module Architecture)...");
    appInstance = new AppController();
});
