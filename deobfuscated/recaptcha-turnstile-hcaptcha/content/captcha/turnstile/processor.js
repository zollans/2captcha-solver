/**
 * Cloudflare Turnstile — CaptchaProcessors adapter.
 *
 * Behaviour-identical reconstruction of upstream-3.7.2/content/captcha/turnstile/processor.js.
 * Runs in the content-script (isolated) world.
 *
 * Widget record (built by turnstile/interceptor.js on turnstile.render(), or by
 * turnstile/hunter.js for statically rendered widgets):
 *   {captchaType:'turnstile', widgetId:<sitekey>, sitekey, pageurl, data:<cData>,
 *    pagedata:<chlPageData>, action, inputId}
 * `inputId` is the id of the element that hosts the response input; the extension reads
 * the widget DOM through $('#'+inputId).parent() (see getHelper).
 */
CaptchaProcessors.register({

    captchaType: 'turnstile',

    canBeProcessed: function (widget, config) {
        if (!config.enabledForTurnstile) return false;
        if (!widget.sitekey) return false;
        return true;
    },

    attachButton: function (widget, config, button) {
        const helper = this.getHelper(widget);

        // A button may already have been attached for this container.
        if (helper.find('.captcha-solver').length !== 0) return;

        button.css({width: helper.outerWidth() + 'px'});
        button[0].dataset.disposable = true;
        helper.append(button);
    },

    clickButton: function (widget, config, button) {
        if (config.autoSolveTurnstile) button.click();
    },

    getName: function (widget, config) {
        return 'Cloudflare Turnstile';
    },

    /** Legacy HTTP-API parameters (the service method string is "turnstile"). */
    getParams: function (widget, config) {
        return {
            method: 'turnstile',
            url: location.href,
            sitekey: widget.sitekey,
            pageurl: widget.pageurl,
            data: widget.data,
            pagedata: widget.pagedata,
            action: widget.action,
            userAgent: navigator.userAgent
        };
    },

    /** Modern createTask parameters. */
    getParamsV2: function (widget, config) {
        return {
            type: 'TurnstileTaskProxyless',
            websiteURL: location.href,
            websiteKey: widget.sitekey,
            data: widget.data,
            pagedata: widget.pagedata,
            action: widget.action,
            userAgent: navigator.userAgent
        };
    },

    /**
     * Token delivery. Turnstile has no response textarea of its own, so the answer is
     * written into every response input found inside the widget, plus a freshly injected
     * hidden "token" input; the page callback is then invoked by injecting
     * content/captcha/turnstile/validate.js into the page world.
     */
    onSolved: function (widget, answer) {
        const helper = this.getHelper(widget);

        this.setValueInput(helper, 'input[name="cf-turnstile-response"]', answer);
        this.setValueInput(helper, 'input[name="g-recaptcha-response"]', answer);

        // Exact HTML literal from the original bundle (whitespace included).
        $('<div class="twcpt-turnstile-helper">\n                <input type="hidden" name="token">\n            </div>\n        ').appendTo(helper);

        document.querySelector('.twcpt-turnstile-helper input').value = answer;

        let script = document.createElement('script');
        script.src = chrome.runtime.getURL('content/captcha/turnstile/validate.js');
        document.body.append(script);
    },

    /** Writes `value` into every element matching `selector` inside `helper`. */
    setValueInput(helper, selector, value) {
        let input = helper.find(selector);
        if (input && input.length) input.val(value);
    },

    getForm: function (widget) {
        return this.getHelper(widget).closest('form');
    },

    /** Turnstile callbacks are invoked through validate.js, not through a stored name. */
    getCallback: function (widget) {
        return null;
    },

    /** The response inputs are siblings of the element that hosts the widget. */
    getHelper: function (widget) {
        let host = $('#' + widget.inputId);
        return host.parent();
    }

});
