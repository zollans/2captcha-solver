/**
 * Yandex SmartCaptcha processor.
 *
 * Deobfuscated from upstream-3.7.2/content/captcha/yandex/processor.js.
 *
 * Widget discovery lives in yandex/hunter.js (input[name='smart-token'], sitekey
 * read from the captcha iframe's ?sitekey= query parameter) and
 * yandex/interceptor.js (proxies window.smartCaptcha).
 */
CaptchaProcessors.register({
    captchaType: 'yandex',

    canBeProcessed: function (captchaInfo, settings) {
        if (!settings.enabledForYandex) return false;
        if (!captchaInfo.sitekey) return false;
        return true;
    },

    attachButton: function (captchaInfo, settings, $button) {
        let $helper = this.getHelper(captchaInfo, settings);
        if ($helper.find('.captcha-solver').length !== 0) return;
        $button.css({
            width: $helper.outerWidth() + 'px',
        });
        $button[0].dataset.disposable = true;
        $helper.append($button);
    },

    clickButton: function (captchaInfo, settings, $button) {
        if (settings.autoSolveYandex) $button.click();
    },

    getName: function (captchaInfo, settings) {
        return 'Yandex Smart Captcha';
    },

    getParams: function (captchaInfo, settings) {
        return {
            method: 'yandex',
            url: location.href,
            sitekey: captchaInfo.sitekey,
        };
    },

    getParamsV2: function (captchaInfo, settings) {
        return {
            type: 'YandexSmartCaptchaTaskProxyless',
            websiteKey: captchaInfo.sitekey,
            websiteURL: location.href,
        };
    },

    // Token injection into every smart-token field the helper contains.
    onSolved: function (captchaInfo, solution, settings) {
        let $helper = this.getHelper(captchaInfo, settings);
        $helper.find('input[name=smart-token]').each(function () {
            $(this).val(solution);
        });
    },

    getForm: function (captchaInfo) {
        // NOTE: settings is not forwarded here, so getHelper() dereferences
        // undefined.buttonPosition if this is ever called (see REPORT.md).
        return this.getHelper(captchaInfo).closest('form');
    },

    getCallback: function (captchaInfo) {
        return null;
    },

    getHelper: function (captchaInfo, settings) {
        // For the "fixed" (floating badge) button position the widget is not in
        // the form at all, so the button is docked to the document body.
        if (settings.buttonPosition === 'fixed') return $(document.body);
        let $container = $('#' + captchaInfo.inputId);
        return $container.parent();
    },
});
