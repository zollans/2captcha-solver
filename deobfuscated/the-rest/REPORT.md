# `the-rest` subsystem — image / WAF / Arkose / Capy / Yandex / FriendlyCaptcha

Deobfuscation of the "everything that is not reCAPTCHA/Turnstile/hCaptcha/Geetest"
captcha handlers in `2captcha-solver` **3.7.2** (MV3).

Source of truth: `upstream-3.7.2/content/captcha/**` (javascript-obfuscator output:
string array + rotating IIFE + hex-indexed decoder + `obj['key']` access).
Method: each file was evaluated in a stubbed Node `vm` sandbox to recover its
string array in the already-rotated order, every `decoder(0xNN)` call site was
replaced by its literal, and the code was then rewritten by hand with descriptive
names. All literals in the reconstructions were machine-diffed against the decoded
originals (selectors, attribute names, message names, API parameter names, and the
297-character Amazon helper HTML are byte-identical).

## Scope

Assigned files, reconstructed 1:1 under `deobfuscated/the-rest/`:

| File | Role |
| --- | --- |
| `content/captcha/normal/processor.js` | image CAPTCHA: API params, answer typing |
| `content/captcha/normal/hunter.js` | image CAPTCHA: XPath discovery + base64 reader |
| `content/captcha/amazon_waf/processor.js` | Amazon WAF: params + token placement |
| `content/captcha/arkoselabs/processor.js` | ArkoseLabs/FunCaptcha |
| `content/captcha/capy/processor.js` | Capy Puzzle |
| `content/captcha/yandex/processor.js` | Yandex SmartCaptcha |
| `content/captcha/friendly_captcha/hunter.js` | FriendlyCaptcha detection only |

Sibling files were read but **not** reconstructed (they are other subsystems'
deliverables); they are cited where a fact depends on them:
`normal/background.js`, `amazon_waf/{interceptor,validate}.js`,
`arkoselabs/{hunter,interceptor}.js`, `capy/hunter.js`,
`yandex/{hunter,interceptor}.js`.

## 1. Message protocol

### 1.1 Processor ↔ framework (in-page, no `chrome.*`)

Each processor file calls `CaptchaProcessors.register({ ... })` once with a
`captchaType` string plus up to ten hooks. This object *is* the protocol:

| Hook | Signature | Contract |
| --- | --- | --- |
| `canBeProcessed` | `(widgetInfo, settings) => bool` | feature switch (`enabledFor*`) **and** required key present |
| `attachButton` | `(widgetInfo, settings, $button)` | dock the solve button |
| `clickButton` | `(widgetInfo, settings, $button)` | auto-click when `autoSolve*` is on |
| `getName` | `(widgetInfo, settings) => string` | label shown by the framework |
| `getParams` | `(widgetInfo, settings) => object` | legacy `/in.php` form fields (`method`, `body`, …) |
| `getParamsV2` | `(widgetInfo, settings) => object` | JSON API task body (`type`, …) |
| `onSolved` | `(widgetInfo, solution[, settings]) => void` | write the answer/token into the page |
| `getForm` | `(widgetInfo) => jQuery` | form used for the "submit after solve" path |
| `getCallback` | `(widgetInfo) => fn|null` | page callback to invoke after solving |
| `getHelper` | `(widgetInfo[, settings]) => jQuery` | (not a framework hook; local helper reused by the above) |

`captchaType` values seen here: `normal`, `amazon_waf`, `arkoselabs`, `capy`,
`yandex`, `friendly_captcha`.

Global functions the hunters call (defined by the framework core, not by these
files): `registerCaptchaWidget(widgetInfo)`,
`window.isCaptchaWidgetRegistered(captchaType, widgetId)` (only `friendly_captcha`
calls it unqualified), and `Config.getAll()/get()/set()` for settings.

### 1.2 `registerCaptchaWidget` payloads (exact fields)

| Type | Fields |
| --- | --- |
| `normal` | `captchaType:'normal'`, `widgetId:0`, `imageId`, `inputId`, `containerId` (the `<form>`, may be `undefined`), `base64` |
| `friendly_captcha` | `captchaType:'friendly_captcha'`, `widgetId:0`, `containerId` (id synthesised as `friendly_captcha-<Date.now()>` when absent), `sitekey` |
| `amazon_waf` *(interceptor)* | `captchaType:'amazon_waf'`, `inputId`, `widgetId` (= `renderCaptcha` container id, defaulted to `captcha-container`), `pageurl`, `sitekey`, `iv`, `context`, `challenge_script`, `captcha_script` |
| `arkoselabs` *(hunter)* | `captchaType:'arkoselabs'`, `widgetId:0`, `pkey`, `surl`, `inputId` |
| `capy` *(hunter)* | `captchaType:'capy'`, `captchakey`, `apiServer`, `widgetId:0`, `inputId` |
| `yandex` *(hunter/interceptor)* | `captchaType:'yandex'`, `widgetId:<sitekey>`, `sitekey`, `inputId` |

