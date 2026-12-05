# recaptcha / turnstile / hcaptcha subsystem — deobfuscated reconstruction

Source tree: `upstream-3.7.2/` (manifest version 3.7.2).
Output tree: `deobfuscated/recaptcha-turnstile-hcaptcha/` (same relative paths as the source).

Method: the javascript-obfuscator string table (`aNN_0x…`) was executed in a sandbox (a
`vm` context with proxies for `window`/`document`/`chrome`/`$`/`CaptchaProcessors`), which
first performs the array rotation. Every `decoder(0x…)` call was then replaced by its decoded
string literal and the resolved files were rewritten by hand: properties de-bracketed,
identifiers renamed, comma expressions expanded, control flow un-flattened. No statement was
added or removed; selectors, `chrome.*` calls, message names and API parameter names are
verbatim.

Nothing in this subsystem remained opaque: every string constant resolved, and every
function is reproduced in full. The only opaque parts are *outside* the code, namely the
undocumented shape of `window.___grecaptcha_cfg.clients` (a Google-internal structure the
hunter duck-types) and the response formats produced by the backend.

## 1. Files

| File in `upstream-3.7.2` | Reconstruction | Notes |
| --- | --- | --- |
| `content/captcha/recaptcha/processor.js` | `content/captcha/recaptcha/processor.js` | v2 / v2-invisible / v3 adapter |
| `content/captcha/recaptcha/interceptor.js` | `content/captcha/recaptcha/interceptor.js` | page-world `grecaptcha.execute`/`reset` hook |
| `content/captcha/recaptcha/hunter.js` | `content/captcha/recaptcha/hunter.js` | page-world `___grecaptcha_cfg.clients` scraper |
| `content/captcha/recaptcha/clicker.js` | `content/captcha/recaptcha/clicker.js` | image-grid click solver (own port protocol) |
| `content/captcha/recaptcha_audio/processor.js` | `content/captcha/recaptcha_audio/processor.js` | audio challenge adapter |
| `content/captcha/turnstile/processor.js` | `content/captcha/turnstile/processor.js` | Turnstile adapter |
| `content/captcha/turnstile/interceptor.js` | `content/captcha/turnstile/interceptor.js` | page-world `turnstile.render` hook |
| `content/captcha/turnstile/hunter.js` | `content/captcha/turnstile/hunter.js` | static-widget detector |
| — (does not exist) | `content/captcha/hcaptcha/processor.js` | **this 3.7.2 snapshot has no hCaptcha code at all**; reconstructed from the v3.3.3 root tree, which ships the file unobfuscated (see §6) |

`content/captcha/turnstile/validate.js` is not in the assigned list but is read here because the
Turnstile processor injects it to fire the page callback; its behaviour is described in §5.

## 2. Architecture and message protocol

Three execution contexts take part:

1. **Page world** — `hunter.js` and `interceptor.js` files, injected as
   `<script src=chrome.runtime.getURL(...)>` by `content/script.js`. They can see
   `window.grecaptcha`, `window.turnstile`, `window.___grecaptcha_cfg` etc.
2. **Isolated (content-script) world** — `processor.js` files, `clicker.js` and the core
   helpers. They have `chrome.*` and jQuery but no page globals.
3. **Background service worker** — `background/background.js`, which owns the HTTP API client
   (`common/api.js`, class `TwoCaptcha`).

Page world → isolated world uses **DOM mailboxes**; isolated world → background uses a
**`chrome.runtime` port**.

### 2.1 DOM mailbox: `<captcha-widget>` (page → isolated, widget announcements)

`content/core_helpers.js` defines, in the page world:

- `registerCaptchaWidget(info)` — creates `<captcha-widget>` inside `<captcha-widgets>` in
  `<head>`; each key of `info` becomes a `data-*` attribute (so `camelCase` → `data-camel-case`).
- `isCaptchaWidgetRegistered(captchaType, widgetId)` — string-compares `data-captcha-type` and
  `data-widget-id`.
- `resetCaptchaWidget(captchaType, widgetId)` — sets `data-reset="true"` on the matching node.
- `getCaptchaWidgetButton(captchaType, widgetId)` — returns
  `.captcha-solver[data-captcha-type='X'][data-widget-id='Y']`.

The content script polls `<head>` every 2 s (`content/script.js`), reads `dataset` through
`prepareWidgetInfo()` (which maps the strings `'null'`, `'false'`, `'true'` back to
`null`/`false`/`true`) and, for a previously unseen widget, builds the solver button and posts
an `update` message to the background.

Attributes observed in this subsystem (union over all types):

