# background/ — service worker, message bus and 2captcha API client (v3.7.2)

Scope: `service_worker.js`, `background/background.js`, `common/api.js` of the obfuscated
`upstream-3.7.2` build. All three files were single-line javascript-obfuscator output
(string array + rotating index + hex-indexed decode calls). Every string literal below was
recovered by running the file's own decoder, so the literals are exact.

Reconstructions:

| original | reconstruction |
| --- | --- |
| `service_worker.js` | [`service_worker.js`](service_worker.js) |
| `background/background.js` | [`background/background.js`](background/background.js) |
| `common/api.js` | [`common/api.js`](common/api.js) |

Cross-references used for the report only (not reconstructed here): `manifest.json`,
`common/config.js` (plain text in this build), `content/script.js` (decoded strings),
`content/captcha/*/processor.js` (decoded `method` literals),
`content/captcha/normal/background.js` (imported by the worker).

---

## 1. Load order and globals

`service_worker.js` is the MV3 `background.service_worker`. Everything else is pulled in with
`importScripts()` in this order:

1. `/common/config.js` → global `Config` (storage wrapper + `mapParams`)
2. `/common/api.js` → class `TwoCaptcha`
3. `/background/background.js` → global `API`, `devtoolsConnections`, the port hub, the
   `popup_*` / `content_solve` handlers
4. `/content/captcha/normal/background.js` → context menus, `saveElementPath()`, and a
   **second** `chrome.runtime.onMessage` listener

There is no module system, no `export`, and every handler is reached through
`self["<port name>_<action>"]`.

`manifest.json` declares `"manifest_version": 3`, permissions `storage` + `contextMenus`,
host permissions `<all_urls>`, and no `tabs`/`activeTab`.

---

## 2. Message protocol

### 2.1 Long-lived ports (`chrome.runtime.connect`)

The worker multiplexes on `port.name` and dispatches the **default** switch branch to
`self[port.name + "_" + msg.action]`.

**Port `"content"`** — opened once per frame by `content/script.js`
(`chrome.runtime.connect({name: "content"})`, decoded string `content`).

Request fields:

| field | meaning |
| --- | --- |
| `action` | `"solve"` |
| `captchaType` | processor key: `normal`, `recaptcha`, `recaptcha_audio`, `geetest`, `geetest_v4`, `keycaptcha`, `arkoselabs`, `lemin`, `yandex`, `capy`, `amazon_waf`, `turnstile`, `mt_captcha` |
| `widgetId` | the widget index/handle the content script assigned |
| `params` | the processor's `getParams()` object; **already contains `method`** plus `pageurl`/`url`, `sitekey`, etc. |
| `request.messageId` | present only when the call originated from the page itself (see 2.4) |

Response (success):

```js
{action: "solve", request: <the original message>, response: {captchaId: <id>, code: <token>}}
```

Response (failure):

```js
{action: "solve", request: <the original message>, error: "<error.message string>"}
```

**Port `"popup"`** — opened by `popup/popup.js` and `options/options.js`.

| request | handler | success response |
| --- | --- | --- |
| `{action:"login", apiKey:"<key>"}` | `popup_login` | `{action:"login", request, response:<userinfo>}` with `response.valute` upper-cased and `email`/`valute`/`apiKey` persisted |
| `{action:"logout"}` | `popup_logout` | `{action:"logout", request, response:{}}` |
| `{action:"getAccountInfo"}` | `popup_getAccountInfo` | `{action:"getAccountInfo", request, response:<userinfo>}` |

Failures use the same `{action, request, error}` envelope. Note `request` echoes the *mutated*
`msg` — by then `msg.params` has been enriched with `key`, `header_acao`, `json` and the
renamed wire parameters by `request()`/`Config.mapParams()`.

**DevTools panel port** — opened by `app/index.html` (registered by
`devtools/devtools.js` as `chrome.devtools.panels.create("2Captcha Detector", "assets/images/logo.svg", "app/index.html")`).
The panel's `port.name` is not recoverable: `app/app-Ch1SZUVB.js` is a 1.3 MB separately
obfuscated bundle and I did not decode it. **Opaque — the default branch of the switch is
therefore unreachable for this port in practice, but I cannot prove what name it uses.**

Commands on that port (`msg.command`):

