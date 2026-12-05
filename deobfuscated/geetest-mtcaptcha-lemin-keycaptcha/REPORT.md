# geetest-mtcaptcha-lemin-keycaptcha — deobfuscation report

Readable reconstructions of five `javascript-obfuscator` processors from `upstream-3.7.2`:

| Captcha | Original | Reconstruction |
| --- | --- | --- |
| GeeTest v3 | `content/captcha/geetest/processor.js` | `content/captcha/geetest/processor.js` |
| GeeTest v4 | `content/captcha/geetest_v4/processor.js` | `content/captcha/geetest_v4/processor.js` |
| MTCaptcha | `content/captcha/mt_captcha/processor.js` | `content/captcha/mt_captcha/processor.js` |
| Lemin | `content/captcha/lemin/processor.js` | `content/captcha/lemin/processor.js` |
| KeyCaptcha | `content/captcha/keycaptcha/processor.js` | `content/captcha/keycaptcha/processor.js` |

## Scope and method

Every file uses the same obfuscation: one rotated string array (`aNN_0x…`), a decoder
`function (_index) { return array[_index - offset]; }` aliased into each function scope, hex-index
calls (`_0x2cb868(0x100)`) in place of literals, and bracket property access (`obj['find']`).

Decoding was mechanical rather than by eye: the string-array function, the decoder and the rotation
IIFE were evaluated in a `vm` sandbox (only those three pieces, never the processor body), then every
`alias(0xNN)` call site was replaced with the resulting literal and the module was re-printed with
prettier. The five processors resolved **100 %** of their lookups (39/41/27/28/36 array entries,
0 unresolved), so no string constant in these files is guessed. Identifiers were then renamed by
hand against the call sites in `content/script.js`.

Equivalence was not assumed. A harness runs the shipped file and the reconstruction side by side in
identical mocked environments (`$`, `document`, `chrome`, `location`, plus a recording `Proxy` for
every jQuery/DOM object) and diffs, per method, the full ordered log of property reads, writes and
calls plus the returned value, under two mock profiles (`length === 0` and `length === 1` so both
sides of each emptiness guard are exercised). Result: **all five equivalent**. A mutation test
confirms the harness is sensitive — changing one selector, one whitespace character inside the
injected helper HTML, one `postMessage` field, or one API `type` string each produces failures.
See “Verification” at the end.

The token written by each processor is *the* contract with the site, so the exact strings,
selectors and message names below are quoted from the decoded output, not paraphrased.

## 1. Message protocol

The processors themselves speak **no** messages and make **no** network calls. They are pure
callbacks on an object registered into the shared registry; `content/script.js` drives them and owns
all messaging. A processor may only touch the DOM/jQuery passed in and `chrome.runtime.getURL`.

### 1.1 Registry contract (`content/script.js`)

`CaptchaProcessors.register({ captchaType, … })` stores the object in `CaptchaProcessors.list`.
`script.js` calls, in this order:

| Call | When |
| --- | --- |
| `canBeProcessed(widgetInfo, extConfig)` | every 2000 ms poll, per `captcha-widget` not yet `data-loaded` |
| `attachButton(widgetInfo, extConfig, button)` | once, only when `buttonPosition !== 'fixed'` |
| `clickButton(widgetInfo, extConfig, button)` | immediately after attach, for auto-solve — only if the processor defines it (`typeof … === 'function'`); MTCaptcha does not |
| `getName(widgetInfo, extConfig)` | for display only |
| `getParams(widgetInfo, extConfig)` | legacy params, on registration *and* again on each manual click |
| `getParamsV2(widgetInfo, extConfig)` | v2 task body, on registration only |
| `onSolved(widgetInfo, response.code, extConfig)` | after the solver returns |
| `getCallback(widgetInfo)` | after `onSolved`; all five return `null` |
| `getForm(widgetInfo)` | only when `autoSubmitForms` is on |

`widgetInfo` is `captcha-widget`'s `dataset` with the strings `'null'`, `'false'`, `'true'`
converted to `null`, `false`, `true` (`prepareWidgetInfo`). `extConfig` is the full settings object
(`Config.getAll()`), including `apiKey`, the `enabledFor*` / `autoSolve*` flags, `buttonPosition`,
`autoSubmitForms`, `submitFormsDelay`, `repeatOnErrorTimes`, `repeatOnErrorDelay`.

