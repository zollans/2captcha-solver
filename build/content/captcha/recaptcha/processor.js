/**
 * reCAPTCHA v2 / v2-invisible / v3 — CaptchaProcessors adapter.
 *
 * Behaviour-identical reconstruction of upstream-3.7.2/content/captcha/recaptcha/processor.js.
 * Runs in the content-script (isolated) world. CaptchaProcessors and the widget record
 * (see registerCaptchaWidget in content/core_helpers.js) are the only interfaces used here;
 * the widget record itself is produced by recaptcha/hunter.js and recaptcha/interceptor.js
 * in the page world.
 */
CaptchaProcessors.register({

    captchaType: 'recaptcha',

    /**
     * @param {object} widget  widget record: version, sitekey, action, s, enterprise,
     *                         callback, containerId, bindedButtonId
     * @param {object} config  extension settings
     */
    canBeProcessed: function (widget, config) {
        if (widget.version === 'v2' && !config.enabledForRecaptchaV2) return false;
        if (widget.version === 'v2_invisible' && !config.enabledForInvisibleRecaptchaV2) return false;
        if (widget.version === 'v3' && !config.enabledForRecaptchaV3) return false;

        let bound = this.getBindedElements(widget);
        return !(!bound.button && !bound.textarea);
    },

    /**
     * Places the solver button next to the widget.
     * v2 / v2_invisible: inside the (un-hidden) textarea's parent div.
     * v3: after the first <form> on the page, else in the same spot as v2.
     */
    attachButton: function (widget, config, button) {
        let bound = this.getBindedElements(widget);

        if (bound.textarea) {
            // g-recaptcha renders the response textarea inside a hidden wrapper;
            // un-hide its parent so the injected button is visible and sized.
            const textareaParent = bound.textarea.parent();
            textareaParent.css({height: 'auto', display: 'block'});
            textareaParent.parent().css({height: 'auto'});

            if (widget.version === 'v2' || widget.version === 'v2_invisible') {
                textareaParent.append(button);
            } else {
                const forms = $('form');
                forms.length ? forms.after(button) : textareaParent.append(button);
            }
        } else {
            bound.button.after(button);
        }
    },

    /** Auto-solve: click the injected solver button ourselves when the setting is on. */
    clickButton: function (widget, config, button) {
        if ((widget.version === 'v2' && config.autoSolveRecaptchaV2)
            || (widget.version === 'v2_invisible' && config.autoSolveInvisibleRecaptchaV2)
            || (widget.version === 'v3' && config.autoSolveRecaptchaV3)) {
            button.click();
        }
    },

    /**
     * Token delivery: write the answer into the g-recaptcha-response textarea.
     * Falls back to the widget's <form> when no textarea was bound to the widget.
     */
    onSolved: function (widget, answer) {
        let textarea = this.getBindedElements(widget).textarea;
        if (!textarea) {
            textarea = this.getForm(widget).find('textarea[name=g-recaptcha-response]');
        }
        textarea.val(answer);
    },

    getForm: function (widget) {
        let bound = this.getBindedElements(widget);
        if (bound.textarea) return bound.textarea.closest('form');
        return bound.button.closest('form');
    },

    /** Name of the global callback the page supplied to grecaptcha.render(). */
    getCallback: function (widget) {
        return widget.callback;
    },

    getName: function (widget, config) {
        const parts = ['reCAPTCHA'];
        if (widget.version === 'v3') parts.push('V3');
        else if (widget.version === 'v2_invisible') parts.push('V2 Invisible');
        else parts.push('V2');
        if (widget.enterprise) parts.push('Enterprise');
        return parts.join(' ');
    },

    /**
     * Legacy 2captcha.com HTTP-API parameters (method=userrecaptcha).
     * Kept for the "api" transport; the modern transport uses getParamsV2().
     */
    getParams: function (widget, config) {
        let params = {
            method: 'userrecaptcha',
            googlekey: widget.sitekey,
            url: location.href,
            invisible: 0,
            enterprise: 0,
            version: 'v2'
        };

        if (widget.version === 'v2_invisible') params.invisible = 1;
        if (widget.version === 'v3') {
            params.version = 'v3';
            params.score = config.recaptchaV3MinScore;
        }
        if (widget.action) params.action = widget.action;
        if (widget.s) params['data-s'] = widget.s;
        if (widget.enterprise) params.enterprise = 1;

        return params;
    },

    /** Modern 2captcha "createTask" parameters (proxyless). */
    getParamsV2: function (widget, config) {
        let params = {
            type: 'RecaptchaV2TaskProxyless',
            websiteKey: widget.sitekey,
            websiteURL: location.href
        };

        if (widget.enterprise) params.type = 'RecaptchaV2EnterpriseTaskProxyless';
        if (widget.version === 'v2_invisible') params.isInvisible = true;
        if (widget.version === 'v3') {
            params.type = 'RecaptchaV3TaskProxyless';
            params.minScore = config.recaptchaV3MinScore;
            if (widget.enterprise) params.isEnterprise = true;
        }
        if (widget.action) params.pageAction = widget.action;
        if (widget.s) params.recaptchaDataSValue = widget.s;

        return params;
    },

    /**
     * Resolves the DOM side of the widget:
     *  - bound to a submit button (bind= / bindedButtonId)  -> {button}
     *  - otherwise containerId (or the whole document)      -> {textarea}
     */
    getBindedElements: function (widget) {
        let elements = {button: null, textarea: null};

        if (widget.bindedButtonId) {
            let button = $('#' + widget.bindedButtonId);
            if (button.length) elements.button = button;
        } else {
            let textarea = $((widget.containerId ? '#' + widget.containerId + ' ' : '')
                + 'textarea[name=g-recaptcha-response]');
            if (textarea.length) elements.textarea = textarea;
        }

        return elements;
    }

});
