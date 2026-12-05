/**
 * Lemin CAPTCHA processor.
 *
 * content/captcha/lemin/interceptor.js hooks window.leminCroppedCaptcha and registers
 * {widgetId: captchaId, captchaId, apiServer, divId}, where captchaId is parsed out of the
 * ".../captcha/v1/cropped/CROPPED_<id>/" script URL and divId is the id of the parent of
 * .lemin-captcha-input-box.
 *
 * Lemin answers are not a plain string: the solution is {challenge_id, answer} and both halves are
 * written into separate hidden inputs.
 */
CaptchaProcessors.register({
  captchaType: 'lemin',

  canBeProcessed: function (widgetInfo, extConfig) {
    if (!extConfig.enabledForLemin) return false;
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
    if (extConfig.autoSolveLemin) button.click();
  },

  getName: function (widgetInfo, extConfig) {
    return 'Lemin CAPTCHA';
  },

  // Legacy (v1) API params; `url` -> `pageurl`, `captchaId` -> `captcha_id`, `divId` -> `div_id`,
  // `apiServer` -> `api_server` via Config.mapParams().
  getParams: function (widgetInfo, extConfig) {
    let params = {
      method: 'lemin',
      url: location.href,
      captchaId: widgetInfo.captchaId,
      divId: widgetInfo.divId,
    };
    if (widgetInfo.apiServer) params.apiServer = widgetInfo.apiServer;
    return params;
  },

  // v2 keeps captchaId/divId un-mapped and puts the custom host under leminApiServerSubdomain.
  getParamsV2: function (widgetInfo, extConfig) {
    let task = {
      type: 'LeminTaskProxyless',
      websiteURL: location.href,
      captchaId: widgetInfo.captchaId,
      divId: widgetInfo.divId,
    };
    if (widgetInfo.apiServer) task.leminApiServerSubdomain = widgetInfo.apiServer;
    return task;
  },

  onSolved: function (widgetInfo, { challenge_id, answer }) {
    let helper = this.getHelper(widgetInfo);
    helper.find('input[name=lemin_challenge_id]').val(challenge_id);
    helper.find('input[name=lemin_answer]').val(answer);
  },

  getForm: function (widgetInfo) {
    return this.getHelper(widgetInfo).closest('form');
  },

  getCallback: function (widgetInfo) {
    return null;
  },

  // The widget div itself, so the helper inputs land as siblings of the captcha box.
  getHelper: function (widgetInfo) {
    return $('#' + widgetInfo.divId).parent();
  },
});