### 1.2 Content → background

A long-lived port named `content` (`chrome.runtime.connect({ name: 'content' })`). Two message
shapes:

```js
// sent once per newly attached widget, from the 2000 ms poll
background.postMessage({
  name: 'update',
  command: '2captcha-devtools',
  data: {
    captchaType: 'geetest' | 'geetest_v4' | 'mt_captcha' | 'lemin' | 'keycaptcha',
    captchaName: '<getName()>',
    params:     { key: <apiKey>, method: <captchaType>, ...<getParams() after Config.mapParams()>, json: 1 },
    params_v2:  { clientKey: <apiKey>, task: <getParamsV2()> }
  }
}, '*');

// sent on button click (or on a page-bridge 'solve' request)
background.postMessage({ action: 'solve', captchaType, widgetId, params: <getParams() mapped> });
```

Note the ordering in `params`: `method: captchaType` is written first and then overwritten by the
spread of the mapped `getParams()` result, so the value on the wire is the processor's own
`method` literal (`'geetest'`, `'geetest_v4'`, `'mt_captcha'`, `'lemin'`, `'keycaptcha'`).
`Config.mapParams(params, method)` renames keys: `url → pageurl`, `captchaId → captcha_id`,
`divId → div_id`, `apiServer → api_server`, `callback → pingback`, and (only for `userrecaptcha`,
`funcaptcha`, `capy`) `sitekey → googlekey`; `proxy` is flattened to `proxy`/`proxytype`.

### 1.3 Background → content

The background (`background/background.js`) resolves `self['content_' + action]` — i.e.
`content_solve(request)` in `service_worker.js`, which is `API[request.action](request.params)` and
returns `{ captchaId, code }` (`common/api.js`: `send()` then `waitForResult()`; every request is
made with `json=1`, and `request` is returned as-is, so `code` is a string for most methods but an
object for Lemin).

```js
// success
{ action: 'solve', request: {...original request...}, response: { captchaId, code } }
// failure
{ action: 'solve', request: {...}, error: '<error.message>' }
```

`error.message` values originate in `common/api.js`: `API_CONNECTION_ERROR`,
`API_HTTP_CODE_<status>`, `API_INCORRECT_RESPONSE`, any `ERROR_*` string returned by 2captcha
(`status !== 0` → `throw new Error(request)`), and `Timeout <n> seconds reached`.

### 1.4 Page bridge (web page → extension)

Pages talk to the extension through DOM elements, polled every 200 ms:

```
body > solver-ext-messages > solver-ext-message[data-action][data-message-id][data-data][data-received]
```

* `data-action="getConfig"` → response is the whole config object.
* `data-action="solve"` → `data-data` is `encodeURIComponent(JSON.stringify({captchaType, widgetId, params}))`,
  forwarded to the background with the element's `data-message-id`; the reply is delivered via
  `respondToWebPageMessage` and written back as `dataset.response`.
* `data-action="getRecaptchaV3InterceptorInfo"` → `{ extId, i18n: {solving, solved} }`.
* anything else → `{ error: 'unknown_action' }`.

Responses are always `dataset.response = encodeURIComponent(JSON.stringify({ response: <code> } | { error: <msg> }))`.

The `response.code` handed to `onSolved` is therefore a **string** for GeeTest v3/v4, MTCaptcha and
KeyCaptcha, and an **object `{ challenge_id, answer }`** for Lemin — which is exactly what each
`onSolved` assumes.

### 1.5 Button states

`createSolverButton` emits `<div class="captcha-solver captcha-solver_<position>" data-state="ready"
data-captcha-type="…" data-widget-id="…">`. States: `ready`, `solving`, `solved`, `error`
(`changeSolverButtonState` sets `data-state`, rewrites `.captcha-solver-info` text, and increments
`dataset.countErrors` **every time** the state is set to `error`).

## 2. Per captcha type

Nothing below is inferred from the vendor's current docs; every selector, attribute and field name
was read out of the decoded code. Where a fact comes from a sibling file (`interceptor.js`,
`hunter.js`, `validate.js`) the file is named.

### 2.1 GeeTest v3 — `captchaType: "geetest"`

