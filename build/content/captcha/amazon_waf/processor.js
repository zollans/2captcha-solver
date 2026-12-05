/**
 * Amazon WAF CAPTCHA processor.
 *
 * Deobfuscated from upstream-3.7.2/content/captcha/amazon_waf/processor.js.
 *
 * Widget discovery lives in amazon_waf/interceptor.js: it proxies the
 * CaptchaScript object the AWS scripts publish and calls
 * registerCaptchaWidget({ captchaType:'amazon_waf', inputId, widgetId, pageurl,
 * sitekey, iv, context, challenge_script, captcha_script }).
 */
CaptchaProcessors.register({
    captchaType: 'amazon_waf',

    canBeProcessed: function (captchaInfo, settings) {
        if (!settings.enabledForAmazonWaf) return false;
        if (!captchaInfo.sitekey) return false;
        return true;
    },

    attachButton: function (captchaInfo, settings, $button) {
        let $helper = this.getHelper(captchaInfo);
        if ($helper.find('.captcha-solver').length !== 0) return;
        $button.css({
            width: $helper.outerWidth() + 'px',
        });
        // Marks the button so the framework knows to drop it when the widget dies.
        $button[0].dataset.disposable = true;
        $helper.append($button);
    },

    clickButton: function (captchaInfo, settings, $button) {
        if (settings.autoSolveAmazonWaf) $button.click();
    },

    getName: function (captchaInfo, settings) {
        return 'Amazon WAF';
    },

    getParams: function (captchaInfo, settings) {
        return {
            method: 'amazon_waf',
            sitekey: captchaInfo.sitekey,
            pageurl: location.href,
            context: captchaInfo.context,
            challenge_script: captchaInfo.challenge_script,
            captcha_script: captchaInfo.captcha_script,
            iv: captchaInfo.iv,
        };
    },

    getParamsV2: function (captchaInfo, settings) {
        return {
            type: 'AmazonTaskProxyless',
            websiteURL: location.href,
            websiteKey: captchaInfo.sitekey,
            context: captchaInfo.context,
            challenge_script: captchaInfo.challenge_script,
            captcha_script: captchaInfo.captcha_script,
            iv: captchaInfo.iv,
        };
    },

    onSolved: function (captchaInfo, solution) {
        let $helper = this.getHelper(captchaInfo);

        // The page's own hidden challenge field, when AWS rendered one inline.
        const $challengeInput = $helper.find('challenge.input');
        if ($challengeInput.length) $challengeInput.val(solution.captcha_voucher);

        // Create the hidden fields this extension uses as its token carriers,
        // then hand them over to validate.js, which patches the AWS API.
        if (!$helper.find('.twcpt-amazon_waf-helper').length) {
            $('\n                <div class="twcpt-amazon_waf-helper">                  \n                    <input type="hidden" name="amazon_waf_captcha_voucher">                   \n                    <input type="hidden" name="amazon_waf_existing_token">                   \n                </div>\n            ').appendTo($helper);
        }

        $helper.find('input[name=amazon_waf_captcha_voucher]').val(solution.captcha_voucher);
        $helper.find('input[name=amazon_waf_existing_token]').val(solution.existing_token);

        // Injects window.AwsWafIntegration.getToken/hasToken overrides and calls
        // ChallengeScript.submitCaptcha(...) from the page context.
        let script = document.createElement('script');
        script.src = chrome.runtime.getURL('content/captcha/amazon_waf/validate.js');
        document.body.append(script);
    },

    getForm: function (captchaInfo) {
        return this.getHelper(captchaInfo).closest('form');
    },

    getCallback: function (captchaInfo) {
        return null;
    },

    // The button is docked to the parent of the widget container, not the
    // container itself.
    getHelper: function (captchaInfo) {
        let $container = $('#' + captchaInfo.inputId);
        return $container.parent();
    },
});
