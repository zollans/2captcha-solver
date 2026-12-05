/**
 * reCAPTCHA page-world interceptor.
 *
 * Behaviour-identical reconstruction of upstream-3.7.2/content/captcha/recaptcha/interceptor.js.
 * Injected into the page (main world) by content/script.js as a <script src>.
 *
 * It shadows window.grecaptcha with an accessor that wraps execute()/reset() on the real
 * grecaptcha object and on grecaptcha.enterprise, so that grecaptcha.execute(sitekey, action)
 * is answered by the solver service instead of by Google.
 *
 * Page-world helpers used here (defined in content/core_helpers.js / communication_helpers.js,
 * also injected into the page world):
 *   registerCaptchaWidget(info)         -> <captcha-widget data-...>
 *   getCaptchaWidgetButton(type, id)    -> .captcha-solver[data-captcha-type=...][data-widget-id=...]
 *   resetCaptchaWidget(type, id)        -> marks <captcha-widget> data-reset="true"
 *   sndMsgSlvr('getConfig')             -> Promise<extension settings> (DOM mailbox)
 */
(() => {

    let grecaptchaInstance;

    Object.defineProperty(window, 'grecaptcha', {
        configurable: true,
        get: function () {
            // Re-apply the wrappers on every read: the page may replace the object.
            if (grecaptchaInstance) wrapGrecaptcha(grecaptchaInstance);
            return grecaptchaInstance;
        },
        set: function (value) {
            grecaptchaInstance = value;
            wrapEnterprise(value);
        }
    });

    /**
     * Wraps grecaptcha.execute() and grecaptcha.reset().
     * execute(sitekey[, {action}]) is turned into a solver widget + long-poll on its token.
     */
    let wrapGrecaptcha = function (grecaptcha) {
        if (window.___grecaptcha_cfg === undefined) return;

        let originalExecute;
        let originalReset;

        if (grecaptcha.execute) originalExecute = grecaptcha.execute;
        if (grecaptcha.reset) originalReset = grecaptcha.reset;

        Object.defineProperty(grecaptcha, 'execute', {
            configurable: true,
            get: function () {
                return async function (sitekey, actionOptions) {
                    // No arguments at all -> let grecaptcha complain / behave normally.
                    if (!sitekey) return await originalExecute(sitekey, actionOptions);

                    // No action object: only take over when an invisible v2 widget exists,
                    // otherwise keep native behaviour.
                    if (!actionOptions) {
                        if (!ensureInvisibleV2Container()) return await originalExecute(sitekey, actionOptions);
                    }

                    let config = await sndMsgSlvr('getConfig');
                    if (!config.enabledForRecaptchaV3) return await originalExecute(sitekey, actionOptions);
                    if (isBlackListedDomain(window.location.href, config)) return await originalExecute(sitekey, actionOptions);

                    let widgetId = createV3Widget(sitekey, actionOptions);
                    return await waitForWidgetToken(widgetId);
                };
            },
            set: function (fn) {
                originalExecute = fn;
            }
        });

        Object.defineProperty(grecaptcha, 'reset', {
            configurable: true,
            get: function () {
                return function (widgetId) {
                    if (widgetId === undefined) {
                        // Same default Google uses: the first configured client.
                        let firstKey = Object.keys(___grecaptcha_cfg.clients)[0];
                        widgetId = firstKey.length ? firstKey[0] : 0;
                    }
                    // Mark our <captcha-widget> as reset so the solver button is re-created.
                    resetCaptchaWidget('recaptcha', widgetId);
                    return originalReset(widgetId);
                };
            },
            set: function (fn) {
                originalReset = fn;
            }
        });
    };

    /** Wraps grecaptcha.enterprise.execute()/reset() (same idea, enterprise task type). */
    let wrapEnterprise = function (grecaptcha) {
        if (window.___grecaptcha_cfg === undefined) return;

        let enterpriseInstance;

        Object.defineProperty(grecaptcha, 'enterprise', {
            configurable: true,
            get: function () {
                return enterpriseInstance;
            },
            set: function (enterprise) {
                enterpriseInstance = enterprise;
                let originalExecute;
                let originalReset;

                Object.defineProperty(enterprise, 'execute', {
                    configurable: true,
                    get: function () {
                        return async function (sitekey, actionOptions) {
                            if (!actionOptions) {
                                if (!ensureInvisibleV2Container()) return await originalExecute(sitekey, actionOptions);
                            }

                            let config = await sndMsgSlvr('getConfig');
                            if (!config.enabledForRecaptchaV3) return await originalExecute(sitekey, actionOptions);
                            if (isBlackListedDomain(window.location.href, config)) return await originalExecute(sitekey, actionOptions);

                            let widgetId = createV3Widget(sitekey, actionOptions, '1');
                            return await waitForWidgetToken(widgetId);
                        };
                    },
                    set: function (fn) {
                        originalExecute = fn;
                    }
                });

                Object.defineProperty(enterprise, 'reset', {
                    configurable: true,
                    get: function () {
                        return function (widgetId) {
                            if (widgetId === undefined) {
                                let firstKey = Object.keys(___grecaptcha_cfg.clients)[0];
                                widgetId = firstKey.length ? firstKey[0] : 0;
                            }
                            resetCaptchaWidget('recaptcha', widgetId);
                            return originalReset(widgetId);
                        };
                    },
                    set: function (fn) {
                        originalReset = fn;
                    }
                });
            }
        });
    };

    /**
     * Registers the v3 widget that will receive the token, using the sitekey and the
     * page-supplied action name. Widget ids are unix seconds.
     *
     * @param {string} sitekey
     * @param {object} actionOptions  grecaptcha.execute()'s second argument ({action: "..."})
     * @param {string} [enterpriseFlag] '1' when called through grecaptcha.enterprise
     */
    let createV3Widget = function (sitekey, actionOptions, enterpriseFlag) {
        if (!sitekey) return;

        let widgetId = parseInt(Date.now() / 1000);

        // The badge element is the only visible part of a v3 widget; it becomes the
        // container the solver button is attached to.
        let badge = document.querySelector('.grecaptcha-badge');
        if (!badge.id) badge.id = 'recaptcha-badge-' + widgetId;

        // Google invokes a global function name (string) as callback; store the token in
        // the widget's DOM node so the executor above can pick it up.
        let callbackName = 'rv3ExecCallback' + widgetId;
        window[callbackName] = function (token) {
            getCaptchaWidgetButton('recaptcha', widgetId).dataset.response = token;
        };

        let widgetInfo = {
            captchaType: 'recaptcha',
            widgetId: widgetId,
            version: 'v3',
            sitekey: sitekey,
            action: actionOptions ? actionOptions.action : '',
            s: null,
            enterprise: enterpriseFlag ? true : false,
            callback: callbackName,
            containerId: badge.id
        };

        registerCaptchaWidget(widgetInfo);

        return widgetId;
    };

    /** Long-polls the widget node for the token written by the solver. */
    let waitForWidgetToken = function (widgetId) {
        return new Promise(function (resolve, reject) {
            let timer = setInterval(function () {
                let button = getCaptchaWidgetButton('recaptcha', widgetId);
                if (button && button.dataset.response) {
                    resolve(button.dataset.response);
                    clearInterval(timer);
                }
            }, 500);
        });
    };

    /**
     * For an invisible-v2 widget the badge is the only real DOM handle; point the
     * existing <captcha-widget> record at it. Returns whether such a widget exists.
     */
    let ensureInvisibleV2Container = function () {
        let widgets = document.querySelectorAll('head captcha-widget');

        for (let i = 0; i < widgets.length; i++) {
            if (widgets[i].dataset.version == 'v2_invisible') {
                let badge = document.querySelector('.grecaptcha-badge');
                badge.id = 'recaptcha-badge-' + widgets[i].dataset.widgetId;
                widgets[i].dataset.containerId = badge.id;
                return true;
            }
        }

        return false;
    };

    /** True when the current URL matches one of the newline-separated blacklist entries. */
    let isBlackListedDomain = function (url, config) {
        let matches = config.blackListDomain.split('\n').filter(function (domain) {
            return url.includes(domain);
        });
        return matches.length > 0;
    };

})();
