/**
 * FriendlyCaptcha hunter.
 *
 * Deobfuscated from upstream-3.7.2/content/captcha/friendly_captcha/hunter.js.
 *
 * The upstream directory ships no processor for this type, only this hunter, so
 * the widget is registered but nothing here ever solves it. There is no widget
 * JS API to hook either: detection is purely attribute based.
 */
(() => {
    // Converts the found element into the widgetInfo the framework expects.
    // (The original declared this after the timer; it is only reached once the
    // interval fires, so order is irrelevant.)
    let toWidgetInfo = function (element) {
        if (!element.id) element.id = 'friendly_captcha-' + Date.now();
        return {
            captchaType: 'friendly_captcha',
            widgetId: 0,
            containerId: element.id,
            // Always read from data-sitekey, even when matched via data-apikey.
            sitekey: element.getAttribute('data-sitekey'),
        };
    };

    setInterval(function () {
        let element =
            document.querySelector('[data-sitekey]') ||
            document.querySelector('[data-apikey]');
        if (!element) return;
        if (isCaptchaWidgetRegistered('friendly_captcha', 0)) return;
        let widgetInfo = toWidgetInfo(element);
        registerCaptchaWidget(widgetInfo);
    }, 300);
})();
