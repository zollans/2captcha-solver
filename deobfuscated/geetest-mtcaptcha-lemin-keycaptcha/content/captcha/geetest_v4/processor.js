/**
 * GeeTest v4 processor.
 *
 * Widget discovery is done by content/captcha/geetest_v4/interceptor.js, which hooks the v4 loader
 * and registers {widgetId: captchaId, captchaId}. Nothing else is registered -- in particular there
 * is no containerId and no apiServer, so getHelper() has to use a page-wide class selector.
 */
CaptchaProcessors.register({
  captchaType: 'geetest_v4',

  canBeProcessed: function (widgetInfo, extConfig) {
    // Only the global toggle is checked: no check that the widget element is actually present.
    if (!extConfig.enabledForGeetest_v4) return false;
    return true;
  },

  attachButton: function (widgetInfo, extConfig, button) {
    let helper = this.getHelper(widgetInfo);
    if (helper.find('.captcha-solver').length !== 0) return;
    button.css({ width: helper.outerWidth() + 'px' });
    button[0].dataset.disposable = true;
    helper.append(button);
  },

  clickButton: function (widgetInfo, extConfig, button) {
    if (extConfig.autoSolveGeetest_v4) button.click();
  },

  getName: function () {
    return 'GeeTest V4';
  },

  // Legacy (v1) API params; `url` -> `pageurl` and `captchaId` -> `captcha_id` via Config.mapParams().
  getParams: function (widgetInfo, extConfig) {
    return { method: 'geetest_v4', url: location.href, captchaId: widgetInfo.captchaId };
  },

  // v4 sends the id nested under initParameters instead of a top-level `captcha_id`.
  getParamsV2: function (widgetInfo, extConfig) {
    let task = {
      type: 'GeeTestTaskProxyless',
      websiteURL: location.href,
      initParameters: { captcha_id: widgetInfo.captchaId },
      version: 4,
    };
    // Never taken in practice: the v4 interceptor never registers an apiServer.
    if (widgetInfo.apiServer) task.geetestApiServerSubdomain = widgetInfo.apiServer;
    return task;
  },

  /**
   * Writes the 5 solved values into the helper inputs, then loads validate.js, which fires
   * window.captchaObjEventsV4.onSuccess() -- the page's own success handler -- so the site's
   * submit logic runs. The actual token object is produced by the interceptor's getValidate() proxy,
   * which returns these inputs once input[name=captcha_id] is non-empty.
   */
  onSolved: function (widgetInfo, solution) {
    let helper = this.getHelper(widgetInfo);
    helper.find('input[name=captcha_id]').val(solution.captcha_id);
    helper.find('input[name=lot_number]').val(solution.lot_number);
    helper.find('input[name=pass_token]').val(solution.pass_token);
    helper.find('input[name=gen_time]').val(solution.gen_time);
    helper.find('input[name=captcha_output]').val(solution.captcha_output);

    let script = document.createElement('script');
    script.src = chrome.runtime.getURL('content/captcha/geetest_v4/validate.js');
    document.body.append(script);
  },

  getForm: function (widgetInfo) {
    return this.getHelper(widgetInfo).closest('form');
  },

  getCallback: function (widgetInfo) {
    return null;
  },

  /**
   * Note: widgetInfo is ignored. The helper is always attached to the first `.geetest_captcha`
   * element on the page, so multiple v4 widgets on one page share (and fight over) one helper.
   */
  getHelper: function (widgetInfo) {
    let container = $('.geetest_captcha'),
      helper = container.find('.twcpt-geetest_v4-helper');
    if (!helper.length) {
      helper = $(
        `
                <div class="twcpt-geetest_v4-helper">
                    <input type="hidden" name="captcha_id">
                    <input type="hidden" name="lot_number">
                    <input type="hidden" name="pass_token">
                    <input type="hidden" name="gen_time">
                    <input type="hidden" name="captcha_output">
                </div>
            `,
      ).appendTo(container);
    }
    return helper;
  },
});