* **Widget found by** `content/captcha/geetest/interceptor.js`, which replaces `window.initGeetest`
  with a getter/setter pair and, from the config object passed to `initGeetest`, calls
  `registerCaptchaWidget({captchaType:'geetest', widgetId: gt, containerId: appendToSelector,
  gt, challenge, apiServer: api_server || null})`. De-duplicated on `challenge || gt`.
  `containerId` is an element **id without `#`** (a generated `antcpt<random>` id if the init config
  passed an element without one).
* **Parameters read** (all from `widgetInfo`, i.e. `captcha-widget.dataset`):
  `containerId` → `$('#' + containerId)`; `gt`; `challenge`; `apiServer`.
* **Helper**: `$('#<containerId>').find('.twcpt-geetest-helper')`, else the HTML
  `<div class="twcpt-geetest-helper"><div class="geetest_form">` plus three hidden inputs
  `geetest_challenge`, `geetest_validate`, `geetest_seccode`, `.appendTo(container)`.
* **API method string**: `"geetest"` (legacy) / task `type: "GeeTestTaskProxyless"` with `version: 3`.
  Legacy body: `{method:'geetest', url, gt, challenge, [apiServer]}`; v2 body:
  `{type, websiteURL, gt, challenge, version:3, [geetestApiServerSubdomain]}`.
* **Token written**: three `val()` calls into the helper inputs above —
  `solution.geetest_challenge`, `.geetest_validate`, `.geetest_seccode` — then
  `<script src=chrome.runtime.getURL("content/captcha/geetest/validate.js")>` appended to
  `document.body`. That script rebinds `captchaObj.getValidate` to
  `() => ({geetest_challenge: document.querySelector('input[name=geetest_challenge]').value, …})`
  (document-wide, not helper-scoped) and then calls
  `window.captchaObjEvents.onSuccessCallback(captchaObj)` if defined, so the site's own submit path
  reads the injected values.

### 2.2 GeeTest v4 — `captchaType: "geetest_v4"`

* **Widget found by** `content/captcha/geetest_v4/interceptor.js`; it registers only
  `{captchaType:'geetest_v4', widgetId: captchaId, captchaId}`. There is **no** `containerId` and
  **no** `apiServer`. The captcha id comes from the v4 loader
  (`//gcaptcha4.geetest.com/load` script `src` / the `initGeetest4` config).
* **Parameters read**: `captchaId` only.
* **Helper**: `$('.geetest_captcha')` — a **page-wide** class selector; `widgetInfo` is ignored.
  Class `.twcpt-geetest_v4-helper`, containing hidden inputs `captcha_id`, `lot_number`,
  `pass_token`, `gen_time`, `captcha_output`.
* **API method string**: `"geetest_v4"` / `type: "GeeTestTaskProxyless"` with `version: 4` and
  `initParameters: { captcha_id }`.
* **Token written**: five `val()` calls (`captcha_id`, `lot_number`, `pass_token`, `gen_time`,
  `captcha_output`), then `content/captcha/geetest_v4/validate.js`, which calls
  `window.captchaObjEventsV4.onSuccess()` if present. The interceptor's `Proxy` around the v4
  captcha object makes `getValidate` return
  `{captcha_id, lot_number, pass_token, gen_time, captcha_output}` read from those inputs, but only
  once `document.querySelector('input[name=captcha_id]').value` is non-empty; otherwise the
  vendored `getValidate` is returned untouched.

### 2.3 MTCaptcha — `captchaType: "mt_captcha"`

* **Widget found by** `content/captcha/mt_captcha/interceptor.js`, which redefines
  `window.mtcaptchaConfig` as a getter/setter. On first read it registers
  `{captchaType:'mt_captcha', sitekey, widgetId}` where `widgetId` is a counter incremented on every
  page-side `mtcaptchaConfig` assignment.
* **Parameters read**: `sitekey` only.
* **Helper**: `document.querySelector('iframe').parentNode` — the parent of the **first iframe in the
  document**, unrelated to `widgetInfo`. Because it returns a raw element, `attachButton` uses
  `helper.querySelector('.captcha-solver')` (not jQuery `find`) and `$(helper).append(button)`.
* **Auto-solve**: this is the one processor with no `clickButton` method; `attachButton` clicks the
  button itself (`if (extConfig.autoSolveMTCaptcha) button.click()`), immediately after appending it.
