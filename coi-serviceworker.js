/*! coi-serviceworker v0.1.7 | MIT License | https://github.com/gzguidoti/coi-serviceworker */
if (typeof window === 'undefined') {
    self.addEventListener("install", () => self.skipWaiting());
    self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

    self.addEventListener("fetch", (event) => {
        if (event.request.cache === "only-if-cached" && event.request.mode !== "same-origin") {
            return;
        }

        event.respondWith(
            fetch(event.request)
                .then((response) => {
                    if (response.status === 0) {
                        return response;
                    }

                    const newHeaders = new Headers(response.headers);
                    newHeaders.set("Cross-Origin-Opener-Policy", "same-origin");
                    newHeaders.set("Cross-Origin-Embedder-Policy", "require-corp");

                    return new Response(response.body, {
                        status: response.status,
                        statusText: response.statusText,
                        headers: newHeaders,
                    });
                })
                .catch((e) => {
                    console.error("coi-serviceworker fetch error:", e);
                })
        );
    });
} else {
    const coi = {
        shouldRegister: () => true,
        doReload: () => window.location.reload(),
        quiet: false
    };

    if (coi.shouldRegister()) {
        navigator.serviceWorker.register(window.document.currentScript.src).then((registration) => {
            if (!coi.quiet) console.log("COOP/COEP Service Worker registered: ", registration.scope);

            registration.addEventListener("updatefound", () => {
                if (!coi.quiet) console.log("COOP/COEP Service Worker update found. Reloading...");
                coi.doReload();
            });

            if (!navigator.serviceWorker.controller) {
                if (!coi.quiet) console.log("COOP/COEP Service Worker took over. Reloading page...");
                coi.doReload();
            }
        }, (err) => {
            console.error("COOP/COEP Service Worker registration failed: ", err);
        });
    }
}
