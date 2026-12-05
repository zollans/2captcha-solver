/**
 * reCAPTCHA audio challenge — CaptchaProcessors adapter.
 *
 * Behaviour-identical reconstruction of upstream-3.7.2/content/captcha/recaptcha_audio/processor.js.
 * Runs in the content-script (isolated) world.
 *
 * The widget record is produced by recaptcha_audio/hunter.js (page world): it harvests the
 * audio mp3 from the audio challenge, base64-encodes it and publishes
 * {captchaType:'recaptcha_audio', widgetId:<timestamp>, containerId:'help-button-holder-<ts>',
 *  body:<base64>, lang:<document.documentElement.lang>}.
 */
CaptchaProcessors.register({

    captchaType: 'recaptcha_audio',

    canBeProcessed: function (widget, config) {
        if (!config.enabledForRecaptchaAudio) return false;
        if (!widget.body) return false;
        return true;
    },

    /**
     * The audio widget lives in a floating "help" button holder; the solver button is a
     * sibling of <body> (closest('body').after()) rather than a child of the widget.
     */
    attachButton: function (widget, config, button) {
        const helpContainer = $('#' + widget.containerId).closest('body');
        helpContainer.after(button);
    },

    clickButton: function (widget, config, button) {
        button.click();
    },

    /** Types the recognised answer into the audio input and submits it. */
    onSolved: function (widget, answer) {
        // `.then()` is called with no handlers, so this is fire-and-forget.
        this.inputAnswer(answer).then();
    },

    inputAnswer: async function (answer) {
        const input = document.querySelector('#audio-response');
        input.value = answer;
        input.dispatchEvent(new Event('input', {bubbles: true, data: answer}));

        await this.delay(100);

        const verifyButton = document.querySelector('#recaptcha-verify-button');
        verifyButton.click();
    },

    getForm: function (widget) {
        const container = document.getElementById(widget.containerId);
        return container.closest('form');
    },

    getCallback: function (widget) {
        return widget.callback;
    },

    getName: function (widget, config) {
        return 'reCAPTCHA Audio';
    },

    /** Legacy HTTP-API parameters. */
    getParams: function (widget, config) {
        return {
            type: 'audio',
            body: widget.body,
            lang: widget.lang
        };
    },

    /** Modern createTask parameters. */
    getParamsV2: function (widget, config) {
        return {
            method: 'AudioTask',
            body: widget.body,
            lang: widget.lang
        };
    },

    delay: function (ms) {
        return new Promise(resolve => window.setTimeout(resolve, ms));
    }

});
