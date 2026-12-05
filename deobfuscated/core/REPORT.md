# 2captcha Solver 3.7.2 — `core` subsystem report

Scope: the content-side engine of `upstream-3.7.2`:

| file | reconstructed at |
|---|---|
| `content/script.js` | `deobfuscated/core/content/script.js` |
| `content/core_helpers.js` | `deobfuscated/core/content/core_helpers.js` |
| `content/communication_helpers.js` | `deobfuscated/core/content/communication_helpers.js` |

Method: each file carries its own `javascript-obfuscator` string array (`a42_0x46a4`,
`a43_0x363a`, `a41_0xa49c`) plus a rotated index decoder. The arrays were replayed in a sandbox
(the rotation IIFE was evaluated, then every `<alias>(0xNNN)` call was resolved) and the result
substituted mechanically, so every selector / i18n key / message name below is a literal from
the shipped file, not a guess. Identifier names in the reconstructions are mine; the three
surviving globals (`CaptchaProcessors`, `registerCaptchaWidget`, `sndMsgSlvr`) keep their
original names because other files reference them.

Per-type rows in §4 come from reading the corresponding
`content/captcha/<type>/{processor,hunter,interceptor}.js` files. Every processor was read in
full (params + token write are exact). Discovery was traced end to end only for `recaptcha`,
`normal` and `turnstile`; for the other types the "discovery" column states the publishing
file, the selector/hook name and the dataset fields, without line-by-line coverage of the site
API hook.

---

## 1. Architecture: two JS worlds, DOM as the wire

`script.js` runs as a content script (isolated world). It injects the discovery modules as
`<script src="chrome-extension://…">` tags, which execute in the **page** world (they need to
hook `grecaptcha`, `turnstile`, `AwsWafCaptcha`, XHR, …). It also injects **`core_helpers.js`
and `communication_helpers.js` themselves** into the page — unconditionally, as the first two
entries of the injection list. Both files are therefore loaded twice:

* content world copy → `window.registerCaptchaWidget`, `window.getCaptchaWidgetButton`,
  `window.sndMsgSlvr` usable by `script.js` and by the processors;
* page world copy → same functions usable by the injected interceptors/hunters.

Most discovery modules are only injected (`keycaptcha/hunter`, `recaptcha/hunter`,
`recaptcha_audio/hunter`, `arkoselabs/hunter` and every `interceptor`); `normal/hunter`,
`yandex/hunter`, `capy/hunter` and `turnstile/hunter` are declared in the manifest and run in
the content world, and `turnstile/hunter` is injected as well, so it runs in *both* worlds
(duplicate registration is prevented by `isCaptchaWidgetRegistered`).

The two worlds cannot see each other's globals, so everything crosses through DOM nodes both
copies can reach:

```
<head><captcha-widgets><captcha-widget data-captcha-type=… data-widget-id=… /></captcha-widgets></head>
  page world writes (registerCaptchaWidget)  →  content world reads (2 s loop in script.js)

<solver-ext-message data-action data-message-id data-data / data-response>
  page world writes request (sndMsgSlvr)     →  content world answers (200 ms loop)
  page world polls data-response             ←  content world writes it

<textarea id="twcpt-callback-trigger" data-function="…">value</textarea>
  content world creates                      →  page world calls window[fn](value)

<textarea id="twcpt-autosubmit-code">json-lines</textarea>
  content world creates                      →  page world interprets it (no eval)
```

`captcha-widget` dataset keys are written verbatim, so the dataset attribute names are the
protocol: a hunter passing `{captchaType: 'recaptcha', widgetId: 0}` produces
`data-captcha-type="recaptcha" data-widget-id="0"`. `prepareWidgetInfo()` converts the three
string literals `"null"`, `"false"`, `"true"` back to `null`/`false`/`true`; everything else
stays a string.

Load/execution order relevant to the engine:

1. content scripts: `common/config.js` → `core_helpers.js` → `script.js` → per-type
   `processor.js` files (manifest order).