| attribute | meaning | written by |
| --- | --- | --- |
| `data-captcha-type` | `recaptcha`, `recaptcha_audio`, `turnstile`, `hcaptcha` | every register call |
| `data-widget-id` | reCAPTCHA client id / audio timestamp / Turnstile sitekey / `0` for hCaptcha | hunters, interceptors |
| `data-version` | `v2`, `v2_invisible`, `v3` | reCAPTCHA hunter/interceptor |
| `data-sitekey` | site key | reCAPTCHA / Turnstile / hCaptcha |
| `data-action` | v3 page action | reCAPTCHA |
| `data-s` | reCAPTCHA `data-s` token | reCAPTCHA hunter |
| `data-callback` | global callback **name** | reCAPTCHA hunter/interceptor, hCaptcha |
| `data-enterprise` | `true` for `grecaptcha.enterprise` | reCAPTCHA |
| `data-container-id` | DOM id of the widget container | all |
| `data-binded-button-id` | DOM id of the submit button (`bind:`) | reCAPTCHA hunter |
| `data-input-id` | DOM id of the Turnstile host | Turnstile |
| `data-pageurl`, `data-data`, `data-pagedata` | Turnstile `cData` / `chlPageData` | Turnstile interceptor |
| `data-body`, `data-lang` | base64 audio + document language | audio hunter |
| `data-loaded`, `data-reset`, `data-disposable`, `data-count-errors`, `data-response` | runtime state | content script |

### 2.2 DOM mailbox: `<solver-ext-message>` (page → isolated, requests)

`content/communication_helpers.js` defines `window.sndMsgSlvr(action, data)` in the page world:
it appends `<solver-ext-message data-action=… data-message-id=Date.now() data-data=encodeURIComponent(JSON)>`
to `body > solver-ext-messages`, then polls `data-response` every 200 ms and resolves with
`JSON.parse(decodeURIComponent(response))` (or rejects with `Error(response.error)`).

`content/script.js` consumes that mailbox every 200 ms. Actions:

| `data-action` | request payload | response payload |
| --- | --- | --- |
| `getConfig` | — | full `Config.getAll()` object |
| `solve` | `{captchaType, widgetId, params}` | `{response: "<token>"}` or `{error: "<message>"}` |
| `getRecaptchaV3InterceptorInfo` | — | `{extId, i18n:{solving, solved}}` |
| anything else | — | `{error: 'unknown_action'}` |

Only `interceptor.js` (reCAPTCHA) actually uses `sndMsgSlvr` — for `getConfig`. The `solve`
action exists in the mailbox but no file in this subsystem posts it.

### 2.3 `chrome.runtime` port

`content/script.js`: `chrome.runtime.connect({name:'content'})`.

Outgoing:

```
{name:'update', command:'2captcha-devtools', data:{
    captchaType, captchaName,
    params:    {key: apiKey, method: captchaType, ...Config.mapParams(processor.getParams(w,c)), json:1},
    params_v2: {clientKey: apiKey, task: processor.getParamsV2(w,c)}
}}
{action:'solve', captchaType, widgetId, params}                  // solver button clicked
{action:'solve', captchaType, widgetId, params, messageId}       // relayed from the page mailbox
```

Incoming (handled in `content/script.js`):

```
{action:'solve', request:{captchaType, widgetId[, messageId]}, response:{code, captchaId}}
{action:'solve', request:{...}, error:'<message>'}
```

`background/background.js` routes by `port.name + '_' + action`:
`content_solve(request) = API[request.captchaType](request.params)`, so the *API method name is
the captchaType* (`recaptcha`, `recaptcha_audio`, `turnstile`, …), and it answers with
`{action: request.action, request, response}` or `{action: request.action, request, error: err.message}`.
Unknown methods produce a caught `TypeError: API.x is not a function`.

The **clicker** uses the same port but its own command vocabulary (§3.5):

```
out: {command:'recaptcha', params:{method:'base64', recaptcha:1, body, textinstructions,
                                   recaptcharows, recaptchacols, img_type:'recaptcha', previousID}}
     {command:'solved'}
in : {command:'recaptcha', request, response:{code, captchaId}}
     {command:'recaptcha', request, error}
```

`background.js` handles `command:'recaptcha'` explicitly (`API.grid(params)`), `command:'solved'`
(logs `Captcha already solved`) and forwards everything else by port name.

### 2.4 Callback delivery (isolated → page)

`content/script.js#doActionsOnSuccess` writes the token into a throwaway
`<textarea id="twcpt-callback-trigger" data-function="<callback name>" value="<token>">`.
`content/communication_helpers.js` polls for it every second and calls
`window[data-function](value)` in the page world. That is how `grecaptcha`/`hcaptcha`/Turnstile
callbacks are invoked — never directly from the isolated world.

## 3. reCAPTCHA (v2 / v2-invisible / v3)

### 3.1 How the widget is found

`recaptcha/hunter.js` (page world, `setInterval` every **2000 ms**) requires both
`window.___grecaptcha_cfg` and `___grecaptcha_cfg.clients` to be defined, then iterates
`for (clientId in ___grecaptcha_cfg.clients)` and registers each client whose `id` is not yet
known (`isCaptchaWidgetRegistered('recaptcha', client.id)`).

Per client it derives:

