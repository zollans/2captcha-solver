/**
 * MTCaptcha processor.
 *
 * content/captcha/mt_captcha/interceptor.js installs a getter/setter for window.mtcaptchaConfig and
 * registers {sitekey, widgetId: <incrementing counter>}. The token is not written into a form: it is
 * pushed into the widget's iframe(s) via postMessage as {name: 'mt_captcha_answer', answer}.
 * The same interceptor listens for that message and copies the answer into
 * input[name=mtcaptcha-verifiedtoken] of whichever document receives it.
 */
CaptchaProcessors.register({
  captchaType: 'mt_captcha',

  canBeProcessed: function (widgetInfo, extConfig) {
    if (!extConfig.enabledForMTCaptcha) return false;
    return true;
  },

  attachButton: function (widgetInfo, extConfig, button) {
    let helper = this.getHelper(widgetInfo);
    // helper is a raw DOM element here, so querySelector (not jQuery find) is used.
    if (helper.querySelector('.captcha-solver')) return;
    button[0].dataset.disposable = true;
    $(helper).append(button);
    // Unlike the other processors this one clicks immediately instead of going through clickButton().
    if (extConfig.autoSolveMTCaptcha) button.click();
  },

  getName: function (widgetInfo, extConfig) {
    return 'MTCaptcha';
  },

  // Legacy (v1) API params. Note this one already uses `pageurl` (mapParams only renames `url`).
  getParams: function (widgetInfo, extConfig) {
    return { method: 'mt_captcha', pageurl: location.href, sitekey: widgetInfo.sitekey };
  },

  getParamsV2: function (widgetInfo, extConfig) {
    return {
      type: 'MtCaptchaTaskProxyless',
      websiteURL: location.href,
      websiteKey: widgetInfo.sitekey,
    };
  },

  /**
   * Token placement: (1) directly into input[name=mtcaptcha-verifiedtoken] in the top document,
   * if present; (2) postMessage'd into every iframe on the page, plus one level of "nested"
   * iframes. Note the nested step uses iframe.querySelectorAll('iframe'), which only searches DOM
   * descendants of the iframe *element* in the parent document and therefore never matches a real
   * same-origin child document -- it is effectively dead code.
   */
  onSolved: function (widgetInfo, solution) {
    const verifiedTokenInput = document.querySelector('input[name=mtcaptcha-verifiedtoken]');
    if (verifiedTokenInput) verifiedTokenInput.value = solution;

    const iframes = document.querySelectorAll('iframe');
    iframes &&
      iframes.forEach((iframe) => {
        this.setToken(iframe, solution);
        const nestedIframes = iframe.querySelectorAll('iframe');
        nestedIframes.forEach((nestedIframe) => {
          this.setToken(nestedIframe, solution);
        });
      });
  },

  setToken: function (iframe, solution) {
    iframe.contentWindow.postMessage({ name: 'mt_captcha_answer', answer: solution }, '*');
  },

  getForm: function (widgetInfo) {
    return this.getHelper(widgetInfo).closest('form');
  },

  getCallback: function (widgetInfo) {
    return null;
  },

  /**
   * Returns the parent of the *first* iframe on the page -- not necessarily an MTCaptcha frame and
   * not tied to widgetInfo at all. Throws if the page has no iframe.
   */
  getHelper: function (widgetInfo) {
    return document.querySelector('iframe').parentNode;
  },
});