| command | payload | response |
| --- | --- | --- |
| `"init"` | `{tabId}` | none; registers `devtoolsConnections[tabId] = port`, prunes on `port.onDisconnect` |
| `"2captcha-devtools"` | full message, relayed verbatim | none; broadcast to **every** connected panel |
| `"recaptcha"` | `{params}` | `{command:"recaptcha", request, response}` or `{…, error}`; solved through `API.grid(params)` (1 s polling) |
| `"solved"` | — | none; only `console.warn("Captcha already solved")` |

### 2.2 Content → worker one-shot messages

`chrome.runtime.onMessage` in `background/background.js` receives `chrome.runtime.sendMessage`
traffic from content scripts and relays it to the panel registered for `sender.tab.id`:

```js
if (sender && sender.tab) {
    tabId in devtoolsConnections ? devtoolsConnections[tabId].postMessage(message)
                                 : console.log("Tab not found in connection list.");
} else console.log("sender.tab not defined.");
return true;   // channel kept open, sendResponse never called
```

Decoded in `content/script.js`, the payload this exists for is:

```js
{name: "update", command: "2captcha-devtools", data: {
    captchaType, captchaName,
    params:    {key: <apiKey>, method: <captchaType>, ...getParams(), json: 1},
    params_v2: {clientKey: <apiKey>, task: <v2-style task object>}
}}
```

### 2.3 Worker → panel broadcasts

`chrome.tabs.onUpdated` sends `{name:"reloaded"}` to the panel attached to that tab when
`changeInfo.status === "complete"`.

### 2.4 Page → content script channel

When `msg.request.messageId` is set, the content script does **not** touch the solver button;
it answers the originating page frame (`respondToWebPageMessage`). Same error strings, but
delivered as `{error: "..."}` to the page instead of into the button's `data-state`.

---

## 3. How the API key and the `valute` choose the endpoint

The endpoint host is a single mutable property, `API.service`, initialised to `"2captcha.com"`:

* `"https://" + this.service + "/in.php"` — task submission
* `"https://" + this.service + "/res.php"` — polling, balance, user info, reports

Three places set it:

1. **Worker start-up.** `Config.getAll().then(...)`: if `config.apiKey` is set →
   `initApiClient(key)` (hard-codes `service:"2captcha.com"`, `defaultTimeout:300`,
   `pollingInterval:5`, `softId:2834`); then if `config.valute === "RUB"` →
   `API.service = "rucaptcha.com"`.
2. **`popup_login`.** `initApiClient(msg.apiKey)` first (so the check always runs against
   `2captcha.com`), then `API.userInfo()`; `info.key_type` must be `"customer"`; `info.valute`
   is upper-cased; `"RUB"` → `API.service = "rucaptcha.com"`; then `apiKey`, `email`,
   `valute` are written to `chrome.storage.local` via `Config.set` (**not awaited**).
3. **`popup_getAccountInfo`** only upper-cases the returned `valute`; it never touches
   `API.service`.

Consequences worth knowing: the currency test is an exact `===` against the upper-cased
string, so a stored lowercase `"rub"` (the default is `"USD"`) would silently keep
`2captcha.com`; and `popup_logout` clears `apiKey` in storage but leaves the live `API`
instance — with the old key and old host — in memory.

---

## 4. `in.php` / `res.php` calls

`request(method, path, data, files)` always injects `key = this.apiKey`, `header_acao = 1`,
`json = 1` and then:

* **GET** (`/res.php`, used by `getResult`, `balance`, `userInfo`, `report`) — the parameters
  become a query string, `url += "?" + kv.join("&")`, encoding values only
  (`encodeURIComponent(data[key])`), never the names. The API key therefore travels in the URL.
* **POST** (`/in.php`) — `FormData`; a nested object is flattened to `key[subkey]`, everything
  else is `append(key, value)`. The `files` argument extracted by `extractFiles()` is passed
  to `in()` and then **ignored**: `file`, `hintImg`, `file_1`…`file_9` are appended to the
  same `FormData` as plain fields, not uploaded as blobs.

Response handling, in order, each producing a literal error message:

| condition | thrown |
| --- | --- |
| `fetch` rejects (offline, DNS, TLS, CORS, blocked) | `"API_CONNECTION_ERROR"` |
| `!response.ok` | `"API_HTTP_CODE_" + response.status` (e.g. `API_HTTP_CODE_502`) |
| body is not JSON | `"API_INCORRECT_RESPONSE"` |
| `json.status === 0` | `new Error(json.request)` — the server's own text, e.g. `ERROR_WRONG_USER_KEY`, `ERROR_KEY_DOES_NOT_EXIST`, `ERROR_ZERO_BALANCE`, `ERROR_NO_SLOT_AVAILABLE`, `ERROR_CAPTCHA_UNSOLVABLE`, `ERROR_IP_NOT_ALLOWED` |
| otherwise | returns `json.request \|\| json` |