- **version** — default `'v2'`; `'v3'` if any nested object of the client has a `classList`
  that `contains('grecaptcha-badge')`; downgraded to `'v2_invisible'` if any *string* value of
  the client equals `'fullscreen'`.
- **containerId** — scans client properties whose value has a `nodeType` (DOM node):
  - node has `id` → use it;
  - else node has `dataset.sitekey` → assign `'recaptcha-container-' + Date.now()`, use it;
  - else for `v2` only: remember the first such node and skip it; a later property that
    `isSameNode(firstNode)` then gets the generated id. So the id is only created when the same
    element is referenced twice, and the first node by itself stays unnamed.
- **sitekey / action / s / callback / bind** — from the nested object that has **both**
  `sitekey` and `action` defined; `s` is reCAPTCHA's `data-s` token.
- **bind** — a string becomes `bindedButtonId` directly; an element gets
  `id = 'recaptchaBindedElement' + client.id`; if `bind` is falsy the hunter falls back to
  `document.querySelector('form[method="post"] button')` and gives it the same id pattern.
- **enterprise** — `!!(grecaptcha && grecaptcha.enterprise)`.
- if `callback` is a function it is published as `window['reCaptchaWidgetCallback' + client.id]`
  and the record stores that **name** (functions cannot travel through a DOM attribute).

`recaptcha/interceptor.js` (page world) covers programmatic v3 use: it replaces
`window.grecaptcha` with an accessor and wraps `grecaptcha.execute`, `grecaptcha.reset`,
`grecaptcha.enterprise.execute` and `grecaptcha.enterprise.reset`.

### 3.2 Parameters read and method string

`recaptcha/processor.js` reads the widget record only — it does not look at the page.

DOM side (`getBindedElements`):

- `widget.bindedButtonId` → `$('#' + bindedButtonId)`
- otherwise → `$('#' + containerId + ' ' + 'textarea[name=g-recaptcha-response]')`
  (or just `textarea[name=g-recaptcha-response]` when `containerId` is missing)

Legacy HTTP parameters (`getParams`, method string **`userrecaptcha`**):

```
method: 'userrecaptcha'
googlekey: widget.sitekey
url: location.href
invisible: 0 | 1            (1 for v2_invisible)
enterprise: 0 | 1
version: 'v2' | 'v3'
score: config.recaptchaV3MinScore        (v3 only)
action: widget.action                    (when present)
'data-s': widget.s                       (when present; note the hyphenated key)
```

Modern createTask parameters (`getParamsV2`):

```
type: 'RecaptchaV2TaskProxyless'
      | 'RecaptchaV2EnterpriseTaskProxyless'   (widget.enterprise)
      | 'RecaptchaV3TaskProxyless'             (v3)
websiteKey: widget.sitekey
websiteURL: location.href
isInvisible: true                (v2_invisible)
minScore: config.recaptchaV3MinScore  (v3)
isEnterprise: true               (v3 + enterprise)
pageAction: widget.action
recaptchaDataSValue: widget.s
```

`getName()` returns `reCAPTCHA` + `V2` | `V2 Invisible` | `V3` + `Enterprise`, space-joined.

### 3.3 Where the token is written

**v2 / v2-invisible:** `processor.onSolved` calls
`getBindedElements(widget).textarea.val(answer)`; if no textarea was bound it uses
`getForm(widget).find('textarea[name=g-recaptcha-response]').val(answer)`. `getForm` is
`textarea.closest('form')` or `button.closest('form')`.

**v3 (and enterprise v3):** the widget that `interceptor.js#createV3Widget` registers uses
`widgetId = parseInt(Date.now() / 1000)` and `callback = 'rv3ExecCallback' + widgetId`. That
callback, installed on `window`, writes

```js
getCaptchaWidgetButton('recaptcha', widgetId).dataset.response = token;
```

`waitForWidgetToken(widgetId)` then polls `getCaptchaWidgetButton('recaptcha', widgetId)` every
500 ms and resolves `grecaptcha.execute()` with `dataset.response`.

The v3 widget is anchored to `document.querySelector('.grecaptcha-badge')` (its `id` is set to
`'recaptcha-badge-' + widgetId` if empty) and carries `action: actionOptions ? actionOptions.action : ''`,
`s: null`, `containerId: badge.id`.

### 3.4 Solver button placement (affects where the token can be written)

`attachButton` un-hides the response textarea's wrapper:
`textarea.parent().css({height:'auto', display:'block'})` and
`textarea.parent().parent().css({height:'auto'})`.
For `v2` / `v2_invisible` the button is appended to `textarea.parent()`.
For `v3` it is inserted **after the first `<form>` on the page** (`$('form').after(button)`) when
any form exists, else into `textarea.parent()`. If the widget was bound to a submit button the
button is inserted with `bound.button.after(button)`.

### 3.5 Click mode (`recaptchaV2Type === 'click'`) — separate path

