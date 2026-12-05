/**
 * reCAPTCHA page-world hunter.
 *
 * Behaviour-identical reconstruction of upstream-3.7.2/content/captcha/recaptcha/hunter.js.
 * Injected into the page (main world) by content/script.js.
 *
 * reCAPTCHA keeps its configuration in window.___grecaptcha_cfg.clients, one entry per
 * rendered widget. This hunter polls that structure every 2 s, derives the widget record
 * (version / sitekey / action / data-s / callback / bind) and publishes it as a
 * <captcha-widget> via registerCaptchaWidget() for the content-script processors to use.
 */
(() => {

    setInterval(async () => {
        if (window.___grecaptcha_cfg === undefined) return;
        if (___grecaptcha_cfg.clients === undefined) return;

        for (let clientId in ___grecaptcha_cfg.clients) {
            let client = ___grecaptcha_cfg.clients[clientId];

            // Already published by an earlier tick (or by the interceptor).
            if (isCaptchaWidgetRegistered('recaptcha', client.id)) continue;

            let widgetInfo = buildWidgetInfo(client);
            registerCaptchaWidget(widgetInfo);
        }
    }, 2000);

    /**
     * Best-effort extraction of one widget's parameters out of Google's internal client
     * object. Everything is duck-typed: reCAPTCHA does not document this structure.
     */
    let buildWidgetInfo = function (client) {

        let widgetInfo = {
            captchaType: 'recaptcha',
            widgetId: client.id,
            version: 'v2',
            sitekey: null,
            action: null,
            s: null,
            callback: null,
            enterprise: grecaptcha && grecaptcha.enterprise ? true : false,
            containerId: null,
            bindedButtonId: null
        };

        // A v3 widget is recognisable by the floating badge element it owns.
        let hasBadge = false;
        outer:
        for (let key in client) {
            if (typeof client[key] !== 'object') continue;
            for (let subKey in client[key]) {
                if (client[key][subKey]
                    && client[key][subKey].classList
                    && client[key][subKey].classList.contains('grecaptcha-badge')) {
                    hasBadge = true;
                    break outer;
                }
            }
        }

        if (hasBadge) {
            widgetInfo.version = 'v3';
            // An invisible (v2 "fullscreen") widget also carries a badge, so the badge
            // alone is not enough: the string "fullscreen" appears in its config.
            for (let key in client) {
                let value = client[key];
                if (typeof value !== 'object') continue;
                for (let subKey in value) {
                    if (typeof value[subKey] !== 'string') continue;
                    if (value[subKey] == 'fullscreen') widgetInfo.version = 'v2_invisible';
                }
            }
        }

        // Container element: reCAPTCHA stores the host node(s) as DOM-node-valued props.
        // Prefer a node that already has an id; otherwise give it one so the DOM can be
        // addressed from the isolated world. For plain v2 the *second* node is the real
        // container (the first one is the <form> wrapper), so skip the first distinct node.
        let firstNode;
        for (let key in client) {
            if (client[key] && client[key].nodeType) {
                if (client[key].id) {
                    widgetInfo.containerId = client[key].id;
                } else if (client[key].dataset.sitekey) {
                    client[key].id = 'recaptcha-container-' + Date.now();
                    widgetInfo.containerId = client[key].id;
                } else if (widgetInfo.version == 'v2') {
                    if (!firstNode) {
                        firstNode = client[key];
                        continue;
                    }
                    if (client[key].isSameNode(firstNode)) {
                        client[key].id = 'recaptcha-container-' + Date.now();
                        widgetInfo.containerId = client[key].id;
                        break;
                    }
                }
            }
        }

        // Parameters live in an object that has both .sitekey and .action defined.
        for (let key in client) {
            let value = client[key];
            if (typeof value !== 'object') continue;

            for (let subKey in value) {
                if (value[subKey] === null) continue;
                if (typeof value[subKey] !== 'object') continue;
                if (value[subKey].sitekey === undefined) continue;
                if (value[subKey].action === undefined) continue;

                for (let prop in value[subKey]) {
                    if (prop === 'sitekey') widgetInfo.sitekey = value[subKey][prop];
                    if (prop === 'action') widgetInfo.action = value[subKey][prop];
                    if (prop === 's') widgetInfo.s = value[subKey][prop];
                    if (prop === 'callback') widgetInfo.callback = value[subKey][prop];

                    if (prop === 'bind') {
                        if (value[subKey][prop]) {
                            // bind: "element-id" or bind: HTMLElement
                            if (typeof value[subKey][prop] === 'string') {
                                widgetInfo.bindedButtonId = value[subKey][prop];
                            } else {
                                let boundElement = value[subKey][prop];
                                if (boundElement.id === undefined) {
                                    boundElement.id = 'recaptchaBindedElement' + client.id;
                                }
                                widgetInfo.bindedButtonId = boundElement.id;
                            }
                        } else {
                            // No explicit bind: assume the page's submit button.
                            let submitButton = document.querySelector('form[method="post"] button');
                            if (submitButton) {
                                if (!submitButton.id) {
                                    submitButton.id = 'recaptchaBindedElement' + client.id;
                                }
                                widgetInfo.bindedButtonId = submitButton.id;
                            }
                        }
                    }
                }
            }
        }

        // The widget record travels through a DOM attribute, so a function-valued callback
        // has to be published under a global name first (see getCallback/onSolved).
        if (typeof widgetInfo.callback === 'function') {
            let callbackName = 'reCaptchaWidgetCallback' + client.id;
            window[callbackName] = widgetInfo.callback;
            widgetInfo.callback = callbackName;
        }

        return widgetInfo;
    };

})();