Polling (`waitForResult`): `pollingInterval` is 5 s (background.js), `defaultTimeout` 300 s,
`recaptchaTimeout` 600 s. `getResult` polls `{action:"get", id}` and maps the server's
`"CAPCHA_NOT_READY"` to `null` (keep waiting); **any other** error aborts the wait and is
rethrown. When the deadline passes: `"Timeout " + timeout + " seconds reached"`.

`Config.mapParams(params, method)` (in `common/config.js`, not in this file) does the
friendly-name → wire-name rewriting before submission, e.g. `url→pageurl`,
`hintText→textinstructions`, `hintImg→imginstructions`, `score→min_score`, `rows/cols`,
`previousId→previousID`, `softId→soft_id`, `callback→pingback`, plus the per-method
`sitekey→googlekey` (userrecaptcha), `sitekey→publickey` (funcaptcha),
`sitekey→captchakey` (capy), and `proxy:{type,uri}` → `proxytype`/`proxy`.

---

## 5. Per captcha type: method string, parameters, timeouts

**This subsystem never touches the DOM.** There is no selector, no attribute read and no token
write in `service_worker.js`, `background/background.js` or `common/api.js` — widget discovery,
parameter collection and token injection all live in the content-script processors, which are
outside this report's file set. What the background contributes is: the `captchaType` →
`TwoCaptcha` method dispatch, the `method` string that the processor already put in `params`,
the timeout/polling choice, and the `Config.mapParams` renaming.

`content_solve(msg)` is literally `return await API[msg.captchaType](msg.params)`, so the table
below is the complete dispatch surface. `method` values were read out of each
`content/captcha/<type>/processor.js` `getParams()` object (decoded where the literal was
array-indexed); `captchaType` values are the processor keys used by `content/script.js`.

| `captchaType` | wrapper called | `method` sent to 2captcha | timeout / poll | notes |
| --- | --- | --- | --- | --- |
| `normal` | `normal()` | `base64` (set by the processor) | 300 s / 5 s | image body in `base64`→`body` |
| `recaptcha` | `recaptcha()` | `userrecaptcha` | 600 s / 5 s | v2 / invisible / v3 share this; `score`→`min_score` for v3 |
| `recaptcha_audio` | `recaptcha_audio()` | `audio` — the wrapper **overwrites** the processor's `AudioTask` | 600 s / 5 s | audio challenge body + `lang` |
| `geetest` | `geetest()` | `geetest` | 300 s / 5 s | `gt`, `challenge` |
| `geetest_v4` | `geetest_v4()` | `geetest_v4` | 300 s / 5 s | `captchaId` |
| `keycaptcha` | `keycaptcha()` | `keycaptcha` | 300 s / 5 s | `s_s_c_user_id` family of params |
| `arkoselabs` | `arkoselabs()` | `funcaptcha` | 300 s / 5 s | `publickey` |
| `lemin` | `lemin()` | `lemin` | 300 s / 5 s | `captchaId` |
| `yandex` | `yandex()` | `yandex` | 300 s / 5 s | `sitekey` |
| `capy` | `capy()` | `capy` | 300 s / 5 s | `captchakey` |
| `amazon_waf` | `amazon_waf()` | `amazon_waf` | 300 s / 5 s | `sitekey`, `pageurl` |
| `turnstile` | `turnstile()` | `turnstile` | 300 s / 5 s | `sitekey`, `pageurl`, `data`, `pagedata`, `action`, `userAgent` |
| `mt_captcha` | `mt_captcha()` | `mt_captcha` | 300 s / 5 s | `sitekey`, `pageurl` |
| `coordinates` | `coordinates()` | — | 300 s / 5 s | **no processor and no caller anywhere in the bundle**: dead wrapper |
| — (DevTools) | `grid()` via `command:"recaptcha"` | whatever the panel puts in `params` | 300 s / **1 s** | `solve(captcha, {pollingInterval:1})` |

The token never reaches this subsystem: `solve()` returns `{captchaId, code}` and the worker
posts it back as `response` on the port; writing `code` into `g-recaptcha-response`,
`cf-turnstile-response`, the hidden input, or calling the widget callback is done by the
processors / `content/script.js` (`doActionsOnSuccess`).

Ownership of the DOM half of each row (not reconstructed here):
`content/captcha/<type>/processor.js`, `…/hunter.js`, `…/interceptor.js`, plus
`content/script.js` for the button. `content/captcha/friendly_captcha/` exists on disk but is
not listed in `manifest.json` and never reaches `content_solve`.

