/*
 * 2Captcha Solver — background message hub, reconstructed from the obfuscated
 * v3.7.2 `background/background.js`.
 *
 * All literals below are the obfuscator's decoded strings, verbatim:
 *   "install", "options/options.html", "customer", "RUB", "rucaptcha.com",
 *   "2captcha.com", "init", "2captcha-devtools", "recaptcha", "solved",
 *   "sender.tab not defined.", "Tab not found in connection list.",
 *   "Captcha already solved", "No apiKey", "reloaded",
 *   'You entered worker key! Switch your account into "customer" mode to get right API-KEY'
 *
 * Loaded by service_worker.js via importScripts() together with common/config.js
 * (defines Config), common/api.js (defines TwoCaptcha) and
 * content/captcha/normal/background.js (context menus + normal-captcha helpers).
 */

/*
 * Show the options page on first install.
 */
chrome.runtime.onInstalled.addListener(function (details) {
    if (details.reason == "install") {
        // self.open() is the fallback for browsers without runtime.openOptionsPage
        // (in an MV3 service worker `self.open` does not exist — see REPORT.md)
        if (chrome.runtime.openOptionsPage) {
            chrome.runtime.openOptionsPage();
        } else {
            self.open(chrome.runtime.getURL("options/options.html"));
        }
    }
});


/*
 * The single API client instance, created once from stored config.
 * `undefined` until Config.getAll() resolves (or forever if no apiKey is stored).
 */
var API;

Config.getAll().then(config => {
    if (config.apiKey) {
        initApiClient(config.apiKey);

        if (config.valute === "RUB") {
            API.service = "rucaptcha.com";
        }
    }
});

function initApiClient(apiKey) {
    API = new TwoCaptcha({
        apiKey: apiKey,
        service: "2captcha.com",
        defaultTimeout: 300,
        pollingInterval: 5,
        softId: 2834,
    });
}


/*
 * DevTools panel connections, keyed by the tab id the panel is inspecting.
 * Populated by {command:"init", tabId} and pruned on port disconnect.
 */
var devtoolsConnections = {};

chrome.runtime.onConnect.addListener(function (port) {

    port.onMessage.addListener(function (msg) {
        switch (msg.command) {

            // A DevTools panel announces which tab it inspects.
            case "init":
                devtoolsConnections[msg.tabId] = port;

                port.onDisconnect.addListener(function () {
                    // captured `msg` is used here, not a fresh lookup; deleting by the
                    // tabId of the *init* message is intentional in the original
                    delete devtoolsConnections[msg.tabId];
                });
                break;

            // Panel -> every other panel: relay the message unchanged.
            case "2captcha-devtools":
                // NB: no `var`/`let` in the original — this leaks a global `tabId`
                // (the files are not strict mode). Kept verbatim.
                for (tabId in devtoolsConnections) {
                    devtoolsConnections[tabId].postMessage(msg);
                }
                break;

            // DevTools panel asks the extension to solve a grid/reCAPTCHA-image task.
            case "recaptcha":
                API.grid(msg.params)
                    .then(response => {
                        port.postMessage({
                            command: "recaptcha",
                            request: msg,
                            response: response,
                        });
                    })
                    .catch(error => {
                        port.postMessage({
                            command: "recaptcha",
                            request: msg,
                            error: error.message,
                        });
                    });
                break;

            // Nothing to do: the captcha was already solved by another actor.
            case "solved":
                console.warn("Captcha already solved");
                break;

            /*
             * Generic dispatch: the handler name is "<port name>_<action>".
             * Ports in this build are named "content" (content/script.js) and
             * "popup" (popup/popup.js and options/options.js), so e.g.
             *   {action:"solve"}          -> content_solve()
             *   {action:"login"}          -> popup_login()
             *   {action:"logout"}         -> popup_logout()
             *   {action:"getAccountInfo"} -> popup_getAccountInfo()
             */
            default:
                let handlerName = port.name + "_" + msg.action;

                // Unknown actions are dropped silently: no response is posted at all,
                // so the caller's promise/callback never settles.
                if (self[handlerName] === undefined) return;

                self[handlerName](msg)
                    .then(response => {
                        port.postMessage({
                            action: msg.action,
                            request: msg,
                            response: response,
                        });
                    })
                    .catch(error => {
                        // only error.message is forwarded, never the error object
                        port.postMessage({
                            action: msg.action,
                            request: msg,
                            error: error.message,
                        });
                    });
        }
    });

});


/*
 * Chrome-side messages coming from a content script (chrome.runtime.sendMessage):
 * relay them to the DevTools panel that is attached to that tab.
 */
chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
    if (sender && sender.tab) {
        var tabId = sender.tab.id;

        if (tabId in devtoolsConnections) {
            devtoolsConnections[tabId].postMessage(message);
        } else {
            console.log("Tab not found in connection list.");
        }
    } else {
        console.log("sender.tab not defined.");
    }

    // keeps the message channel open; sendResponse is never called from here
    return true;
});


/*
 * Tell the attached panel that the page navigated (so it can reset its state).
 */
chrome.tabs.onUpdated.addListener(function (tabId, changeInfo, tab) {
    if (tabId in devtoolsConnections && changeInfo.status === "complete") {
        devtoolsConnections[tabId].postMessage({ name: "reloaded" });
    }
});


/*
 * Message handlers (invoked as self["<port>_<action>"](msg))
 */

async function popup_login(msg) {
    initApiClient(msg.apiKey);

    let info = await API.userInfo();

    if (info.key_type !== "customer") {
        throw new Error('You entered worker key! Switch your account into "customer" mode to get right API-KEY');
    }

    info.valute = info.valute.toUpperCase();

    if (info.valute === "RUB") {
        API.service = "rucaptcha.com";
    }

    // not awaited — the port response is posted before the write completes
    Config.set({
        apiKey: msg.apiKey,
        email: info.email,
        valute: info.valute,
    });

    return info;
}

async function popup_logout(msg) {
    // not awaited; also leaves the live `API` instance (and its key) untouched
    Config.set({ apiKey: null });

    return {};
}

async function popup_getAccountInfo(msg) {
    let config = await Config.getAll();

    if (!config.apiKey) throw new Error("No apiKey");

    let info = await API.userInfo();

    info.valute = info.valute.toUpperCase();

    return info;
}

/*
 * The client above is created once, from the config the worker sees when it starts. A key saved
 * afterwards — the usual case, since the options page and the host both write it at runtime — left
 * `API` undefined and every solve failed with "Cannot read properties of undefined (reading
 * 'recaptcha')". Read the config again on each solve so a key saved at any time takes effect, and so
 * logging out cannot leave a stale client behind.
 */
async function ensureApiClient() {
    let config = await Config.getAll();

    if (!config.apiKey) {
        throw new Error("No apiKey");
    }

    if (!API || API.apiKey !== config.apiKey) {
        initApiClient(config.apiKey);
    }

    API.service = config.valute === "RUB" ? "rucaptcha.com" : "2captcha.com";

    return API;
}

async function content_solve(msg) {
    // msg.captchaType selects the TwoCaptcha wrapper ("normal", "recaptcha",
    // "geetest", "turnstile", "mt_captcha", ...); msg.params is the processor's
    // getParams() output, which already carries `method`.
    await ensureApiClient();
    return await API[msg.captchaType](msg.params);
}
