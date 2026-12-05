/**
 * hCaptcha — CaptchaProcessors adapter.
 *
 * PROVENANCE WARNING
 * ------------------
 * There is NO hCaptcha support in upstream-3.7.2: the snapshot contains no
 * content/captcha/hcaptcha/ directory, and upstream-3.7.2/manifest.json does not inject any
 * hCaptcha script. The requested path
 *   upstream-3.7.2/content/captcha/hcaptcha/processor.js
 * does not exist, so nothing could be deobfuscated there.
 *
 * This file is therefore a cleaned-up reconstruction of the only hCaptcha processor in the
 * repository — content/captcha/hcaptcha/processor.js of the v3.3.3 root tree — which was
 * shipped already readable (no string array / no control-flow flattening), so this is a
 * formatting + naming pass, not a decode. Behaviour is unchanged; selectors are verbatim.
 */
CaptchaProcessors.register({

    captchaType: 'hcaptcha',

    canBeProcessed: function (widget, config) {
        if (!config.enabledForHCaptcha) return false;

        // hCaptcha widgets are addressed purely by their container id.
        if (!$('#' + widget.containerId).length) return false;

        if (!widget.sitekey) return false;

        return true;
    },

    attachButton: function (widget, config, button) {
        let container = $('#' + widget.containerId);

        button.css({
            width: container.find('iframe').outerWidth() + 'px'
        });

        container.append(button);

        if (config.autoSolveHCaptcha) button.click();
    },

    /**
     * No method string here: background/background.js calls API[config.captchaType](params),
     * and TwoCaptcha#hcaptcha() adds method:'hcaptcha' itself (common/api.js).
     */
    getParams: function (widget, config) {
        return {
            url: location.href,
            sitekey: widget.sitekey,
        };
    },

    /** Token delivery: the response textarea and the iframe attribute, both by container. */
    onSolved: function (widget, answer) {
        let container = $('#' + widget.containerId);

        container.find('textarea').val(answer);
        container.find('iframe').attr('data-hcaptcha-response', answer);
    },

    getForm: function (widget) {
        return $('#' + widget.containerId).closest('form');
    },

    getCallback: function (widget) {
        return widget.callback;
    },

});