---

## 6. Every code path that ends in the button state `"error"`

The chain is always the same: a background handler rejects → the port hub posts
`{action, request, error: error.message}` → `content/script.js` does
`changeSolverButtonState(button, "error", msg.error)` and then `tryAgain(button)`
(`repeatOnErrorTimes` / `repeatOnErrorDelay`). Paths that produce it:

1. **`API` is still `undefined`.** No `apiKey` in storage at worker start, so `initApiClient()`
   never ran and `content_solve` throws `TypeError: Cannot read properties of undefined
   (reading 'normal')`. Every solve attempt on every captcha type.
2. **`captchaType` has no wrapper.** `API[msg.captchaType] is not a function` — reachable in
   this build for `hcaptcha` (the method was removed from `api.js` in 3.7.2) and for any
   processor key that drifts out of sync with the class.
3. **`API_CONNECTION_ERROR`** — `fetch` rejected: offline, DNS/TLS failure, CSP or extension
   firewall blocking `https://2captcha.com`, or a corporate proxy.
4. **`API_HTTP_CODE_<status>`** — any non-2xx: Cloudflare 403/429/502/503 in front of
   `in.php`, or 5xx during an outage.
5. **`API_INCORRECT_RESPONSE`** — the body did not parse as JSON (HTML error/maintenance page,
   captive-portal redirect).
6. **Server-side rejection** — `json.status === 0`, so the thrown message is the server's own
   string, surfaced verbatim in the button: `ERROR_WRONG_USER_KEY`, `ERROR_KEY_DOES_NOT_EXIST`,
   `ERROR_ZERO_BALANCE`, `ERROR_NO_SLOT_AVAILABLE`, `ERROR_CAPTCHA_UNSOLVABLE`,
   `ERROR_BAD_DUPLICATES`, `ERROR_IP_NOT_ALLOWED`, …
7. **`Timeout 300 seconds reached` / `Timeout 600 seconds reached`** — `waitForResult` deadline
   (`defaultTimeout` 300 s for everything except `recaptcha`/`recaptcha_audio`, which use
   `recaptchaTimeout` 600 s).
8. **Any other rejection inside `waitForResult`.** `getResult` only swallows
   `CAPCHA_NOT_READY`; a single transient failure of `res.php` (one `API_CONNECTION_ERROR`, one
   502) aborts the whole solve immediately — there is no retry and no back-off.
9. **`{command:"recaptcha"}` on the DevTools port** with `API` undefined throws synchronously
   inside the port listener, so the panel gets no response at all (no `error` message either).

Paths that end in a *hang* rather than `"error"` (worth knowing when triaging bug reports):

* an unknown `port.name + "_" + msg.action` → the handler `return`s without posting anything,
  so the caller's promise never settles and the button stays `"solving"`;
* `popup_login` with a worker key throws
  `You entered worker key! Switch your account into "customer" mode to get right API-KEY`;
* `popup_getAccountInfo` with no stored key throws `No apiKey` — these two only reach the
  popup/options UI, never the button;
* page-originated calls (`msg.request.messageId`) go back to the page as `{error}` via
  `respondToWebPageMessage` instead of into the button;
* the content script itself sets `"error"` with the text `EXPIRED` for a stale widget, which
  never involves the background.

---

## 7. What looks broken against today's web (2026)

**The keepalive cannot work.** `service_worker.js` ends with
`setInterval(() => self.serviceWorker.postMessage("ping"), 20000)`. A `ServiceWorkerGlobalScope`
has no `serviceWorker` property (`navigator.serviceWorker` is a window/document thing), so every
tick throws `TypeError: Cannot read properties of undefined (reading 'postMessage')` and nothing
is ever posted; nothing listens for `"ping"` either. MV3 still idles the worker out after ~30 s,
and a `setInterval` is not a documented keepalive anyway (Chrome's 5-minute hard cap on event
storms applies). Net effect: 3 uncaught exceptions per minute in the worker console and no
keepalive. Anything that relied on the worker staying warm (the `API` instance, the
`devtoolsConnections` map) is re-created on demand instead.

**MV2 leftovers in the imported `content/captcha/normal/background.js`.** It tests
`typeof document !== "undefined"` before creating a hidden `<iframe>` to re-fetch a tainted
image in the "background page". In an MV3 worker `document` is always `undefined`, so
`loadTaintedImageInBackgroundFrame` silently does nothing **and never calls `sendResponse`**,
leaving the content script's callback pending forever. `self.open(...)` in the `onInstalled`
fallback is a window API too (unreachable in practice because `chrome.runtime.openOptionsPage`
exists, but it is dead code).