* **API method string**: `"mt_captcha"` with **`pageurl`** (this one is already named `pageurl` in
  `getParams`, so `mapParams`' `url → pageurl` rule does not apply) / `type:
  "MtCaptchaTaskProxyless"` with `websiteURL` + `websiteKey`.
* **Token written**: (1) `document.querySelector('input[name=mtcaptcha-verifiedtoken]').value = code`
  if such an input exists; (2) for every element of `document.querySelectorAll('iframe')`,
  `iframe.contentWindow.postMessage({ name: 'mt_captcha_answer', answer: code }, '*')`. The
  interceptor's `window` `message` listener recognises `data.name === 'mt_captcha_answer'` and writes
  that frame's `input[name=mtcaptcha-verifiedtoken]`. Note the message name `mt_captcha_answer` is the
  *only* channel into the widget; there is no form field written inside the iframe by the processor
  itself.

### 2.4 Lemin — `captchaType: "lemin"`

* **Widget found by** `content/captcha/lemin/interceptor.js`, hooking `window.leminCroppedCaptcha`.
  It derives everything from the page: `captchaId` by matching the cropped script `src` against
  `(CROPPED_.*)/`, `apiServer` against `(http.*)captcha/v1/cropped/`, and `divId` from
  `document.querySelector('.lemin-captcha-input-box').parentElement.getAttribute('id')`; registers
  `{captchaType:'lemin', widgetId: captchaId, captchaId, apiServer, divId}`.
* **Parameters read**: `captchaId`, `divId`, `apiServer`.
* **Helper**: `$('#' + divId).parent()` — the helper inputs become siblings of the captcha box.
* **API method string**: `"lemin"`; legacy body `{method:'lemin', url, captchaId, divId, [apiServer]}`
  → `pageurl`, `captcha_id`, `div_id`, `api_server` on the wire.
  v2 body `{type:'LeminTaskProxyless', websiteURL, captchaId, divId, [leminApiServerSubdomain]}` —
  note the v2 path is **not** run through `mapParams`, so it keeps camelCase names.
* **Token written**: `input[name=lemin_challenge_id]` ← `solution.challenge_id` and
  `input[name=lemin_answer]` ← `solution.answer`. `onSolved` destructures its second argument
  (`{ challenge_id, answer }`), so it depends on `response.code` being an object — which is the case
  because `common/api.js` sends `json=1` and returns `payload.request` unchanged.

### 2.5 KeyCaptcha — `captchaType: "keycaptcha"`

* **Widget found by** `content/captcha/keycaptcha/hunter.js`: a 2000 ms interval looking for
  `document.getElementById('div_for_keycaptcha')`, de-duplicated with
  `isCaptchaWidgetRegistered('keycaptcha', 0)`. It then walks `document.querySelectorAll('script')`,
  takes the first whose `textContent` contains `s_s_c_user_id`, `eval()`s it, and reads the globals
  `s_s_c_user_id`, `s_s_c_session_id`, `s_s_c_web_server_sign`, `s_s_c_web_server_sign2`,
  `s_s_c_captcha_field_id`, `s_s_c_submit_button_id` into
  `{captchaType:'keycaptcha', widgetId:0, containerId:'div_for_keycaptcha', userId, sessionId,
  webServerSign, webServerSign2, captchaFieldId, submitButtonId}`. The object also carries two dead
  members `div: null, params: null` (kept in the reconstruction; never read).
* **Parameters read**: `userId`, `sessionId`, `webServerSign`, `webServerSign2`, `captchaFieldId`,
  `containerId`.
* **Helper**: none. `attachButton` does `$('#' + containerId).after(button)` — inserted as a sibling
  of the captcha div, with no width copy and no `dataset.disposable` flag.
* **API method string**: `"keycaptcha"`; legacy body
  `{method:'keycaptcha', url, s_s_c_user_id, s_s_c_session_id, s_s_c_web_server_sign,
  s_s_c_web_server_sign2}` / `type: "KeyCaptchaTaskProxyless"` with the same four `s_s_c_*` fields.
* **Token written**: `$('#' + containerId).remove()`, then `removeScript()`, then
  `$('#' + captchaFieldId).val(code)` — the **site's own hidden field**, no helper inputs. The answer
  is the raw string, not an object.

## 3. Everything that can end in the button state `"error"`

None of the five processors can set the button state: they never read or write `data-state`, and
they only ever see the button as the `attachButton`/`clickButton` argument. All `"error"` states are
raised by `content/script.js`. There are exactly two raisers, plus a set of throw sites that produce
a *stuck* button instead of an error.

### E1 — solver/API failure (`script.js`, background `onMessage`)

```js
if (message.action !== 'solve') return;
if (message.request.messageId) return respondToWebPageMessage(message);   // page-bridge path
let button = getSolverButton(message.request.captchaType, message.request.widgetId);
if (message.error === undefined) changeSolverButtonState(button, 'solved', chrome.i18n.getMessage('solved'));
else { changeSolverButtonState(button, 'error', message.error); tryAgain(button); }
```

Raised by any background reply carrying `error`, i.e. any rejection of `API.solve(params)`
(`service_worker.content_solve`). Concrete strings: `ERROR_WRONG_USER_KEY`, `ERROR_KEY_DOES_NOT_EXIST`,
`ERROR_ZERO_BALANCE`, `ERROR_NO_SUCH_METHOD`, `ERROR_BAD_PARAMETERS`, `ERROR_CAPTCHA_UNSOLVABLE`,
`ERROR_GOOGLEKEY`/`ERROR_SITEKEY` style validation errors, plus client-side `API_CONNECTION_ERROR`,
`API_HTTP_CODE_<status>`, `API_INCORRECT_RESPONSE`, and `Timeout <n> seconds reached` from
`common/api.js`. The raw string (not localised) becomes the button label.

Then `tryAgain(button)`:

```js
let countErrors = parseInt(button[0].dataset.countErrors || 0);
if (config.repeatOnErrorTimes >= countErrors)
  setTimeout(() => button.click(), config.repeatOnErrorDelay * 1000);
```

With the shipped defaults (`repeatOnErrorTimes: 0`, `repeatOnErrorDelay: 0`) this never fires:
`0 >= 1` is false. Retry only happens if the user raised `repeatOnErrorTimes`.

### E2 — `"EXPIRED"` (`script.js`, `createSolverButton` click handler)

```js
if (!['ready', 'error'].includes(button.attr('data-state'))) return;
if (button[0].dataset.countErrors && button[0].dataset.disposable)
  return changeSolverButtonState(button, 'error', 'EXPIRED');
```

Raised by clicking an errored button that has `dataset.disposable` set. `disposable` is set by
`attachButton` in four of the five processors — GeeTest v3, GeeTest v4, Lemin and MTCaptcha — and
never in KeyCaptcha. This matters because E1's `tryAgain()` retries **by clicking the same button**:
when retries are enabled, the very first retry of an errored GeeTest/Lemin/MTCaptcha widget lands
here and becomes `EXPIRED` without any API call. KeyCaptcha is the only type in this subsystem whose
retry actually re-solves. `changeSolverButtonState` increments `countErrors` again on `EXPIRED`, so
the retry budget is consumed by the retries that never happen.

### E3 — throw sites that leave the button stuck (`"solving"` or `"solved"`, never `"error"`)

Exceptions raised inside processor callbacks are not caught by `script.js`:

* `mt_captcha.getHelper` — `document.querySelector('iframe').parentNode` throws `TypeError` when the
  page has no iframe. Reached from `attachButton` inside the 2000 ms poll (so the widget never gets
  `data-loaded` and the poll throws again every tick), and from `getForm` at auto-submit time.
* `mt_captcha.setToken` — `iframe.contentWindow.postMessage(...)` throws if an iframe has no
  `contentWindow` (detached during `onSolved`, or a `sandbox`ed frame). The throw aborts the
  `forEach`, so later iframes never receive the token even though the button is already `"solved"`.
* `keycaptcha.attachButton` / `onSolved` / `getForm` — `$('#' + containerId)` and
  `$('#' + captchaFieldId)` throw jQuery's *"Syntax error, unrecognized expression: #"* if the id is
  missing (the hunter sets `containerId` from a live element, so this is mostly the `captchaFieldId`
  path when the page's script did not define `s_s_c_captcha_field_id`).
* `geetest.getHelper` — same `$('#')` hazard if `containerId` is empty; `canBeProcessed` guards the
  normal case with `$('#' + containerId).length`, but the value can be empty at attach time if the
  widget element is replaced between the poll check and the attach.
* `geetest_v4` and `lemin` fail **silently** rather than throwing: `$('.geetest_captcha')` /
  `$('#divId')` yield an empty jQuery set, so `css()`/`append()`/`val()` are no-ops. The button is
  never rendered (v4) or is rendered nowhere (lemin), the params are still sent, and the solved token
  is written into the void — the button reads `"solved"` while the form submits empty fields.
* When `getParams` throws in the click handler, the state was already set to `"solving"` and stays
  there forever; same for `onSolved` throwing in `doActionsOnSuccess` (button already `"solved"`).

### Not an error path

`canBeProcessed` returning `false` produces **no button at all** (GeeTest v3: missing
`enabledForGeetest` or absent `#containerId`; GeeTest v4/MTCaptcha/Lemin: the `enabledFor*` flag
only; KeyCaptcha: `enabledForKeycaptcha` off, or no `captchaFieldId`).

