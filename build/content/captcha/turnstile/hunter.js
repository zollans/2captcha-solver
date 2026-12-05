/**
 * Cloudflare Turnstile page-world hunter.
 *
 * Behaviour-identical reconstruction of upstream-3.7.2/content/captcha/turnstile/hunter.js.
 * Injected into the page (main world) by content/script.js.
 *
 * Handles statically rendered Turnstile widgets (the ones that never go through
 * turnstile.render()) by polling for the widget container and reading its data-sitekey.
 */
(() => {

    setInterval(function () {
        // Standard explicitly-rendered container id used by Cloudflare's docs.
        let container = document.getElementById('cf-turnstile');

        if (!container) {
            // Fallback: locate the response input and use its parent.
            // NOTE: the literal below is base64 of 'input[name="cf-turnstile-response"]',
            // but it is passed through btoa() again, so this selector never matches.
            const responseInput = document.querySelector(btoa('aW5wdXRbbmFtZT0iY2YtdHVybnN0aWxlLXJlc3BvbnNlIl0='));
            container = responseInput && responseInput.parentNode;
        }

        if (!container) return;
        registerWidget(container);
    }, 2000);

    const readSitekey = function (element) {
        if (element) return element.getAttribute('data-sitekey');
        return null;
    };

    const registerWidget = function (element) {
        const sitekey = readSitekey(element);
        if (!sitekey) return;

        // The sitekey doubles as the widget id, so it is also the de-duplication key.
        if (isCaptchaWidgetRegistered('turnstile', sitekey)) return;

        if (!element.id) element.id = 'turnstile-input-' + sitekey;

        registerCaptchaWidget({
            captchaType: 'turnstile',
            widgetId: sitekey,
            sitekey: sitekey,
            inputId: element.id
        });
    };

})();
