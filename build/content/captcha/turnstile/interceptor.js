/**
 * Cloudflare Turnstile page-world interceptor.
 *
 * Behaviour-identical reconstruction of upstream-3.7.2/content/captcha/turnstile/interceptor.js.
 * Injected into the page (main world) by content/script.js.
 *
 * As soon as window.turnstile exists, it is replaced by a Proxy whose `render` trap records
 * the widget parameters and (deliberately) does NOT call the original renderer — the solver
 * fills in the token itself. See REPORT.md for the consequences of that behaviour.
 */
(() => {

    // window.turnstile is usually defined asynchronously by Cloudflare's api.js.
    let poll = setInterval(() => {
        if (window.turnstile) {
            wrapTurnstile();
            clearInterval(poll);
        }
    }, 1);

    const wrapTurnstile = function () {

        /**
         * turnstile.render(container, options)
         * @param {Array} args  [container, options] as passed by the page
         */
        const registerWidget = ([container, options]) => {
            // The response inputs live next to the container, so use the container's
            // parent as the DOM anchor the processor can address by id.
            const host = container.parentElement || container;
            if (!host.id) host.id = 'turnstile-input-' + options.sitekey;

            // Turnstile options accept a function or a global function name; the injected
            // validate.js calls window.turnstileCallback(token) after a solve.
            if (options.callback) window.turnstileCallback = options.callback;

            registerCaptchaWidget({
                captchaType: 'turnstile',
                widgetId: options.sitekey,
                sitekey: options.sitekey,
                pageurl: window.location.href,
                data: options.cData,
                pagedata: options.chlPageData,
                action: options.action,
                inputId: host.id
            });
        };

        window.turnstile = new Proxy(window.turnstile, {
            get: function (target, property) {
                if (property === 'render') {
                    return new Proxy(target[property], {
                        apply: (renderFn, thisArg, args) => {
                            registerWidget(args);
                            // NOTE: the real renderer is intentionally not called; the
                            // page receives null instead of a widget id.
                            return null;
                        }
                    });
                }
                return target[property];
            }
        });
    };

})();
