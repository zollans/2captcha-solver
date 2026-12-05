/**
 * GeeTest v3 ("gt + challenge") processor.
 *
 * Registered into the shared `CaptchaProcessors` registry (content/script.js). script.js polls
 * `captcha-widget` elements, calls canBeProcessed() / attachButton() / getParams() / getParamsV2() /
 * getName(), and after the solver returns a token calls onSolved() / getForm() / getCallback().
 *
 * The widget is discovered by content/captcha/geetest/interceptor.js, which hooks window.initGeetest
 * and registers {widgetId: gt, containerId: appendToSelector, gt, challenge, apiServer}.
 */
CaptchaProcessors.register({
  captchaType: 'geetest',

  canBeProcessed: function (widgetInfo, extConfig) {
    if (!extConfig.enabledForGeetest) return false;
    // containerId is the initGeetest `appendTo` target (an id, without '#').
    if (!$('#' + widgetInfo.containerId).length) return false;
    return true;
  },

  attachButton: function (widgetInfo, extConfig, button) {
    const helper = this.getHelper(widgetInfo);
    if (helper.find('.captcha-solver').length !== 0) return;
    button.css({ width: helper.outerWidth() + 'px' });
    // Marks the button as disposable: once it has counted an error it can no longer be retried.
    button[0].dataset.disposable = true;
    helper.append(button);
  },

  clickButton: function (widgetInfo, extConfig, button) {
    if (extConfig.autoSolveGeetest) button.click();
  },

  getName: function () {
    return 'GeeTest';
  },

  // Legacy (v1) API params. `url` is renamed to `pageurl` by Config.mapParams() before being sent.
  getParams: function (widgetInfo, extConfig) {
    let params = {
      method: 'geetest',
      url: location.href,
      gt: widgetInfo.gt,
      challenge: widgetInfo.challenge,
    };
    if (widgetInfo.apiServer) params.apiServer = widgetInfo.apiServer;
    return params;
  },

  // New (v2) API task body. `apiServer` becomes `geetestApiServerSubdomain` at task level.
  getParamsV2: function (widgetInfo, extConfig) {
    let task = {
      type: 'GeeTestTaskProxyless',
      websiteURL: location.href,
      gt: widgetInfo.gt,
      challenge: widgetInfo.challenge,
      version: 3,
    };
    if (widgetInfo.apiServer) task.geetestApiServerSubdomain = widgetInfo.apiServer;
    return task;
  },

  /**
   * Writes the 3 solved values into the hidden inputs of the injected helper form, then loads
   * validate.js, which re-points the page's own captchaObj.getValidate() at those same inputs so
   * the site's own submit handler picks the token up.
   */
  onSolved: function (widgetInfo, solution) {
    let helper = this.getHelper(widgetInfo);
    helper.find('input[name=geetest_challenge]').val(solution.geetest_challenge);
    helper.find('input[name=geetest_validate]').val(solution.geetest_validate);
    helper.find('input[name=geetest_seccode]').val(solution.geetest_seccode);

    let script = document.createElement('script');
    script.src = chrome.runtime.getURL('content/captcha/geetest/validate.js');
    document.body.append(script);
  },

  getForm: function (widgetInfo) {
    return this.getHelper(widgetInfo).closest('form');
  },

  // GeeTest v3 has no callback function to invoke; validate.js calls the page's own
  // captchaObjEvents.onSuccessCallback instead.
  getCallback: function (widgetInfo) {
    return null;
  },

  getHelper: function (widgetInfo) {
    let container = $('#' + widgetInfo.containerId),
      helper = container.find('.twcpt-geetest-helper');
    if (!helper.length) {
      helper = $(
        `
                <div class="twcpt-geetest-helper">
                    <div class="geetest_form">
                        <input type="hidden" name="geetest_challenge">
                        <input type="hidden" name="geetest_validate">
                        <input type="hidden" name="geetest_seccode">
                    </div>
                </div>
            `,
      ).appendTo(container);
    }
    return helper;
  },
});