2. `script.js` immediately calls `Config.getAll()` and injects page scripts.
3. `core_helpers.js` waits 200 ms, then creates `head > captcha-widgets` if absent and installs
   the four `window.*` helpers. It is *idempotent across worlds*: the page-world copy reuses
   the element the content-world copy created.
4. Processors register themselves into `CaptchaProcessors` at parse time (content world).
5. `CAPTCHA_WIDGETS_LOOP` starts at parse time, first tick after 2000 ms.

---

## 2. Message protocol

### 2.1 Content script ↔ background (long-lived `Port`, name `content`)

`script.js` does `chrome.runtime.connect({name: 'content'})` into `background`.

**content → background, discovery notification** (one per widget, once):

```js
background.postMessage({
  name: 'update',
  command: '2captcha-devtools',
  data: {
    captchaType: '<captchaType>',        // registry key, e.g. 'recaptcha'
    captchaName: '<getName()>',          // human label, e.g. 'reCAPTCHA V2'
    params: {                            // legacy /in.php parameters
      key: '<apiKey>',
      method: '<captchaType>',
      ...Config.mapParams(processor.getParams(widgetInfo, config), captchaType),
      json: 1
    },
    params_v2: {                         // new /createTask parameters
      clientKey: '<apiKey>',
      task: processor.getParamsV2(widgetInfo, config)
    }
  }
}, '*')                                  // second argument is ignored by Port.postMessage
```

`Config.mapParams` renames generic keys to API names and flattens the proxy:
`base64→body`, `url→pageurl`, `score→min_score`, `hintText→textinstructions`,
`apiServer→api_server`, `captchaId→captcha_id`, `divId→div_id`, `callback→pingback`,
`caseSensitive→regsense`, … plus per-method `sitekey→googlekey` (userrecaptcha),
`sitekey→publickey` (funcaptcha), `sitekey→captchakey` (capy); and
`proxy:{type,uri} → proxytype, proxy` (`common/config.js:95-157`).

**content → background, solve request** (button click, or relayed page request):

```js
background.postMessage({
  action: 'solve',
  captchaType: '<captchaType>',
  widgetId: '<widgetId>',
  params: { ...processor.getParams(...), proxy?: {type, uri} },
  messageId?: '<epoch ms>'    // present only when relaying a page-world sndMsgSlvr('solve')
})
```

**background → content, solve result:**

```js
{
  action: 'solve',
  request: { captchaType, widgetId, messageId? },   // echo of the request
  response: { code: '<token>' },                    // success path
  error?: 'ERROR_*' | '<message>'                   // failure path (field absent on success)
}
```

If `request.messageId` is set the message is treated as an answer to a page-world request and is
written back into the DOM instead of touching the button.

### 2.2 Page world ↔ content world (`solver-ext-message` nodes)

Page code calls `sndMsgSlvr(action, data)` (from the page-world copy of
`communication_helpers.js`), which appends:

```html
<solver-ext-message data-action="getConfig|solve|getRecaptchaV3InterceptorInfo"
                    data-message-id="<Date.now()>"
                    data-data="<encodeURIComponent(JSON.stringify(data))>">
```

The content world (`webPageMsgInterval`, 200 ms) sets `data-received="true"` and then:

| action | content-world handling | response written to `data-response` |
|---|---|---|
| `getConfig` | `Config.getAll()` | the full config object (all `Config.default` keys, merged with `chrome.storage.local.config`) |
| `solve` | forwards to background with `messageId`; answer arrives later | `{"response":"<token>"}` or `{"error":"<msg>"}` |
| `getRecaptchaV3InterceptorInfo` | — | `{"extId":"<chrome.runtime.id>","i18n":{"solving":"…","solved":"…"}}` |
| anything else | — | `{"error":"unknown_action"}` |