## 4. What looks broken against today's (2026) web

Ordered by severity. Items 1–3 are provable from the code alone; the rest are marked as
inferences about the vendor side.

1. **`keycaptcha.removeScript` has an inverted membership test.** It removes the first `<script>`
   whose `src` does **not** start with `//backs.keycaptcha.com/swfs/cap.js`:

   ```js
   if (typeof src == 'string' && src.indexOf(vendorScriptUrl)) { scripts.eq(i).remove(); break; }
   ```

   `indexOf` is used as a boolean: it is `0` (falsy) for the vendor script that should be removed and
   `-1` (truthy) for every unrelated script. So the call deletes some unrelated script (typically the
   first `<script src>` on the page — analytics, a polyfill, the app bundle) and leaves the vendor
   script in place. On pages where the vendor script is first and starts with that URL, nothing is
   removed at all. Reproduced verbatim rather than fixed, per the “keep the original semantics”
   requirement.

2. **MTCaptcha broadcasts the solved token to every iframe on the page**, with target origin `'*'`:
   `document.querySelectorAll('iframe').forEach(f => f.contentWindow.postMessage({name:'mt_captcha_answer', answer}, '*'))`.
   Any third-party frame (ads, analytics, chat widgets) receives the solved token. There is no
   filter by origin, by `src`, or by widget. Combined with the `getHelper` heuristic (parent of the
   *first* iframe) this is the weakest code in the subsystem.