`widgetInfo` also carries `data` (URI-encoded JSON) and `callback` for Arkose;
those are attached by the interceptor/`content/script.js` layer, not by the
hunter.

### 1.3 `chrome.*` messages (only in the image CAPTCHA path)

| Direction | Message | Payload |
| --- | --- | --- |
| content → background | `chrome.runtime.sendMessage` | `{ command: 'loadTaintedImageInBackgroundFrame', img_src: <img.src> }` |
| background → content | reply | `{}` when the background has a DOM, `undefined` otherwise (`normal/background.js`) |
| background → tab | `chrome.tabs.sendMessage(tabId, msg, {frameId})` | `{ command: 'getContextMenuEl', showManual: bool, element: 'image'|'input' }` |

Storage (used as a message bus for the offscreen image read):
`chrome.storage.local` keys `taintedImageBase64` (written by the hidden frame,
polled and then `remove()`d by the content script) and `imageManualShown`.

### 1.4 Settings keys read by this subsystem

`enabledForNormal`, `autoSolveNormal`, `normalSources[{host,image,input}]`,
`enabledForAmazonWaf`, `autoSolveAmazonWaf`, `enabledForArkoselabs`,
`autoSolveArkoselabs`, `enabledForCapyPuzzle`, `autoSolveCapyPuzzle`,
`enabledForYandex`, `autoSolveYandex`, `buttonPosition`.

### 1.5 Window globals touched

`window.isCaptchaWidgetRegistered`, `registerCaptchaWidget` (core);
`window.AwsWafIntegration.getToken` / `.hasToken`, `window.ChallengeScript`
(amazon `validate.js`); `window.CaptchaScript` (amazon interceptor);
`window.ArkoseEnforcement`, `window.arkoselabs_data_dse7f73ek`,
`window.arkoselabs_callback_dse7f73ek` (arkose interceptor);
`window.smartCaptcha` (yandex interceptor).

## 2. Per captcha type

### 2.1 `normal` — image CAPTCHA

**How the widget is found.** There is no widget API. The *user* marks the image
and the answer field once per host through the context menu that
`normal/background.js` creates (`markAsCaptchaSource` on `contexts:['image']`,
`putCaptchaAnswerHere` on `contexts:['editable']`); `saveElementPath(host,
'image'|'input', xpath)` appends/updates `normalSources`. The hunter then, every
**2000 ms**:

1. `new URL(location.href).host` must equal `source.host`;
2. `source.image.length && source.input.length` must both be non-zero;
3. both XPaths must resolve: `document.evaluate(xpath, document, null,
   XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue`;
4. `window.isCaptchaWidgetRegistered('normal', 0)` must be false (`widgetId` is
   hard-coded `0`: one image CAPTCHA per page is supported).