**Two competing `onMessage` listeners.** `background.js` returns `true` for every message while
`normal/background.js` (imported afterwards) calls `sendResponse(undefined)` synchronously for
any message that is not `loadTaintedImageInBackgroundFrame`. Senders therefore resolve with
`undefined` immediately, and nothing the first listener might later have answered can be
delivered.

**DevTools state does not survive a worker restart.** `devtoolsConnections` is a plain in-memory
object; after Chrome recycles the worker the panel is no longer registered, and it only sends
`{command:"init"}` when the panel is opened. Until the user reopens DevTools, `"reloaded"`
broadcasts, content relays ("Tab not found in connection list.") and `command:"recaptcha"` all
go nowhere. `"2captcha-devtools"` also broadcasts to *all* panels rather than the sender's tab.

**`popup_logout` does not actually log out.** It writes `apiKey: null` to storage and returns;
the module-level `API` keeps the previous key and host, so open tabs keep solving on the old
account until the worker is recycled.

**Config writes are fire-and-forget.** `popup_login`/`popup_logout` call `Config.set(...)`
without awaiting it before responding, so a popup that immediately re-reads the config can see
the pre-login state.

**API key handling.** The key is sent in the `/res.php` query string (mandated by the API, but
it lands in network logs and in the `request` echo posted back over the port), and it is stored
in `chrome.storage.local` in clear text. `request()` also mutates the caller's `params` object,
so the echoed `request` in the port response contains `key`, `header_acao`, `json`.

**Polling shape.** `waitForResult` sleeps *before* the first poll, so the fastest possible
answer is one full interval (5 s, or 1 s in the DevTools grid path); the deadline is checked
before sleeping, so a solve can overshoot `timeout` by up to one interval; and, as noted, any
single `res.php` error aborts instead of retrying. With 300 s / 5 s a reCAPTCHA that needs more
than 5 minutes is reported as an error even though 2captcha keeps working on it (`ERROR_CAPTCHA_UNSOLVABLE`
will then be returned for a later duplicate submission).

**`for (tabId in devtoolsConnections)`** writes an implicit global (`tabId`) — harmless here but
it is a strict-mode error waiting to happen.

**Missing captcha types in 3.7.2.** `hcaptcha` is gone: no `hcaptcha()` method in `api.js`, no
hcaptcha content script in `manifest.json`, no `enabledForHCaptcha` in `Config.default` (it was
replaced by `enabledForRecaptchaAudio`). Pages that still use hCaptcha get no button at all.
`coordinates` is a wrapper without a caller.

**Cross-file oddity (not in these three files, unverified against the live API).** The Turnstile
processor sends `userAgent`, while `Config.getParamsMap()` has no mapping for it and 2captcha's
wire parameter is lower-case `useragent`, so the value is likely ignored server-side. Same class
of risk for any future param that is not in that fixed `commonMap`.

**Things that are still fine.** `chrome.runtime.openOptionsPage`, `chrome.contextMenus`,
`chrome.tabs.onUpdated` (only `changeInfo.status` is read, so the missing `tabs` permission does
not matter), `chrome.devtools.panels.create`, `fetch` + `FormData` against
`https://2captcha.com` under `<all_urls>` host permissions, and the `json=1`/`header_acao=1`
API contract.

---

## 8. Opaque or unverified

* **DevTools panel port name** — the panel bundle `app/app-Ch1SZUVB.js` (1.3 MB, separately
  obfuscated) was not decoded, so I cannot say what `port.name` it uses, nor whether it ever
  hits the generic `self[port.name + "_" + action]` branch. Everything the panel *sends* is
  covered by the explicit `command` cases.
* **`app/index.html` / the `data` and `params_v2` payloads** — their semantics are on the
  DevTools side; the worker treats them as opaque blobs (relay / `API.grid`).
* **`grid` semantics** — `api.grid(captcha)` is just `solve(captcha, {pollingInterval:1})`; the
  wire `method` for grid tasks comes from the panel's `params`, which I did not read.
* **The `solved` command** — no state, no dedupe: it only prints `"Captcha already solved"`.
  Any dedupe happens in the content script, not here.
* **`Config.getParamsMap` completeness** was taken from the readable `common/config.js` of the
  same build; it is not part of the obfuscated trio.