`data-response` is `encodeURIComponent(JSON.stringify(obj))`. `sndMsgSlvr` resolves with the
parsed object (`{"response": token}`), rejects with `new Error(obj.error)`, and rejects with
`Cannot parse message response` if the payload is not JSON. A `solve` relayed this way is
*not* reflected on the solver button: `respondToWebPageMessage` only writes the DOM node.

I did not find any timeout in `sndMsgSlvr` — if the content world never answers, the promise
pends forever and the `<solver-ext-messages>` container stays in the DOM.

### 2.3 background → content (`chrome.runtime.onMessage`)

```js
{ command: 'getContextMenuEl', element?: 'input', showManual?: true }
→ sendResponse({ xpath: '<absolute XPath of the last right-clicked element>' })
```

`element === 'input'` additionally closes any visible toast; `showManual` shows the
`normalManual` toast. The handler is the only consumer of `getXPath()`.

### 2.4 Storage

`Config.getAll()` = `chrome.storage.local.get('config')` merged over `Config.default`. The
engine reads: `isPluginEnabled`, `apiKey`, `blackListDomain`, `buttonPosition`,
`autoSubmitForms`, `submitFormsDelay`, `autoSubmitRules[{url_pattern, code}]`,
`repeatOnErrorTimes`, `repeatOnErrorDelay`, `useProxy`, `proxytype`, `proxy`, the
`enabledFor*` flags, `recaptchaV2Type`, `recaptchaV3MinScore`, `normalSources`, and the
`autoSolve*` flags (read by processors, not by `script.js`).

---

## 3. Button lifecycle

Created by `createSolverButton(captchaType, widgetId, config)`:

```html
<div class="captcha-solver captcha-solver_<buttonPosition>"
     data-state="ready" data-captcha-type="<captchaType>" data-widget-id="<widgetId>">
  <div class="captcha-solver-image"><img src="chrome-extension://…/assets/images/icon_32.png"></div>
  <div class="captcha-solver-info">«solveWith2Captcha»</div>
</div>
```

Initial state is `ready`. Placement: `buttonPosition === 'fixed'` → appended to `<body>`;
otherwise `processor.attachButton(widgetInfo, config, $button)` decides. `attachButton` also
sets `$button[0].dataset.disposable = true` for the types that must not be retried
(geetest, geetest_v4, lemin, yandex, capy, amazon_waf, turnstile, mt_captcha).

Transitions (all via `changeSolverButtonState($button, state, text)`):

| from | to | trigger | text |
|---|---|---|---|
| — | `ready` | creation | `solveWith2Captcha` |
| `ready`, `error` | `solving` | user click / `autoSolve*` click | `solving` |
| `solving` | `solved` | background result with no `error` | `solved` |
| `solving` | `error` | background result with `error` | the `error` string |
| `ready`, `error` | `error` | click on a `disposable` button that already has `data-count-errors` | literal `EXPIRED` |
| any | — (removed) | `resetCaptchaWidget()` → next 2 s tick removes it and clears `data-loaded` | — |

`changeSolverButtonState` also writes the label into `.captcha-solver-info` and, **on every
`error` transition**, increments `data-count-errors` (so `EXPIRED` increments too).

Click is ignored unless the current state is `ready` or `error`; `solving`/`solved` are
deliberate no-ops.

Auto-solve: there is no separate trigger — `processor.clickButton(widgetInfo, config, $button)`
is called once right after the button is attached and clicks it if the matching `autoSolve*`
flag is true. Every processor implements it the same way
(`if (config.autoSolveX) $button.click()`), except `recaptcha_audio`, which always clicks.
Note the button is created only when `processor.canBeProcessed()` is true, i.e. auto-solve is
gated by the type's `enabledFor*` flag, not by `autoSolve*`.

---

## 4. Per captcha type

`captchaType` is both the registry key and the `method` sent to the legacy API (except
`recaptcha_audio`, see below). `params_v2.type` is the `/createTask` task type (not repeated in
every row unless it differs).