3. **The “nested iframe” loop in MTCaptcha is dead code.** `iframe.querySelectorAll('iframe')` queries
   DOM descendants of the iframe *element* in the parent document; a frame's document is never a DOM
   descendant, so the result is always empty. Nested widget frames are never reached (and cannot be,
   from the top document, without `contentDocument` access).

4. **GeeTest v4 ignores the widget it is solving.** `getHelper` uses the global `.geetest_captcha`
   selector, and `canBeProcessed` does not check that any such element exists (v3 does check its
   container). Two v4 widgets on one page share a single helper, and a v4 widget rendered in a shadow
   root or a frame produces a phantom button whose token is written into an empty jQuery set — no
   exception, no visible failure.

5. **KeyCaptcha still depends on `eval()` of an inline page script.** `hunter.js` scans
   `document.querySelectorAll('script')` for `textContent` containing `s_s_c_user_id` and `eval`s it.
   That is blocked by any CSP without `'unsafe-eval'`, finds nothing when the config is served from an
   external/nonce'd module, and yields `undefined` params otherwise — which surfaces as an `ERROR_*`
   from the API, i.e. as button state `error` (E1). The vendor endpoint itself
   (`//backs.keycaptcha.com/swfs/cap.js`, a Flash-era `/swfs/` path) and the `s_s_c_*` globals date
   the integration; KeyCaptcha is legacy in 2026.

6. **Parameter snapshots are taken once.** A widget's `dataset` is read at registration/click and the
   `update` message is sent exactly once per widget (`data-loaded` is set in the same tick), so `gt` +
   `challenge` (v3), `captcha_id` (v4) and `captchaId` (Lemin) are frozen at first sight. GeeTest
   challenges are single-use and short-lived; any delay between page load, click, and solve re-sends a
   stale `challenge`/`captcha_id`, which the API rejects — and the retry path (E2) will not re-read
   the DOM before giving up. *(Inference about vendor token lifetime; the “read once, reuse” part is
   visible in the code.)*