When `config.isPluginEnabled && config.enabledForRecaptchaV2 && config.recaptchaV2Type === 'click'`
the clicker takes over; it does **not** use the `solve` action or the solver button at all
(no `onSolved`, no token write). It drives the challenge itself once per second:

- `#recaptcha-anchor`, `aria-checked="true"` → `{command:'solved'}`
- `#recaptcha-reload-button` → used to refresh on solver error
- `#rc-imageselect` present → challenge is open
- `.rc-imageselect-tile`, `.rc-imageselect-tile img`, `.rc-imageselect-instructions`,
  `.rc-imageselect-error-select-more`, `.rc-imageselect-error-dynamic-more`,
  `.rc-imageselect-incorrect-response`, `.rc-imageselect-dynamic-selected`,
  `#recaptcha-verify-button` → challenge state
- tile images are classified by `naturalWidth`: `>= 300` = grid background, `=== 100` = overlay tile
- the screenshot is composited on a `<canvas>` of `gridSize * 100` px (grid `3` for 9 tiles,
  `4` for 16) and sent as `params.body` (base64 after `';base64,'`); `recaptcharows` /
  `recaptchacols` = `gridSize`; `img_type: 'recaptcha'`; `method: 'base64'`; `recaptcha: 1`;
  `textinstructions` = the prompt text; `previousID` = last `captchaId`.
- the answer `response.code` is parsed with `/(\d+)/gm` and each number is used as a
  **1-based tile index**: `tiles[n - 1].click()`.
- clicks are preceded by a cubic-bezier `mousemove` path (`bezierPoints`, 10–20 samples),
  `mousedown`/`mouseup` pairs on `document.body` with 50–100 ms spacing.

## 4. reCAPTCHA audio

### 4.1 How the widget is found

`recaptcha_audio/hunter.js` (not part of the assigned set; read for context) polls every 1000 ms:

- clicks `.recaptcha-checkbox-border` once to open the challenge,
- removes `#recaptcha-help-button` and gives `.help-button-holder` the id
  `'help-button-holder-' + parseInt(Date.now()/1000)`,
- waits for `audio#audio-source`, fetches its `src`, base64-encodes the bytes with
  `btoa(String.fromCharCode.apply(null, new Uint8Array(arrayBuffer)))`,
- registers
  `{captchaType:'recaptcha_audio', widgetId:<timestamp>, containerId:'help-button-holder-<ts>',
    body:<base64>, lang:document.documentElement.lang}`
  and freezes the injected `.twcpt-button-holder` with `style="animation: blink 1s linear infinite;"`.

### 4.2 Parameters read and method strings

`recaptcha_audio/processor.js`:

- `canBeProcessed`: `config.enabledForRecaptchaAudio` and `widget.body`.
- `getParams`: `{type: 'audio', body: widget.body, lang: widget.lang}` (no method key; the
  background's `API['recaptcha_audio']` sets `method = 'audio'` itself in `common/api.js`).
- `getParamsV2`: `{method: 'AudioTask', body: widget.body, lang: widget.lang}`.
- `getName`: `'reCAPTCHA Audio'`.
- `getForm`: `document.getElementById(widget.containerId).closest('form')`.

### 4.3 Where the token is written

`onSolved` → `inputAnswer(answer)`:

1. `document.querySelector('#audio-response').value = answer`
2. dispatches `new Event('input', {bubbles: true, data: answer})` on that input
3. waits 100 ms
4. `document.querySelector('#recaptcha-verify-button').click()`

The button itself is placed with `$('#' + containerId).closest('body').after(button)`, i.e. as a
sibling of `<body>`, not inside the widget.

## 5. Cloudflare Turnstile

### 5.1 How the widget is found

Two independent paths:

**`turnstile/hunter.js`** (page world, every 2000 ms) — for widgets rendered statically:

- `document.getElementById('cf-turnstile')`;
- fallback: `document.querySelector(btoa('aW5wdXRbbmFtZT0iY2YtdHVybnN0aWxlLXJlc3BvbnNlIl0='))`
  then `.parentNode` — **the literal is base64 of `input[name="cf-turnstile-response"]` but it is
  passed through `btoa()` again**, so the selector is the doubly-encoded text and never matches
  (see §8.2);
- sitekey from `element.getAttribute('data-sitekey')`; sitekey doubles as `widgetId`;
- id `'turnstile-input-' + sitekey` if the element has none;
- registers `{captchaType:'turnstile', widgetId:<sitekey>, sitekey, inputId}`.

**`turnstile/interceptor.js`** (page world) — for `turnstile.render()`:

- polls every **1 ms** until `window.turnstile` exists, then replaces it with a `Proxy`;
- the `get` trap returns a proxied `render`; its `apply` trap receives `(container, options)`,
  calls `registerWidget([container, options])` and **returns `null` without calling the original
  renderer**;
- `container.parentElement || container` becomes the DOM host, id
  `'turnstile-input-' + options.sitekey`;
- `options.callback` is stored as `window.turnstileCallback`;
- registers
  `{captchaType:'turnstile', widgetId: options.sitekey, sitekey: options.sitekey,
    pageurl: window.location.href, data: options.cData, pagedata: options.chlPageData,
    action: options.action, inputId: host.id}`.

### 5.2 Parameters read and method string

`turnstile/processor.js` — the widget DOM is always `$('#' + widget.inputId).parent()`
(`getHelper`); `canBeProcessed` needs `config.enabledForTurnstile` and `widget.sitekey`.

Legacy parameters (`getParams`, method string **`turnstile`**):

```
method: 'turnstile'
url: location.href
sitekey: widget.sitekey
pageurl: widget.pageurl
data: widget.data            (cData)
pagedata: widget.pagedata    (chlPageData)
action: widget.action
userAgent: navigator.userAgent
```

Modern createTask parameters (`getParamsV2`): `type: 'TurnstileTaskProxyless'`,
`websiteURL: location.href`, `websiteKey`, `data`, `pagedata`, `action`, `userAgent`.

`getName` returns `'Cloudflare Turnstile'`; `getCallback` returns `null` (the callback is handled
by `validate.js`, §5.3). `attachButton` sizes the button to `helper.outerWidth()`, marks
`button[0].dataset.disposable = true` and appends it into the helper; it bails out if the helper
already contains a `.captcha-solver`.

### 5.3 Where the token is written

`onSolved(widget, answer)`:

1. `helper.find('input[name="cf-turnstile-response"]').val(answer)` (only if it matched)
2. `helper.find('input[name="g-recaptcha-response"]').val(answer)` (only if it matched)
3. appends
   `<div class="twcpt-turnstile-helper">\n                <input type="hidden" name="token">\n            </div>\n        `
   to the helper
4. `document.querySelector('.twcpt-turnstile-helper input').value = answer`
5. injects `<script src=chrome.runtime.getURL('content/captcha/turnstile/validate.js')>` into
   `document.body`.

`validate.js` (page world) is:

```js
typeof window['turnstileCallback'] === 'function'
    && window['turnstileCallback'](document.querySelector('.twcpt-turnstile-helper input')['value']);
```

So the actual callback invocation happens in the page world, reading the hidden
`name="token"` input.

## 6. hCaptcha

**There is no hCaptcha code in this 3.7.2 snapshot.** `upstream-3.7.2/content/captcha/` contains no
`hcaptcha/` directory, `upstream-3.7.2/manifest.json` injects no hCaptcha script, `common/api.js`
has no `hcaptcha` method, and `grep -ri hcaptcha` over the whole snapshot returns nothing.
The requested `upstream-3.7.2/content/captcha/hcaptcha/processor.js` therefore does not exist
and could not be deobfuscated.

For reference, the repository root (`2captcha-solver`, manifest 3.3.3) does ship
`content/captcha/hcaptcha/{processor,interceptor,hunter}.js`, and these are **already unobfuscated**.
`content/captcha/hcaptcha/processor.js` in this output tree is a formatting/renaming pass over
that 3.3.3 file (provenance warning in its header), with selectors unchanged:

- **found by** the 3.3.3 hunter: `document.querySelector('textarea[name=h-captcha-response]')`,
  container = `textarea.parentNode` (id `hcaptcha-container-<Date.now()>`), sitekey from
  `container.dataset.sitekey`, callback from `container.dataset.callback`, `widgetId: 0`;
  additionally the 3.3.3 interceptor wraps `window.hcaptcha.render(container, opts)` and
  `hcaptcha.getResponse`/`grecaptcha.getResponse` (reading `[name=h-captcha-response]`).
- **parameters**: `{url: location.href, sitekey: widget.sitekey}` — no method key and no
  `getParamsV2`; `TwoCaptcha#hcaptcha()` adds `method = 'hcaptcha'`.
- **token written to**: `$('#' + widget.containerId).find('textarea').val(answer)` **and**
  `$('#' + widget.containerId).find('iframe').attr('data-hcaptcha-response', answer)`.
- `canBeProcessed` additionally requires `$('#' + widget.containerId).length`.

## 7. The solver button state machine, and every path to `error`

The button is built in `content/script.js#createSolverButton`:

```html
<div class="captcha-solver captcha-solver_<buttonPosition>" data-state="ready"
     data-captcha-type="<type>" data-widget-id="<id>">
    <div class="captcha-solver-image"><img src="…/icon_32.png"></div>
    <div class="captcha-solver-info">chrome.i18n.getMessage('solveWith2Captcha')</div>
</div>
```

`data-state` ∈ `ready | solving | solved | error`; the label is
`.captcha-solver-info` text; `data-count-errors` counts failures.
`changeSolverButtonState(button, state, text)` sets `data-state`, the label text, and
increments `data-count-errors` when `state === 'error'`.

No file in this subsystem ever sets the state itself. Processors only report parameters
(`getParams`/`getParamsV2`) and write tokens (`onSolved`). All state transitions are driven by
`content/script.js`.

### 7.1 Path A — the backend reported a failure

```
background port → {action:'solve', request:{captchaType,…,messageId?}, error:'<msg>'}
      → changeSolverButtonState(button, 'error', <msg>)
      → data-count-errors = (data-count-errors || 0) + 1
      → tryAgain(button)
```

What raises `<msg>`: `background/background.js#content_solve` =
`await API[request.captchaType](request.params)`, whose rejection message is forwarded verbatim.
Concretely:

- an API error text returned by the service (the classic `ERROR_*` codes such as
  `ERROR_WRONG_USER_KEY`, `ERROR_ZERO_BALANCE`, `ERROR_CAPTCHA_UNSOLVABLE`),
- the client-side watchdog `Timeout <n> sec`,
- an HTTP/network failure (`API_CONNECTION_ERROR`, `API_HTTP_CODE_<code>`),
- **a `TypeError` when `API[captchaType]` is not a function** — e.g. `hcaptcha` in 3.7.2, or any
  captchaType that the background has no method for. The button then shows
  `API.hcaptcha is not a function` (browser-specific wording).

`tryAgain(button)` re-reads `config.repeatOnErrorTimes` / `repeatOnErrorDelay` and schedules
`button.click()` after `repeatOnErrorDelay` seconds while
`repeatOnErrorTimes >= parseInt(button[0].dataset.countErrors || 0)`.

If the incoming message carries `request.messageId`, the error is routed to the page mailbox
instead (`respondToWebPageMessage` → `{error}`), and **no button state changes**.

### 7.2 Path B — `EXPIRED` on a disposable button

`createSolverButton`'s click handler starts with:

```js
if (!['ready','error'].includes(button.attr('data-state'))) return;
if (button[0].dataset.countErrors && button[0].dataset.disposable)
    return changeSolverButtonState(button, 'error', 'EXPIRED');
```

`data-disposable` is set **only** by `turnstile/processor.js#attachButton`
(`button[0].dataset.disposable = true`). So: a Turnstile button that has already failed once can
never be tried again — the next click (including the automatic retry scheduled by `tryAgain`)
immediately sets state `error` with the literal label `EXPIRED`, and increments
`data-count-errors` again.

### 7.3 Non-error dead ends (worth knowing)

- If the background has no handler for `port.name + '_' + action`
  (`self[...] === undefined`), it posts **nothing** — the button stays `solving` forever.
  The clicker also produces this if the port dies: it has no `onDisconnect` handler.
- If `getWidgetInfo()` returns `null` (the `<captcha-widget>` node disappeared between the
  click and `Config.getAll()` resolving), `processor.getParams(null, config)` throws inside the
  promise chain and the button stays `solving`.
- A `TypeError` in `doActionsOnSuccess` (e.g. the callback textarea for a removed button) is
  thrown after the `solved` state was already applied.
- Solver errors in the **clicker** path never touch a button: they call
  `clickReloadButton()` (`#recaptcha-reload-button`), clear `lastChallengeSignature`, bump the
  internal `attempts` counter (stop at 10) and continue.

## 8. What looks broken against today's web (2026)

### 8.1 hCaptcha is missing entirely

`upstream-3.7.2` ships no hCaptcha processor, hunter, interceptor, manifest entry or
`API.hcaptcha` method, while hCaptcha is one of the three dominant widget types. The 3.3.3
processor cannot simply be dropped in either: 3.7.2's `content/script.js` calls
`processor.getParamsV2(widget, config)` and `processor.getName(widget, config)`
unconditionally, and the 3.3.3 hCaptcha processor defines **neither**, so the widget loop would
throw `TypeError: …getParamsV2 is not a function` for every hCaptcha widget (and skip the rest of
that tick). Even with those added, `background.js` would call `API['hcaptcha']`, which does not
exist in 3.7.2's `common/api.js`.

### 8.2 Turnstile

- **`btoa()` on an already-base64 literal** (`turnstile/hunter.js`): the fallback selector for
  `input[name="cf-turnstile-response"]` is double-encoded, so it can never match. It should be
  `atob(...)`. Consequence: any Turnstile widget not rendered with `id="cf-turnstile"` and not
  going through `turnstile.render()` is invisible to the extension.
- **`#cf-turnstile` only**: modern Cloudflare integration is usually
  `<div class="cf-turnstile" data-sitekey="…">` (implicit rendering). The hunter looks up an
  **id**, never `.cf-turnstile`, so implicit widgets are missed unless `render()` is intercepted.
- **The interceptor never calls the original renderer** (`return null`). On any page that calls
  `turnstile.render(container, opts)` the widget simply does not appear, and the page's
  `widgetId` is `null` — `turnstile.remove()`, `turnstile.reset()`, `turnstile.getResponse()`
  and any code awaiting a real widget break. It is an intentional take-over, but it is
  incompatible with pages that need the real widget to exist.
- **`window.turnstileCallback` is a single global slot**; the last `render()` wins, so two
  Turnstile widgets on one page get each other's tokens.
- The interceptor polls with `setInterval(…, 1)` (1 ms) — a busy 1 kHz timer until
  `window.turnstile` appears.
- The token input the solver creates (`<div class="twcpt-turnstile-helper"><input name="token">`)
  is appended to the widget host, which is often *outside* the `<form>`; with
  `autoSubmitForms` the form is submitted without that field (and without Cloudflare's own
  hidden `cf-turnstile-response` if the widget was never rendered).
- `document.body.append(script)` for `validate.js` is subject to the **page's CSP** in MV3; on
  sites with a strict `script-src` the callback is never fired.
- `data`, `pagedata`, `action`, `userAgent` are passed straight through; there is no handling of
  Turnstile's `appearance: 'interaction-only'`, `execution: 'execute'` or `language` options.

### 8.3 reCAPTCHA v3 / enterprise interceptor

- `createV3Widget` does `let badge = document.querySelector('.grecaptcha-badge'); badge.id = …`
  with **no null check**: on pages where the badge is not in the DOM (v3 with
  `badge: 'hidden'` removed by CSS/JS, enterprise variants, badge inside a shadow root), every
  `grecaptcha.execute()` rejects with `TypeError: Cannot read properties of null (reading 'id')`.
- Widget ids are `parseInt(Date.now()/1000)` — two `execute()` calls in the same second collide,
  and so do the `rv3ExecCallback<id>` globals.
- `rv3ExecCallback` writes `getCaptchaWidgetButton('recaptcha', widgetId).dataset.response`
  without a null check; after a `reset` (which removes the button) this throws inside Google's
  callback.
- `sndMsgSlvr('getConfig')` has no timeout and no rejection path: if the isolated world is not
  there (extension reloaded, `content/script.js` blocked, page in a sandboxed iframe without
  `allow-scripts`), `grecaptcha.execute` **never settles** and the page hangs instead of falling
  back to Google.
- Each read of `window.grecaptcha` re-wraps `execute`/`reset` and captures the previously
  wrapped function as `originalExecute`; passthrough calls therefore chain through every wrapper
  ever installed (unbounded growth, one layer per property read).
- The `reset` wrapper picks `Object.keys(___grecaptcha_cfg.clients)[0]` and then takes
  **`key[0]`** (the first *character* of the key string), not the key — works only because keys
  are single characters like `"0"`.

### 8.4 reCAPTCHA hunter

- `___grecaptcha_cfg.clients` is undocumented internal state; the heuristics here
  (`classList.contains('grecaptcha-badge')` ⇒ v3, any string value `'fullscreen'` ⇒ v2_invisible,
  "second distinct DOM node" ⇒ container) break whenever Google reshapes the client object.
  v2-invisible and enterprise widgets can expose the badge too, so version detection may
  mislabel v2_invisible as v3.
- `document.querySelector('form[method="post"] button')` is a very broad fallback: it grabs the
  first POST-form button on the page, so `bindedButtonId` can point at an unrelated form.
- ids are interpolated into jQuery selectors without escaping (`'#' + containerId + ' '`,
  `'#' + bindedButtonId`); ids containing `.`, `:` or `[` produce invalid selectors and throw
  `Syntax error, unrecognized expression`.
- The hunter calls `grecaptcha.enterprise` while the interceptor's `window.grecaptcha` getter is
  installed, which re-wraps the object just to test a flag.

### 8.5 reCAPTCHA v2 click solver (legacy "click" mode)

- Depends on reCAPTCHA's internal challenge DOM: `.rc-imageselect-instructions`,
  `.rc-imageselect-tile`, `.rc-imageselect-tile img`, `.rc-imageselect-dynamic-selected`,
  `.rc-imageselect-error-select-more`, `.rc-imageselect-error-dynamic-more`,
  `.rc-imageselect-incorrect-response`, `.rc-imageselect-target`, `#recaptcha-anchor`,
  `#recaptcha-verify-button`, `#recaptcha-reload-button`. Several of these are queried without a
  null check (`document.querySelector('.rc-imageselect-instructions').innerText`), so a markup
  change throws instead of degrading.
- `imageToDataUrl` sets `img.src` **before** `img.setAttribute('crossOrigin','anonymous')`, and
  the challenge images are served from Google's image hosts; without CORS the canvas is tainted
  and `toDataURL()` throws `SecurityError`. Even with the attribute set, the request has already
  been issued.
- Tile classification assumes `naturalWidth === 100` for overlay tiles and `>= 300` for the
  background; reCAPTCHA has shipped other tile metrics.
- `canvas` compositing assumes a `gridSize * 100` px image.
- `randRange(min, max)` is inclusive, so `randRange(0, tiles.length)` can return `tiles.length`
  and `tiles[index].click()` throws on `undefined`; the same inclusive bound affects
  `randRange(-5, 5)` jitter and the sample counts.
- The synthetic input is `document.createEvent('MouseEvent')`/`initMouseEvent` (deprecated),
  `new MouseEvent('mousemove'|'mousedown'|'mouseup')` on `document.body`, and `Element.click()`.
  All of it is `isTrusted === false`; modern reCAPTCHA scores it as automation. `elementFromPoint`
  can also return `null` (→ TypeError) in the unused `dispatchSyntheticClick` path.
- Google has been steering new integrations to v3/Enterprise, so plain v2 checkbox challenges keep
  getting rarer; and `recaptchaV2Type: 'click'` is a legacy, non-default option (the default is
  `'token'`, which goes through the normal solve path instead of this file).
- The challenge is only attempted for `gridSize 3x3/4x4`; the "dynamic"/multi-round grid
  (`rc-imageselect-dynamic-selected`) is handled by clicking a random tile, which burns attempts.
- `attempts` is only reset when the anchor becomes checked; `MAX_ATTEMPTS = 10` then stops the
  clicker until the page is reloaded.

### 8.6 reCAPTCHA audio

- Requires `#recaptcha-audio-button`, `audio#audio-source`, `#recaptcha-help-button`,
  `.help-button-holder`, `.rc-audiochallenge-play-button > button`, `#audio-response`,
  `#recaptcha-verify-button`. Google rate-limits and frequently disables audio challenges
  (`.rc-doscaptcha-body` is treated as "blocked"), so the 10 s `Promise.race` usually ends in
  the blocked branch.
- The hunter's `btoa(String.fromCharCode.apply(null, new Uint8Array(buffer)))` spreads the whole
  MP3 into one `apply` call — a few hundred KB exceeds the engine's argument limit and throws
  `RangeError: Maximum call stack size exceeded`.
- `new Event('input', {bubbles:true, data:answer})`: `data` is not a member of `EventInit`
  (only of `InputEvent`), so it is silently dropped; frameworks reading `event.data` see
  `undefined`.
- `$('#' + containerId).closest('body').after(button)` puts the button outside `<body>`'s flow
  (browsers hoist it), and `document.getElementById(containerId).closest('form')` will not find
  a form for the injected help holder → auto-submit does nothing.

### 8.7 Cross-cutting

- **CSP**: every hunter/interceptor and `validate.js` is loaded as a page-world `<script src>` via
  `chrome.runtime.getURL`. In MV3 that load is subject to the *page's* `script-src`; a growing
  number of sites (Cloudflare-protected ones especially) block extension URLs, which silently
  disables the whole subsystem (no widget registered, no error shown).
- **Idle/terminated service worker**: the clicker keeps a port but has no `onDisconnect`
  handling; `content/script.js` only clears its polling interval.
- **Unescaped ids in selectors** (see §8.4) affect `getSolverButton`,
  `getCaptchaWidgetButton`, `getHelper` and `getBindedElements`.
- `$('form').after(button)` for v3 inserts the button after *every* form on the page (jQuery
  clones for all but one), producing several buttons that share `data-widget-id`.
- `data-*` round-tripping stringifies everything: `getParams` therefore sends numeric `0/1` for
  `invisible`/`enterprise` and the literal key `'data-s'`; that is what the legacy API expects,
  but it is easy to "fix" incorrectly when refactoring.

## 9. Verification notes and remaining opacity

- The string tables were executed, not guessed. The decoder is self-checking: the same obfuscator
  left many occurrences of the same words as plain literals (`'version'`, `'sitekey'`,
  `'recaptcha'`), and every decoded slot agrees with them. Rotated indices were validated by
  running the bundle's own rotation loop in a `vm`.
- All reconstructed files parse (`node --check`). They were **not** executed in a browser; no
  claim is made that the subsystem works today, only that the reconstruction matches the shipped
  semantics.
- Opaque by nature (documented above rather than invented): the shape of
  `___grecaptcha_cfg.clients`; the `code`/`captchaId` payload produced by `API.grid`; the exact
  API field renaming performed by `Config.mapParams` for each method — note that `mapParams` is
  applied **only** when composing the devtools `update` message, while the `action:'solve'`
  request carries `getParams()` verbatim (plus `proxy`/`proxytype` from `attachProxyParams`).
- Functions that are dead in this build are kept and marked as such in `clicker.js`:
  `onCoordsResponse`, `tileCoordsFromElement`, `mouseClickViaEvent`, `dispatchSyntheticClick`.
  Likewise `isAnchorChecked()` always returns `false`, so the `if (isAnchorChecked()) …` early
  return in `checkAnchorState()` is unreachable (kept verbatim).
- `content/captcha/turnstile/validate.js` was read (it is the only writer of the Turnstile
  callback) but is not part of the assigned set, so it is quoted rather than reconstructed.
  `content/captcha/recaptcha_audio/hunter.js` was likewise read for §4.1 only.
