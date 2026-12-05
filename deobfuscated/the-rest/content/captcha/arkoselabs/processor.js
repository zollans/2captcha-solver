/**
 * ArkoseLabs (FunCaptcha) processor.
 *
 * Deobfuscated from upstream-3.7.2/content/captcha/arkoselabs/processor.js.
 *
 * Widget discovery lives in arkoselabs/hunter.js (input[name='fc-token'], whose
 * value is a "pk=...|surl=...|..." string) and arkoselabs/interceptor.js (proxies
 * window.ArkoseEnforcement so the pkey/data/callback of programmatic widgets are
 * captured). This processor turns that widgetInfo into API parameters and writes
 * the returned token into the page's fc-token input.
 */
CaptchaProcessors.register({
    captchaType: 'arkoselabs',

    canBeProcessed: function (captchaInfo, settings) {
        if (!settings.enabledForArkoselabs) return false;
        if (!captchaInfo.pkey) return false;
        return true;
    },

    attachButton: function (captchaInfo, settings, $button) {
        let $input = $('#' + captchaInfo.inputId);
        $input.after($button);
    },

    clickButton: function (captchaInfo, settings, $button) {
        if (settings.autoSolveArkoselabs) $button.click();
    },

    // Arkose runs in an iframe on the site's origin; the token must be issued for
    // the top-level page, which is the referrer when we are inside that iframe.
    getOriginUrl: function () {
        const href = document.location.href;
        const referrer = document.referrer;
        return window.parent != window ? referrer : href;
    },

    getName: function (captchaInfo, settings) {
        return 'FunCaptcha';
    },

    getParams: function (captchaInfo, settings) {
        let params = {
            method: 'funcaptcha',
            pageurl: this.getOriginUrl(),
            publickey: captchaInfo.pkey,
        };
        if (captchaInfo.surl) params.surl = captchaInfo.surl;
        if (captchaInfo.data) params.data = JSON.parse(decodeURIComponent(captchaInfo.data));
        return params;
    },

    getParamsV2: function (captchaInfo, settings) {
        let params = {
            type: 'FunCaptchaTaskProxyless',
            websiteURL: this.getOriginUrl(),
            websitePublicKey: captchaInfo.pkey,
        };
        if (captchaInfo.surl) params.funcaptchaApiJSSubdomain = captchaInfo.surl;
        if (captchaInfo.data) params.data = JSON.parse(decodeURIComponent(captchaInfo.data));
        return params;
    },

    // Token injection: the answer is written straight into the fc-token input.
    onSolved: function (captchaInfo, solution) {
        $('#' + captchaInfo.inputId).val(solution);
    },

    getForm: function (captchaInfo) {
        return $('#' + captchaInfo.containerId).closest('form');
    },

    getCallback: function (captchaInfo) {
        return captchaInfo.callback;
    },
});