**Parameters read.** Only the image element: its `src`, `naturalWidth`,
`naturalHeight`, `complete`, `onload`, and the private marker attribute
`image-reader="in-progress"` used as a re-entrancy lock. Ids are synthesised when
missing: `normal-captcha-<Date.now()>` (image), `normal-captcha-answer-<Date.now()>`
(input), `normal-captcha-container-<Date.now()>` (the input's `closest('form')`).

**Image encoding.** `src` containing `data:image/` → `decodeURI(src)` with all
whitespace stripped, minus the `^data:image\/(png|jpg|jpeg|pjpeg|gif|bmp|pict|tiff);base64,`
prefix. Otherwise the image is re-encoded: `canvas.toDataURL('image/png')`
(a cross-origin image throws, which is caught) and on that failure the
background-frame route is used: message `loadTaintedImageInBackgroundFrame`
with `img_src`, then `chrome.storage.local` polled every **200 ms** for
`taintedImageBase64`, which is removed once read.

**API method string.** v1: `method: 'base64'`, `body: <base64>`.
v2: `type: 'ImageToTextTask'`, `body: <base64>`.

**Where the answer goes.** Not a token: the text is *typed* into the page.
`onSolved` does `document.getElementById(inputId).value = answer` and dispatches
`new Event('input', {bubbles:true, data:answer})`. `getCallback` returns `null`,
so nothing else is invoked.

### 2.2 `amazon_waf` — Amazon WAF CAPTCHA

**How the widget is found.** By `amazon_waf/interceptor.js`, not by DOM
selectors: it `Object.defineProperty`-wraps `window.CaptchaScript` so that every
`renderCaptcha(...)` call is observed through a `Proxy` `apply` trap. After a
`setTimeout(..., 100)` it registers `inputId`/`widgetId` = the render call's
element id (defaulted to `captcha-container`), `sitekey` = `window.gokuProps.key`
or the render options object, plus `iv`, `context` from the same object, and
`challenge_script` / `captcha_script` = the first `<script src>` values that
contain `/challenge.js` and `/captcha.js`.

**Parameters read.** `captchaInfo.sitekey`, `context`, `challenge_script`,
`captcha_script`, `iv`; `pageurl` is always `location.href`.

**API method string.** v1: `method: 'amazon_waf'` with `sitekey`, `pageurl`,
`context`, `challenge_script`, `captcha_script`, `iv`.
v2: `type: 'AmazonTaskProxyless'` with `websiteURL`, `websiteKey`, `context`,
`challenge_script`, `captcha_script`, `iv`.

**Where the token goes.** Three places, in order:

1. the page's own field `helper.find('challenge.input')` gets
   `solution.captcha_voucher` (guarded by `.length`, so it is a no-op in
   practice — see §4);
2. a helper block `.twcpt-amazon_waf-helper` is appended to the widget's parent
   unless already present, containing two hidden inputs whose values are set to
   `solution.captcha_voucher` and `solution.existing_token`;
3. `content/captcha/amazon_waf/validate.js` is injected as a `<script>` with
   `chrome.runtime.getURL(...)`, i.e. into the page's main world, where it
   **replaces** `window.AwsWafIntegration.getToken` so that it returns
   `{captcha_voucher, existing_token}` from those hidden inputs, replaces
   `hasToken` with `!!input && !!input.value`, and finally calls
   `window.ChallengeScript.submitCaptcha(voucher)` if `ChallengeScript` exists.

So the solution is not typed anywhere; it is injected as a voucher object that
the AWS integration reads back through its own getter.

### 2.3 `arkoselabs` — FunCaptcha

**How the widget is found.** `arkoselabs/hunter.js`, every **2000 ms**:
`document.querySelector("input[name='fc-token']")`. The key material is parsed
*out of that input's value*: `value.split('|')`, then each part `split('=')`,
keys `pk` and `surl`, values `unescape()`d. It also loops all `<iframe>`s and
expands the one whose `data-e2e === 'enforcement-frame'` (sets `data-height` when
missing or `offsetHeight < 200`, then `style.height = data-height + 100 + 'px'`).
The interceptor additionally wraps `window.ArkoseEnforcement` (proxy
`construct` trap) and stashes `encodeURIComponent(JSON.stringify(data))` in
`window.arkoselabs_data_dse7f73ek` and the callback in
`window.arkoselabs_callback_dse7f73ek`.

**Parameters read.** `pkey`, `surl`, `data` (URI-encoded JSON, decoded with
`JSON.parse(decodeURIComponent(...))`), `callback`. `pageurl` is
`document.referrer` when `window.parent != window`, else `document.location.href`.

**API method string.** v1: `method: 'funcaptcha'` with `pageurl`, `publickey`,
optional `surl`, optional `data`. v2: `type: 'FunCaptchaTaskProxyless'` with
`websiteURL`, `websitePublicKey`, optional `funcaptchaApiJSSubdomain` (from
`surl`), optional `data`.

**Where the token goes.** `onSolved` → `$('#' + inputId).val(solution)` — the
`fc-token` input found by the hunter. `getCallback` returns
`captchaInfo.callback` so the framework can also call the site's callback.

### 2.4 `capy` — Capy Puzzle

**How the widget is found.** `capy/hunter.js`, every **2000 ms**:
`document.querySelector('.capy-captcha')`. The key comes from the puzzle script
tag: scan `document.querySelectorAll('script')` for a `src` containing
`/puzzle/get_js/?k=PUZZLE_`, then `captchakey = src.match('(PUZZLE_.*)')[1]` and
`apiServer = new URL(src).origin`. Fallback when no such script exists:
`document.querySelector('[name=capy_captchakey]').value` with
`apiServer = 'https://www.capy.me'`.

**Parameters read.** `captchakey`, `apiServer`; `url` is `location.href`.
`containerId` is the `.capy-captcha` element, whose id is synthesised as
`capy-<captchakey>` when missing.

**API method string.** v1: `method: 'capy'` with `url`, `captchakey`, `apiServer`.
v2: `type: 'CapyTaskProxyless'` with `websiteURL`, `websiteKey`.

**Where the token goes.** `onSolved` writes three hidden fields inside the
helper (the *parent* of the container):
`input[name=capy_captchakey]` ← `solution.captchakey`,
`input[name=capy_challengekey]` ← `solution.challengekey`,
`input[name=capy_answer]` ← `solution.answer`.

### 2.5 `yandex` — SmartCaptcha

**How the widget is found.** `yandex/hunter.js`, every **1000 ms**:
`document.querySelector("input[name='smart-token']")`. The sitekey is read from
the captcha iframe: any `<iframe>` whose `src` contains
`captcha-api.yandex.ru` **or** `smartcaptcha.yandexcloud.net`, then
`new URL(src).searchParams.get('sitekey')`. `widgetId` is the sitekey itself and
the input id becomes `yandex-input-<sitekey>`. `yandex/interceptor.js` also
registers from `window.smartCaptcha.render(...)` by wrapping it in a `Proxy`
after a `setTimeout(..., 200)`, using the same `input[name='smart-token']`.

**Parameters read.** `sitekey`; `url` is `location.href`. Button placement also
reads `settings.buttonPosition` (`'fixed'` → the button is docked to
`document.body`, otherwise to the parent of `#<inputId>`).

**API method string.** v1: `method: 'yandex'` with `url`, `sitekey`.
v2: `type: 'YandexSmartCaptchaTaskProxyless'` with `websiteKey`, `websiteURL`.

**Where the token goes.** `onSolved` → `helper.find('input[name=smart-token]')`
and `.val(solution)` on **every** match (`each`), in the helper chosen by
`getHelper`. No callback (`getCallback` returns `null`).

### 2.6 `friendly_captcha` — FriendlyCaptcha (detection only)

**How the widget is found.** `friendly_captcha/hunter.js`, every **300 ms**:
`document.querySelector('[data-sitekey]') || document.querySelector('[data-apikey]')`.
The element's id is synthesised as `friendly_captcha-<Date.now()>` when missing.

**Parameters read.** `element.getAttribute('data-sitekey')` — unconditionally,
even when the element was matched through `data-apikey`.

**API method string.** None. This directory ships **no processor** for the type:
the widget is registered as `{captchaType:'friendly_captcha', widgetId:0,
containerId, sitekey}` and nothing consumes it in 3.7.2.

**Where the token goes.** Nowhere — no `onSolved`, no selector, no write.

## 3. Paths that end in the button state "error"

**None of the seven files contains a button state, an `error` constant, or a
callback to the UI.** Decoding the whole `the-rest` set, the string `error`
appears exactly once — as the no-op stub `showError: function () { return this; }`
in `yandex/interceptor.js`. The button/error state is therefore decided by the
framework core (`content/script.js`, not part of this subsystem and still
obfuscated). What these files *do* contribute is a set of paths that throw or
stall after the button was clicked — each of them leaves the widget unsolved,
which is what the UI surfaces as an error. Enumerated:

| # | File / function | Trigger | Effect |
| --- | --- | --- | --- |
| 1 | `normal/hunter.js` — `Config.getAll()` `.catch` | settings read fails (or any exception anywhere in the `.then` handler, see below) | `clearInterval(normalHunterInterval)` — the hunter is dead for the rest of the page's life, silently, with no retry |
| 2 | `normal/hunter.js` — `getNormalCaptchaWidgetInfo` | element disappears between the `&&` pre-check and the lookup, so `imageElement.getAttribute(...)` / `inputElement.closest('form')` run on `null` → `TypeError` | propagates into the `.then` chain → caught by the same `.catch` → path 1 (SPA re-render permanently disables image CAPTCHA) |
| 3 | `normal/hunter.js` — `getElementByXpath` | `document.evaluate` throws `XPathException` for a malformed stored XPath | same as 2 → path 1 |
| 4 | `normal/hunter.js` — `getBase64FromTaintedImage` | background never stores `taintedImageBase64` (the normal case on MV3, §4.1) | 200 ms `setInterval` runs **forever**, `onWidgetInfo` is never called, a 1×1 iframe is appended to the page; `image-reader="in-progress"` is never cleared so the image can never be retried without a reload |
| 5 | `normal/processor.js` — `onSolved` | `document.getElementById(inputId)` returns `null` (input removed while the solve was in flight) → `TypeError` on `.value` | answer lost |
| 6 | `amazon_waf/processor.js` — `onSolved` | `document.body.append(script)` with a null `body` (rare) | script never injected, voucher stays in dead inputs |
| 7 | `amazon_waf/validate.js` (page world) | `document.querySelector("input[name=amazon_waf_captcha_voucher]").value` — the helper block is gone or was never appended because `$helper` was empty | `TypeError` in the page after the task was already billed; `getToken`/`hasToken` are left half-patched |
| 8 | `yandex/processor.js` — `getForm` | always: it calls `this.getHelper(captchaInfo)` **without `settings`**, and `getHelper` reads `settings.buttonPosition` | `TypeError: Cannot read properties of undefined (reading 'buttonPosition')` on every `getForm()` call — the submit-after-solve path for Yandex cannot work |
| 9 | `arkoselabs/processor.js` — `getParams`/`getParamsV2` | `captchaInfo.data` is not valid URI-encoded JSON | `JSON.parse(decodeURIComponent(...))` throws while building the task → no request is sent |
| 10 | `capy` / `yandex` / `amazon_waf` — `attachButton`/`onSolved` | `getHelper` returns an empty jQuery set (id missing or widget removed) | silent no-op: `.append()` on an empty set does nothing, so no button appears and no token is written — no exception, no error state, just a widget that never reacts |
| 11 | `friendly_captcha/hunter.js` | matched `[data-apikey]` | registers `sitekey: null` → any future processor would see an unusable widget |

Two timing-based stalls that do not throw but behave like errors: the Amazon
interceptor waits a fixed **100 ms** (`setTimeout`) after `renderCaptcha` before
reading `window.gokuProps`, and the Yandex interceptor waits **200 ms** after
`smartCaptcha` is assigned; if the site sets those objects later, the widget is
registered with `undefined` key fields and `canBeProcessed` returns false
forever (the widget is never re-registered because of the
`isCaptchaWidgetRegistered` gate).

## 4. What looks broken against today's web (2026)

### 4.1 The tainted-image channel is dead under MV3

`manifest.json` is `manifest_version: 3` with
`background.service_worker`. `normal/background.js` guards its handler with
`if (typeof document !== 'undefined')` — false in a service worker — so it
replies `undefined`, and the content script's fallback runs: it appends
`<iframe src="<image src>" width="1px" height="1px" name="<image src>">` to the
**page** and waits for someone to write `taintedImageBase64` into
`chrome.storage.local`. In MV3 nobody does: the privileged extension frame that
the `$(document).ready` block at the bottom of `normal/hunter.js` was written for
no longer exists. Consequences: cross-origin images can never be read (the
fallback also needs the image host to allow framing and the page's `frame-src`
CSP to permit it), the 200 ms poll leaks one interval per attempt, and the
`image-reader="in-progress"` attribute is never removed. Only `data:` URIs and
CORS-permissive images still work, via the canvas path.

### 4.2 The answer is typed, but not the way modern frameworks listen

`normal/processor.js` sets `input.value` directly and dispatches
`new Event('input', {bubbles:true, data:answer})`. `data` is not a member of
`EventInit` and is silently dropped (an `InputEvent` would carry it), no
`change` event is dispatched, and React/Vue controlled inputs need the native
value setter to register the change. On a 2026 form this frequently types the
answer into the DOM without the site's state noticing.

### 4.3 Amazon WAF: 2021-era voucher shape

`validate.js` replaces `AwsWafIntegration.getToken` with a **synchronous**
function returning a plain `{captcha_voucher, existing_token}` object, and
`hasToken` with a check on the hidden voucher input. That is the shape AWS used
when the extension was written; if the deployed integration expects a token
string or a promise (the current `AwsWafIntegration` contract) the page will
never accept it. Additional stale points:

- `challenge.input` is a *type* selector — it matches `<challenge class="input">`,
  which no Amazon page contains. The `.length` guard means it silently does
  nothing. Almost certainly a mangled `challenge-input`/`.challenge-input`.
- script discovery is `src.indexOf('/challenge.js') > 0` /
  `indexOf('/captcha.js')`, which fails on hashed or CDN-rewritten URLs.
- `window.ChallengeScript.submitCaptcha(...)` is only reached when
  `ChallengeScript` is already defined **at script-parse time**; a deferred AWS
  script means the voucher is stored but never submitted.
- the interceptor's `Object.defineProperty(window, 'CaptchaScript', {get, set})`
  has no `configurable: true` and assumes the property does not exist yet; if
  another extension or the page defined it first, this throws.
- `document.body.append(script)` injects a `chrome-extension://` script into the
  page, which page `script-src` CSP can block on strict sites in MV3.

### 4.4 ArkoseLabs: key material parsed from a legacy token format

The hunter only recognises `input[name='fc-token']` and parses `pk=` / `surl=`
out of its `|`-delimited value. Current Arkose deployments usually expose the
public key as an attribute/constructor option and leave `fc-token` empty until
submission; the result is `pkey: undefined` → `canBeProcessed` false → the
captcha is never detected. Also `getOriginUrl()` returns `document.referrer`
inside the widget iframe, which under the now-default `strict-origin-when-cross-origin`
referrer policy is an origin only (no path) — tasks submitted with that
`pageurl` can be rejected. The `enforcement-frame` height patching writes to the
site's DOM (`data-height`, inline `height`) purely cosmetically.

### 4.5 Yandex: `getForm` always throws; the fake API lies

`getHelper` is called without `settings` from `getForm` (path 8 above), so
submit-after-solve is broken outright. The faked `window.smartCaptcha` exposes
`destroy/execute/getResponse/render/reset/showError/subscribe` as stubs that
`return this`, so a site calling `execute()` or `getResponse()` gets a truthy
object instead of a token — this can suppress the site's own captcha flow rather
than help it. The host list is fine (`smartcaptcha.yandexcloud.net` is included
alongside the legacy `captcha-api.yandex.ru`).

### 4.6 FriendlyCaptcha: false positives and no solver

`document.querySelector('[data-sitekey]')` matches **Turnstile, hCaptcha and
reCAPTCHA** widgets too (they all use `data-sitekey`), so this hunter registers a
bogus `friendly_captcha` widget on those pages; because the type has no
processor, that registration produces no working button and can shadow the
correct handler depending on evaluation order. Matching via `[data-apikey]` then
reading `data-sitekey` yields `sitekey: null`.

### 4.7 Cross-cutting

- Every hunter polls forever (2000/1000/300 ms), never clears its interval after
  a successful registration, and never re-checks after SPA navigation; stale
  elements are re-scanned for the lifetime of the tab.
- `chrome.storage.local.taintedImageBase64` is a global single slot: two tabs
  reading two different CAPTCHA images race, and whichever polls first removes
  the value — the loser waits forever, or worse, picks up the other image.
- `image-reader`, `twcpt-amazon_waf-helper`, `data-disposable` and the injected
  `data-height` all mutate the host page's DOM with extension-private markers.
- `normal` requires user-configured XPaths, so shadow DOM and in-page iframe
  widgets are unreachable by design.

## 5. Opaque / unresolved

- **Button state machine — not in this subsystem.** `content/script.js` (18 KB,
  still obfuscated) owns `registerCaptchaWidget`, the solve queue, the button and
  its `error` state. The report can only state which paths fail, not which one
  the UI paints red.
- **Arkose `data`/`callback` plumbing.** The processor reads
  `captchaInfo.data`/`captchaInfo.callback`, but no assigned file sets them; the
  interceptor only writes `window.arkoselabs_data_dse7f73ek` /
  `window.arkoselabs_callback_dse7f73ek`. The hand-off lives in the core script.
- **Amazon `gokuProps`.** Used as the sitekey fallback
  (`window.gokuProps || renderArgs[2]`) but its shape is not validated anywhere in
  the read files; marked as observed, not understood.
- **Obfuscator artifacts removed, not reconstructed:** the rotation IIFE with its
  `parseInt('12345abc')` checksum and the array/decoder functions. They only
  reorder the string table before first use and have no other side effects; the
  decoded literals were taken from a run in which the rotation had already been
  applied, so no string depends on removing them.
- **Not reconstructed (read only for evidence):** `normal/background.js`,
  `amazon_waf/interceptor.js`, `amazon_waf/validate.js`,
  `arkoselabs/hunter.js`, `arkoselabs/interceptor.js`, `capy/hunter.js`,
  `yandex/hunter.js`, `yandex/interceptor.js`. Facts attributed to them above
  come from decoding them with the same harness; they remain listed as other
  subsystems' outputs.
