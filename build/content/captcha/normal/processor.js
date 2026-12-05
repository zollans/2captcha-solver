/**
 * Image ("normal") CAPTCHA processor.
 *
 * Deobfuscated from upstream-3.7.2/content/captcha/normal/processor.js
 * (javascript-obfuscator output). The obfuscator's string array, decoder and
 * rotation IIFE have been removed; every string below is the decoded literal.
 *
 * The widget itself is found by normal/hunter.js, which hands the framework a
 * widgetInfo object: { captchaType, widgetId, imageId, inputId, containerId,
 * base64 }. This processor only describes what to do with that object.
 */
CaptchaProcessors.register({
    captchaType: 'normal',

    canBeProcessed: function (captchaInfo, settings) {
        if (!settings.enabledForNormal) return false;
        return true;
    },

    // The solver button goes directly after the <input> the answer is typed into.
    attachButton: function (captchaInfo, settings, $button) {
        $('#' + captchaInfo.inputId).after($button);
    },

    clickButton: function (captchaInfo, settings, $button) {
        if (settings.autoSolveNormal) $button.click();
    },

    getName: function (captchaInfo, settings) {
        return 'Normal CAPTCHA (Image)';
    },

    // Legacy (v1) API: raw image upload as base64.
    getParams: function (captchaInfo, settings) {
        return {
            method: 'base64',
            body: captchaInfo.base64,
        };
    },

    // v2 (JSON API) equivalent.
    getParamsV2: function (captchaInfo, settings) {
        return {
            type: 'ImageToTextTask',
            body: captchaInfo.base64,
        };
    },

    // The answer is *typed* into the page's own input; there is no token to inject.
    onSolved: function (captchaInfo, answer) {
        let inputElement = document.getElementById(captchaInfo.inputId);
        inputElement.value = answer;
        // `data` is not part of EventInit and is ignored by the browser; only
        // the fact that an 'input' event bubbles matters to page frameworks.
        inputElement.dispatchEvent(new Event('input', {
            bubbles: true,
            data: answer,
        }));
    },

    getForm: function (captchaInfo) {
        return $('#' + captchaInfo.inputId).closest('form');
    },

    getCallback: function (captchaInfo) {
        return null;
    },
});