| captchaType | widget discovery | parameters read | method / params_v2 | token written to |
|---|---|---|---|---|
| `recaptcha` | page world: `recaptcha/hunter.js` walks `window.___grecaptcha_cfg.clients` every 2 s (only if `enabledForRecaptchaV2 && recaptchaV2Type === 'token'`, injected for that condition); `recaptcha/interceptor.js` redefines `window.grecaptcha` with `Object.defineProperty` (Proxy) for v2/v3/enterprise | client object: `sitekey`, `action`, `s`, `callback`, `bind`; version derived from presence of a `.grecaptcha-badge` class (`v3`) and a `"fullscreen"` string (`v2_invisible`); `enterprise` from `grecaptcha.enterprise`; container element id (generated `recaptcha-container-<ts>` when missing); bound button id | `userrecaptcha`; `{googlekey, url, invisible, enterprise, version, score?, action?, data-s?}`; v2 task `RecaptchaV2TaskProxyless` | `textarea[name=g-recaptcha-response]` inside `#<containerId>` if found, else in `getForm().find('textarea[name=g-recaptcha-response]')`, via `.val(code)`. Button is appended to the textarea's parent (v2/v2_invisible) or after the first `<form>` (v3). `getCallback` returns `callback` |
| `geetest` | page world: `geetest/interceptor.js` hooks the GeeTest init call | `gt`, `challenge`, `api_server`, `appendToSelector` | `geetest`; `{url, gt, challenge, apiServer?}`; v2 `GeeTestTaskProxyless` with `version: 3` | injects `.twcpt-geetest-helper` into `#<containerId>` and sets `input[name=geetest_challenge]`, `input[name=geetest_validate]`, `input[name=geetest_seccode]` from `code.geetest_challenge/geetest_validate/geetest_seccode`, then loads `content/captcha/geetest/validate.js` into the page |
| `geetest_v4` | page world: `geetest_v4/interceptor.js` hooks `//gcaptcha4.geetest.com/load` | `captchaId` (also used as `widgetId`), `apiServer` | `geetest_v4`; `{url, captchaId}`; v2 `GeeTestTaskProxyless` `version:4`, `initParameters:{captcha_id}` | `.twcpt-geetest_v4-helper` (appended to `.geetest_captcha`) inputs `captcha_id`, `lot_number`, `pass_token`, `gen_time`, `captcha_output`, then loads `content/captcha/geetest_v4/validate.js` |
| `keycaptcha` | page world: `keycaptcha/hunter.js` scans `<script>` text for `s_s_c_user_id` | `userId`, `sessionId`, `webServerSign`, `webServerSign2`, `containerId`, `captchaFieldId` | `keycaptcha`; `{url, s_s_c_user_id, s_s_c_session_id, s_s_c_web_server_sign, s_s_c_web_server_sign2}`; v2 `KeyCaptchaTaskProxyless` | `$('#' + captchaFieldId).val(code)`, after removing `#<containerId>` and calling `removeScript()` (looks for `//backs.keycaptcha.com/swfs/cap.js`) |
| `arkoselabs` | page world: `arkoselabs/hunter.js` looks for `input[name='fc-token']` (widgetId `0`) and sizes `iframe[data-e2e="enforcement-frame"]`; `arkoselabs/interceptor.js` hooks the FunCaptcha constructor | `pkey`, `surl`, `data`, `inputId`, `containerId`, `callback` | `funcaptcha`; `{pageurl, publickey, surl?, data?}`; v2 `FunCaptchaTaskProxyless` | `$('#' + inputId).val(code)`. `pageurl` is `document.referrer` when framed, else `location.href` |
| `normal` | content world: `normal/hunter.js` every 2 s, per-host XPath rules from config `normalSources[{host, image, input}]`, resolved by `document.evaluate` | rule's `image`/`input` XPaths, image `src` → base64 `body`, `inputId` | `base64`; `{body}` (no url); v2 `ImageToTextTask` | `document.getElementById(inputId).value = code`, then dispatches `new Event('input', {bubbles:true, data:code})` |
| `lemin` | page world: `lemin/interceptor.js` hooks the cropped-image loader (`…/captcha/v1/cropped/`) | `captchaId`, `divId`, `apiServer` | `lemin`; `{url, captchaId, divId, apiServer?}`; v2 `LeminTaskProxyless` | helper = `$('#' + divId).parent()`; sets `input[name=lemin_challenge_id]` and `input[name=lemin_answer]` from `code.challenge_id` / `code.answer` |
| `yandex` | content world `yandex/hunter.js` (`input[name='smart-token']`, `smartcaptcha.yandexcloud.net`) **and** page world `yandex/interceptor.js` | `sitekey`, `inputId` | `yandex`; `{url, sitekey}`; v2 `YandexSmartCaptchaTaskProxyless` | every `input[name=smart-token]` in the helper (`#<inputId>`'s parent, or `<body>` when `buttonPosition === 'fixed'`) via `.val(code)` |
| `capy` | content world `capy/hunter.js` (`.capy-captcha`, `[name=capy_captchakey]`, host `www.capy.me`) | `captchakey`, `apiServer`, `inputId` | `capy`; `{url, captchakey, apiServer}`; v2 `CapyTaskProxyless` | helper = `$('#' + inputId).parent()`; sets `input[name=capy_captchakey]`, `input[name=capy_challengekey]`, `input[name=capy_answer]` |
| `amazon_waf` | page world: `amazon_waf/interceptor.js` hooks `AwsWafCaptcha` | `key`→`sitekey`, `iv`, `context`, `inputId`; script URLs found by scanning `<script src>` for `/challenge.js` and `/captcha.js` | `amazon_waf`; `{sitekey, pageurl, context, challenge_script, captcha_script, iv}`; v2 `AmazonTaskProxyless` | `find('challenge.input').val(code.captcha_voucher)`; appends `.twcpt-amazon_waf-helper` with hidden `amazon_waf_captcha_voucher` / `amazon_waf_existing_token`; then loads `content/captcha/amazon_waf/validate.js` |
| `turnstile` | content world `turnstile/hunter.js`: `#cf-turnstile`, else `document.querySelector(atob('aW5wdXRbbmFtZT0iY2YtdHVybnN0aWxlLXJlc3BvbnNlIl0='))` → `input[name="cf-turnstile-response"]`, and takes its `parentNode`; page world `turnstile/interceptor.js` hooks `window.turnstile` | `data-sitekey` (used as both `widgetId` and `sitekey`), `inputId`; from the interceptor: `pageurl`, `cData`, `chlPageData`, `action` | `turnstile`; `{url, sitekey, pageurl, data, pagedata, action, userAgent: navigator.userAgent}`; v2 `TurnstileTaskProxyless` | `input[name="cf-turnstile-response"]` and `input[name="g-recaptcha-response"]` inside the helper (`.val(code)`), appends `.twcpt-turnstile-helper` and sets its `input` value, then loads `content/captcha/turnstile/validate.js` |
| `mt_captcha` | page world: `mt_captcha/interceptor.js` proxies `MtCaptcha` | `sitekey`, `widgetId` | `mt_captcha`; `{pageurl, sitekey}`; v2 `MtCaptchaTaskProxyless` | `input[name=mtcaptcha-verifiedtoken]`.value = code, **and** `postMessage({name:'mt_captcha_answer', answer: code}, '*')` into every `<iframe>` and every nested `<iframe>` |
| `recaptcha_audio` | content world `recaptcha_audio/hunter.js` (help button `#recaptcha-help-button` / `.help-button-holder`, play button `.rc-audiochallenge-play-button > button`) | `body` (base64 audio, required by `canBeProcessed`), `lang` (`document.documentElement.lang`), `containerId = 'help-button-holder-' + widgetId` | **`getParams` returns `{type:'audio', body, lang}` — no `method` key**; `getParamsV2` returns `{method:'AudioTask', body, lang}` (names swapped) | `#audio-response`.value = code, dispatch `input` event, wait 100 ms, click `#recaptcha-verify-button` |

Types present in `manifest.json`/`Config.default` but with **no processor and no discovery
module** in 3.7.2: `hcaptcha` (and `friendly_captcha`, whose hunter exists in
`content/captcha/friendly_captcha/` but is neither in the manifest nor in the injection list,
so it is never loaded). `Config.default` still carries `enabledForHCaptcha` /
`autoSolveHCaptcha`, which nothing reads.

---

## 5. Every path that ends in `data-state="error"`

`error` is only ever set by `changeSolverButtonState(..., 'error', …)`, called from exactly two
places in `script.js`:

1. **Background reported a failure** — `background.onMessage`, `message.action === 'solve'`,
   no `messageId`, and `message.error !== undefined`:
   ```js
   changeSolverButtonState($button, 'error', message.error);
   tryAgain($button);
   ```
   The text is whatever the background put in `error` (API error strings such as
   `ERROR_WRONG_USER_KEY`, `ERROR_ZERO_BALANCE`, `ERROR_CAPTCHA_UNSOLVABLE`, timeouts, or the
   `error.message` of a thrown exception — the API layer is outside this subsystem).
   `message.error === undefined` is the *only* success test; an empty-string error still
   counts as an error.

2. **Retry on a one-shot widget** — the button's own click handler:
   ```js
   if ($button[0].dataset.countErrors && $button[0].dataset.disposable)
       return changeSolverButtonState($button, 'error', 'EXPIRED');
   ```
   `data-count-errors` is set on any earlier error transition and `data-disposable` is set by
   `attachButton` for geetest, geetest_v4, lemin, yandex, capy, amazon_waf, turnstile and
   mt_captcha. For the other types (recaptcha, keycaptcha, normal, recaptcha_audio) the button
   is re-clickable indefinitely.

No other code writes `data-state`. In particular nothing inside a processor can set `error`:
processor exceptions while handling a *solve* happen after the button was already moved to
`solved`, and exceptions during *discovery* (`canBeProcessed`, `getParams`, `attachButton`,
`clickButton`) abort the 2 s tick before any state change.

Places that can throw, and what the user observes:

| site | what throws | effect |
|---|---|---|
| `CAPTCHA_WIDGETS_LOOP` → `CaptchaProcessors.get(type)` then `.canBeProcessed(...)` | processor not registered for a widget type present in the DOM (script injection failed, CSP blocked the interceptor, or type removed from the build) | `TypeError`, the whole `each()` for that tick aborts → **all later widgets in that tick are skipped**, and it repeats every tick (unhandled rejection inside the `Config.getAll().then`) |
| `processor.getParams/getParamsV2/getName` in the same block | a processor reading a missing dataset field | same abort; note `dataset.loaded = true` was already written, so the button stays on the page but is never re-created |
| button click → `getWidgetInfo(...)` returns `null`, then `processor.getParams(null, …)` | widget removed between click and the `Config.getAll()` resolve | button stays in `solving` **forever** (no error, no timeout) |
| button click → `CaptchaProcessors.get(captchaType)` is `undefined` | processor not loaded in that frame | same: stuck in `solving` |
| `tryAgain($button)` → `$button[0].dataset` | empty jQuery set (button missing, e.g. `resetCaptchaWidget` ran or the SPA replaced the DOM) | `TypeError` in a `.then` → unhandled rejection; the state was already `error`, so nothing else changes |
| `doActionsOnSuccess` → `processor.onSolved(widgetInfo=null, …)` | widget gone before the answer arrived | rejection after state is `solved`; the token is lost |
| `doActionsOnSuccess` → `processor.getForm(widgetInfo).submit()` | `getForm` returns `null`/empty jQuery (see §6: yandex always throws; others can return an empty set) | `setTimeout` callback throws, uncaught; form not submitted |
| `executeAutoSubmitRule(config.autoSubmitRules)` | `autoSubmitRules` missing | `TypeError` inside the timeout; form not submitted |
| `webPageMsgInterval` → `JSON.parse(decodeURIComponent(dataset.data))` | malformed page payload | `info` is already marked `data-received`, so the request is dropped and the page-world `sndMsgSlvr` promise never settles |
| `sndMsgSlvr` | `document.body` is `null` (called at `document_start` before `<body>` exists) | `TypeError`, no message element created |
| `getCaptchaWidgetButton` / `getSolverButton` | — | never throw; return `null` / an empty jQuery object |

Also relevant: `changeSolverButtonState` dereferences `$button[0].dataset` when `state ===
'error'`, so an error result for a button that is no longer in the DOM throws instead of
updating anything.

---

## 6. What looks broken against the 2026 web

**Architecture / platform**

1. **MV3 service-worker lifetime kills the engine.** `background.onDisconnect` does
   `clearInterval(CAPTCHA_WIDGETS_LOOP)` and never re-arms it. A MV3 worker is torn down when
   idle (or after the 5-minute port extension expires), which disconnects the port → the 2 s
   discovery loop dies for the rest of the page's life. On long-lived SPAs the extension stops
   finding new widgets until reload. There is no reconnect logic anywhere in these three files.
2. **Page CSP blocks the injection mechanism.** Discovery for most types depends on
   `<script src="chrome-extension://…">` prepended to `<head>`. Pages with a strict
   `script-src` (exactly the sites that deploy Turnstile/reCAPTCHA Enterprise) refuse to execute
   it, so no interceptor runs and those widgets are never registered. There is no
   `chrome.scripting.executeScript({world:'MAIN'})` fallback.
3. **`script.js` assumes `document.head`/`document.body` exist at `document_start`.** The
   injection uses `(document.head || document.documentElement)` (safe), but
   `executeAutoSubmitRule`/`doActionsOnSuccess`/`showToast`/`sndMsgSlvr` use `document.body`
   unguarded.
4. **Timers everywhere, per frame.** `all_frames: true` + 2 s widget scan + 200 ms DOM-message
   poll + 1 s × 2 textarea polls per frame, and the scan calls `Config.getAll()` (i.e.
   `chrome.storage.local.get`) on every tick. On ad-heavy pages this is a measurable cost and a
   detection signal.

**Protocol / logic bugs**

5. **`yandex` `getForm()` always throws.** `getForm(widget)` calls `getHelper(widget)` but
   `getHelper(widget, config)` dereferences `config.buttonPosition`; with `config` undefined
   this is a `TypeError` every time. So with `autoSubmitForms` enabled, a Yandex captcha is
   solved but never auto-submitted.
6. **`recaptcha_audio` sends the wrong shape both ways.** `getParams()` returns
   `{type:'audio', body, lang}` (no `method`), `getParamsV2()` returns
   `{method:'AudioTask', …}` — the legacy and v2 shapes are swapped, so the legacy call has no
   `method` and the v2 task has no `type`. Also `inputAnswer()` does `this.inputAnswer(code).then()`
   with no rejection handler and hard-codes `#audio-response` / `#recaptcha-verify-button`.
7. **`keycaptcha` `removeScript()` test is inverted.** `src.indexOf(prefix)` is used as a
   boolean, so it is `-1` (truthy) for every script that does *not* contain
   `//backs.keycaptcha.com/swfs/cap.js` — and the prefix only has to appear at index 0 to be
   treated as "no match". The loop therefore removes the first unrelated `<script src>` in
   `<body>` and usually leaves the real one in place. Should be `!== -1`.
8. **`mt_captcha` uses the first iframe on the page.** `getHelper()` returns
   `document.querySelector('iframe').parentNode` — ignores the widget, throws when there is no
   iframe, and targets the wrong element on any page that has another iframe earlier in the
   document. `getForm()` then calls `.closest('form')` on that node.
9. **`tryAgain` compares after the increment.** `changeSolverButtonState` increments
   `data-count-errors` *before* `tryAgain` reads it, and the test is
   `repeatOnErrorTimes >= errorCount`. With the default `repeatOnErrorTimes = 0` there is never
   a retry (probably intended); with `N` it allows exactly `N` retries. If the button is gone
   the read throws (see §5).
10. **Stuck `solving`.** Nothing times out a solve request: if the background never answers, or
    `getParams` throws, or the processor is missing, the button stays `solving` and is
    unclickable forever (`['ready','error'].includes(state)` guard).
11. **One failure aborts the tick.** `CaptchaProcessors.get()` is dereferenced without a null
    check, so a single unregistered/misregistered widget type stops discovery for every other
    widget in the same 2000 ms pass.
12. **`webPageMsgInterval` marks `data-received` before it parses.** A malformed `data-data`
    silently drops the request and the page-world promise never settles; there is also no
    timeout in `sndMsgSlvr` and no cap on the `<solver-ext-messages>` queue.
13. **`clearTimeout` on an interval id** (`sndMsgSlvr`) and **`postMessage(msg, '*')` on a
    `Port`** (extra argument ignored). Both are harmless in today's browsers but rely on
    undocumented behaviour / are dead arguments.
14. **Unquoted attribute selectors.** `getSolverButton`/`getWidgetInfo` build
    `[data-captcha-type=<x>][data-widget-id=<y>]` without quotes, so any `captchaType`/`widgetId`
    containing a space, quote or `]` yields an invalid selector (a jQuery syntax error). Current
    ids are safe; a `widgetId` derived from a sitekey with special characters would not be.

**Stale selectors / APIs (needs re-verification on live pages)**

15. `recaptcha`: widget discovery depends on `window.___grecaptcha_cfg.clients` internals and on
    the `.grecaptcha-badge` class / the literal string `"fullscreen"`; the token is written to
    `textarea[name=g-recaptcha-response]`, but for v3 the token is normally delivered to the
    page's `callback` and the textarea is only a placeholder (the code does use
    `getCallback()` → `twcpt-callback-trigger`, which is the part that still works). The
    `bindedButtonId` path assumes the bound element can be given a generated id.
