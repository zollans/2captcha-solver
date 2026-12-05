/**
 * KeyCaptcha processor.
 *
 * content/captcha/keycaptcha/hunter.js polls (every 2s) for #div_for_keycaptcha, evals the inline
 * page script that contains `s_s_c_user_id`, and registers
 * {widgetId: 0, containerId: 'div_for_keycaptcha', userId, sessionId, webServerSign,
 *  webServerSign2, captchaFieldId, submitButtonId}.
 *
 * Unlike the other four, the solution is a plain string written into the site's own field
 * (#<captchaFieldId>) and the helper is dropped next to the captcha div by attachButton().
 */
CaptchaProcessors.register({
  captchaType: 'keycaptcha',

  // Dead leftovers kept for object-shape parity with the original; never read by script.js.
  div: null,
  params: null,

  canBeProcessed: function (widgetInfo, extConfig) {
    if (!extConfig.enabledForKeycaptcha) return false;
    // Without the field id there is nowhere to write the token, so no button is shown.
    if (!widgetInfo.captchaFieldId) return false;
    return true;
  },

  attachButton: function (widgetInfo, extConfig, button) {
    // Inserted as a sibling of the captcha container; no width is copied from the widget.
    $('#' + widgetInfo.containerId).after(button);
  },

  clickButton: function (widgetInfo, extConfig, button) {
    if (extConfig.autoSolveKeycaptcha) button.click();
  },

  getName: function (widgetInfo, extConfig) {
    return 'KeyCaptcha';
  },

  // Legacy (v1) API params; `url` -> `pageurl` via Config.mapParams(). The s_s_c_* names are
  // already in the wire format 2captcha expects.
  getParams: function (widgetInfo, extConfig) {
    return {
      method: 'keycaptcha',
      url: location.href,
      s_s_c_user_id: widgetInfo.userId,
      s_s_c_session_id: widgetInfo.sessionId,
      s_s_c_web_server_sign: widgetInfo.webServerSign,
      s_s_c_web_server_sign2: widgetInfo.webServerSign2,
    };
  },

  getParamsV2: function (widgetInfo, extConfig) {
    return {
      type: 'KeyCaptchaTaskProxyless',
      websiteURL: location.href,
      s_s_c_user_id: widgetInfo.userId,
      s_s_c_session_id: widgetInfo.sessionId,
      s_s_c_web_server_sign: widgetInfo.webServerSign,
      s_s_c_web_server_sign2: widgetInfo.webServerSign2,
    };
  },

  /**
   * Token placement: remove the captcha div, drop the vendor script, then write the raw answer
   * string into #<captchaFieldId>.
   */
  onSolved: function (widgetInfo, solution) {
    $('#' + widgetInfo.containerId).remove();
    this.removeScript();
    $('#' + widgetInfo.captchaFieldId).val(solution);
  },

  getForm: function (widgetInfo) {
    return $('#' + widgetInfo.captchaFieldId).closest('form');
  },

  getCallback: function (widgetInfo) {
    return null;
  },

  /**
   * Removes the KeyCaptcha vendor <script> (//backs.keycaptcha.com/swfs/cap.js) from body.
   *
   * The membership test below is `src.indexOf(url)` used directly as a condition, not
   * `!== -1`. That inverts the intent: indexOf() === 0 (meaning the src *is* the vendor script,
   * i.e. the one that should be removed) is falsy, while -1 (no match at all) is truthy. The first
   * script whose src merely does not *start* with the vendor URL therefore gets removed instead.
   * Reproduced verbatim; see REPORT.md.
   */
  removeScript: function () {
    let vendorScriptUrl = '//backs.keycaptcha.com/swfs/cap.js',
      scripts = $('body').find('script');
    for (let i = 0; i < scripts.length; i++) {
      let src = scripts.eq(i).attr('src');
      if (typeof src == 'string' && src.indexOf(vendorScriptUrl)) {
        scripts.eq(i).remove();
        break;
      }
    }
  },
});