7. **Lemin's discovery regexes are brittle by construction.** `captchaId` comes from
   `scriptSrc.match('(CROPPED_.*)/')[1]` and `apiServer` from
   `scriptSrc.match('(http.*)captcha/v1/cropped/')[1]`. If the loader URL shape changes (or the
   loader is not a `<script src>` at all), `match()` returns `null`, `[1]` throws inside the
   interceptor, and the widget is never registered — silently, with no button and no error.

8. **Strict-CSP pages can block the GeeTest post-solve hook.** Both GeeTest processors append
   `<script src="chrome-extension://…/validate.js">` to `document.body`. That needs the file in
   `web_accessible_resources` and is refused by pages whose CSP `script-src` does not allow
   `chrome-extension:` (browser/version dependent). When it is blocked, the hidden inputs are filled
   but `captchaObj.getValidate` is never re-pointed and no `onSuccess` fires — the button reads
   `"solved"`, the site submits nothing.

9. **Timing assumptions.** Widget discovery polls every 2000 ms (`0x7d0`), the page bridge every
   200 ms (`0xc8`), and `initCoreHelpers` is deferred 200 ms; KeyCaptcha's hunter polls every 2000 ms
   and never stops (the interval is not cleared on success). Late-mounted widgets (v4 is commonly
   lazy-loaded) can be registered with an incomplete config, and the poll keeps running for the whole
   page lifetime.

10. **Minor inconsistencies that smell like drift.** `getParams` in MTCaptcha already emits `pageurl`
    while every other type emits `url` and relies on `mapParams`; GeeTest v4's `getParamsV2` reads
    `widgetInfo.apiServer`, which its interceptor never sets (dead branch); the v2 path never runs
    `mapParams`, so v1 and v2 use different field spellings for the same values (`captcha_id` vs
    `captchaId`, `api_server` vs `geetestApiServerSubdomain`).

## 5. Opaque or unverified

* **Nothing is opaque in the five reconstructed processors.** Every string-array entry resolved
  (0 unresolved lookups in all five); each function's control flow is straight-line, so there was no
  control-flow flattening to undo — only the array/hex-index/alias layer and bracket access.
* `Config.mapParams` / `getParamsMap` and `common/api.js` (request/response plumbing, `code` shape)
  were read in decoded form because the report needs them; they are **not** part of this deliverable
  and were not reconstructed.
* Read but only partially traced: the GeeTest interceptor's page-injection helper (`_0x4684b7` in
  `geetest_v4/interceptor.js`) and the `initGeetest` proxy in `geetest/interceptor.js`. Enough was
  read to state where `containerId`, `gt`, `challenge`, `apiServer`, `captchaId` and the
  `getValidate`/`onSuccess` overrides come from; the rest of their state machine was not audited.
* Not read at all: `options/`, `popup/`, `devtools/`, `assets/`, `_locales/`. `vendor/` contains only
  jQuery.
* `getCallback` returns `null` in all five files, so the callback/`twcpt-callback-trigger` path in
  `doActionsOnSuccess` is never exercised by this subsystem.

## 6. Verification

* **String decoding**: each of the five arrays was rebuilt by running only the array function, the
  decoder and the rotation IIFE in a `vm` sandbox, then substituting every `alias(0xNN)` call site.
  Arrays of 39, 41, 27, 28 and 36 entries; 0 unresolved calls.
* **Behavioural equivalence**: `verify-equivalence.js` (in this directory) loads the shipped file and
  the reconstruction into two `vm` contexts with identical mocks, then, for every method, compares the
  ordered log of `get`/`set`/`call` operations and the return value. Each case runs twice, with the
  mock's `length` set to `0` and to `1`, to exercise both branches of every emptiness guard.
  Comparison includes the full text of the injected helper HTML, every selector string, every
  `chrome.runtime.getURL` argument, the `postMessage` payload, and the objects returned by
  `getParams`/`getParamsV2`. Result: `ALL EQUIVALENT` for all five files.
* **Sensitivity (mutation test)**: against mutated copies the harness reports failures for
  `input[name=geetest_validate]` → `…validateX`, one removed space in the helper HTML,
  `name: 'mt_captcha_answer'` → `…answerX`, and `type: 'KeyCaptchaTaskProxyless'` → `…X`. The check is
  therefore not vacuous.

Re-run with:

```
node deobfuscated/geetest-mtcaptcha-lemin-keycaptcha/verify-equivalence.js
```
