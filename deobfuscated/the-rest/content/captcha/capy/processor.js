/**
 * Capy Puzzle processor.
 *
 * Deobfuscated from upstream-3.7.2/content/captcha/capy/processor.js.
 *
 * Widget discovery lives in capy/hunter.js: it looks for .capy-captcha, then for
 * a script src containing "/puzzle/get_js/?k=PUZZLE_" (the key and API origin are
 * taken from that URL), falling back to [name=capy_captchakey] on the page.
 */
CaptchaProcessors.register({
    captchaType: 'capy',

    canBeProcessed: function (captchaInfo, settings) {
        if (!settings.enabledForCapyPuzzle) return false;
        if (!captchaInfo.captchakey) return false;
        return true;
    },

    attachButton: function (captchaInfo, settings, $button) {
        let $helper = this.getHelper(captchaInfo);
        if ($helper.find('.captcha-solver').length !== 0) return;
        $button.css({
            width: $helper.outerWidth() + 'px',
        });
        $button[0].dataset.disposable = true;
        $helper.append($button);
    },

    clickButton: function (captchaInfo, settings, $button) {
        if (settings.autoSolveCapyPuzzle) $button.click();
    },

    getName: function () {
        return 'Capy Puzzle';
    },

    getParams: function (captchaInfo, settings) {
        return {
            method: 'capy',
            url: location.href,
            captchakey: captchaInfo.captchakey,
            apiServer: captchaInfo.apiServer,
        };
    },

    getParamsV2: function (captchaInfo, settings) {
        return {
            type: 'CapyTaskProxyless',
            websiteURL: location.href,
            websiteKey: captchaInfo.captchakey,
        };
    },

    // The service answers with three values; all three are written into the
    // hidden inputs the page's own submit handler reads.
    onSolved: function (captchaInfo, solution) {
        let $helper = this.getHelper(captchaInfo);
        $helper.find('input[name=capy_captchakey]').val(solution.captchakey);
        $helper.find('input[name=capy_challengekey]').val(solution.challengekey);
        $helper.find('input[name=capy_answer]').val(solution.answer);
    },

    getForm: function (captchaInfo) {
        return this.getHelper(captchaInfo).closest('form');
    },

    getCallback: function (captchaInfo) {
        return null;
    },

    getHelper: function (captchaInfo) {
        let $container = $('#' + captchaInfo.inputId);
        return $container.parent();
    },
});
