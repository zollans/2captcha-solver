/*
 * MV3 service worker entry point — reconstructed from the obfuscated v3.7.2
 * `service_worker.js`.
 *
 * Decoded strings: "/common/config.js", "/common/api.js",
 * "/background/background.js", "/content/captcha/normal/background.js",
 * "serviceWorker", "postMessage", "ping".
 *
 * Import order matters: config.js defines Config, api.js defines TwoCaptcha,
 * background.js (which builds the API client and the message hub) runs next,
 * then the normal-captcha helpers register their context menus and onMessage hook.
 */
importScripts(
    '/common/config.js',
    '/common/api.js',
    '/background/background.js',
    '/content/captcha/normal/background.js'
);


/*
 * Keepalive: the MV3 worker is torn down after ~30 s of inactivity, and the author
 * tries to hold it open with a 20 s ping.
 *
 * This does not work: in a ServiceWorkerGlobalScope there is no `self.serviceWorker`
 * property (the container lives on `navigator.serviceWorker` in window contexts), so
 * every tick throws "Cannot read properties of undefined (reading 'postMessage')"
 * and no message is ever posted. Nothing listens for "ping" either.
 * Interval: 0x4e20 = 20000 ms.
 */
setInterval(() => {
    self.serviceWorker.postMessage('ping');
}, 20000);