16. `turnstile`: `document.getElementById('cf-turnstile')` almost never matches — the widget
    div has `class="cf-turnstile"` and a `data-sitekey`, and implicit rendering replaces it; the
    base64-obfuscated fallback (`input[name="cf-turnstile-response"]`, then `parentNode`) is the
    path that still works, and it also assumes a light-DOM input (modern Turnstile may keep the
    response in a closed shadow root or only expose it via the `callback`).
17. `geetest`: `gt`/`challenge` is the GeeTest **v3** protocol (removed by 2captcha for many
    accounts; v4 has its own processor). `keycaptcha`, `lemin`, `capy`, `funcaptcha` v1
    parameter names (`s_s_c_*`, `captchakey`, `publickey`) are legacy API shapes kept alive only
    by the `params_v2` path.
18. `recaptcha_audio`: `#audio-response` / `#recaptcha-verify-button` live inside the
    `bframe` iframe; the hunter also keys off `#recaptcha-help-button` and
    `.rc-audiochallenge-play-button > button`, which reCAPTCHA has been reshuffling; and it
    requires `enabledForRecaptchaAudio`, which is not part of `Config.default`.
19. `normal`: entirely config-driven XPath (`normalSources`), i.e. per-site maintenance; the
    hunter stops itself (`clearInterval(normalHunterInterval)`) on the first rejected
    `Config.getAll()`.

**Not verifiable from these three files** (opaque or out of scope): the background/API layer
that produces `response.code` / `error`, `Config.getParamsMap` behaviour beyond the map literal
(read from `common/config.js`), and every interceptor's hook mechanism — the per-type rows in
§4 describe *what is published into the dataset*, not how each site API is hooked.
