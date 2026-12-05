# 2Captcha API Contract (verified 2026-12)

Scope: the captcha types this extension (`2captcha-solver` v3.3.3) integrates with, plus the two the
brief additionally asks about (MTCaptcha, FriendlyCaptcha). For each type: the exact `in.php` `method`
value, required request parameter names **as the API spells them**, the response form, and how a site
expects the solved token to be applied to the page.

Research date: **2026-12-04**. Sources: `2captcha.com/2captcha-api` (API v1, single page, "Recent
Changes" shows entries through 2026-07-23), the `2captcha.com/api-docs/*` pages (API v2, JSON), the
`2captcha.com/demo/*` pages, and the official `2captcha-python` / `2captcha-php` READMEs. See
[Sources](#5-sources).

---

## 1. How to read this

2Captcha currently runs **two APIs in parallel**:

| | API v1 (this extension uses it) | API v2 (what the site now foregrounds) |
|---|---|---|
| Submit | `POST/GET https://2captcha.com/in.php` | `POST https://api.2captcha.com/createTask` |
| Poll | `GET https://2captcha.com/res.php?action=get&id=…` | `POST https://api.2captcha.com/getTaskResult` |
| Request shape | flat form/query params, `method=<type>` | `{"clientKey":…, "task":{"type":"<TaskType>", …}}` |
| Success | `OK\|<id>` / `{"status":1,"request":"<id>"}` | `{"errorId":0,"taskId":123}` |
| Result | `OK\|<token>` / `{"status":1,"request":"<token>"}` | `{"status":"ready","solution":{…}}` |
| Not ready | `CAPCHA_NOT_READY` | `{"status":"processing"}` |
| Error | `ERROR_*` string | `{"errorId":>0,"errorCode":…}` |

The `in.php` / `res.php` endpoints are **still live and documented** for 2026 (the v1 page is
maintained — 2026 changelog entries include Yandex SmartCaptcha, Binance, TSPD, Basilisk, Alibaba,
Drag & Drop), so the extension is not dead. But every *new* captcha type is documented only in v2
(Task types), and some v1 sections have been **removed from the site entirely** (see §3.5, §3.9, §4.4).

Common v1 envelope parameters, valid on every `method`: `key`, `method`, `pageurl`, `header_acao`,
`pingback`, `json`, `soft_id`, `proxy`, `proxytype` (`HTTP`/`HTTPS`/`SOCKS4`/`SOCKS5`).
Polling: wait 1–2 s after submit, then poll `res.php` every ~5 s; give up per type (reCAPTCHA allows
much longer than image captchas).

---

## 2. Summary table

`method` = the exact string for the `method` parameter of `in.php`. "Extra" = optional but
commonly-required-in-practice parameters.

| # | Captcha | `method` | Required params | Extra params | `res.php` answer form | Token applied to page as |
|---|---------|----------|-----------------|--------------|----------------------|--------------------------|
| 1 | reCAPTCHA v2 | `userrecaptcha` | `googlekey`, `pageurl` | `domain` (`google.com`/`recaptcha.net`), `data-s`, `cookies`, `userAgent`, `invisible=0`, `soft_id` | plain token `03AHJ_Vuve…` (or `{"status":1,"request":"…"}`) | `<textarea id="g-recaptcha-response" name="g-recaptcha-response">` value/`innerHTML`, then submit form — **or** call the `data-callback` / `grecaptcha.render({callback})` function with the token |
| 2 | reCAPTCHA v2 invisible | `userrecaptcha` + `invisible=1` | `googlekey`, `pageurl`, `invisible=1` | `data-s`, `cookies`, `userAgent`, `domain` | same as v2 | same field, but you must **trigger the action** (form submit / `data-callback`) yourself — there is no checkbox to click |
| 3 | reCAPTCHA v3 | `userrecaptcha` + `version=v3` | `googlekey`, `pageurl`, `version=v3` | `action` (default `verify`), `min_score` (default `0.4`; documented values `0.3`/`0.7`/`0.9`), `domain` | plain token | same `g-recaptcha-response` field, **or** the token consumer of `grecaptcha.execute().then(t => …)` — usually POSTed to the backend; site never renders a widget |
| 4 | reCAPTCHA Enterprise | `userrecaptcha` + `enterprise=1` | `googlekey`, `pageurl`, `enterprise=1` (+`version=v3` for v3 flavour) | `data-s` (v2 flavour), `action` (v3 flavour), `min_score`, `domain` | plain token | identical to the matching v2/v3 flow (same field / same callback) |
| 5 | hCaptcha | `hcaptcha` | `sitekey`, `pageurl` | `invisible=1`, `domain` (`hcaptcha.com`/`js.hcaptcha.com`), `data` (= `rqdata`) | `{"status":1,"request":"<token>","useragent":"…"}` — token **plus `useragent`** | `<textarea name="h-captcha-response">` **and** `g-recaptcha-response`, set the browser UA to the returned `useragent`, then submit — or call the hCaptcha callback. Docs page was **removed** in 2025 — see §3.5 and §4.4 |
| 6 | Cloudflare Turnstile | `turnstile` | `sitekey`, `pageurl` | `action`, `data` (=`cData`), `pagedata` (=`chlPageData`) — **required on Challenge pages** — `userAgent` | `{"status":1,"request":"<token>","useragent":"…"}` | `<input name="cf-turnstile-response">` (+ `g-recaptcha-response` in reCAPTCHA-compat mode) or the `turnstile.render` callback; on Challenge pages also use the returned `useragent` |
| 7 | GeeTest v3 | `geetest` | `gt`, `challenge`, `pageurl` | `api_server`, `offline`, `new_captcha`, `userAgent` | JSON object `{challenge, validate, seccode}` | hidden inputs `geetest_challenge`, `geetest_validate`, `geetest_seccode` (values verbatim, `seccode` keeps its `\|jordan` suffix) |
| 8 | GeeTest v4 | `geetest_v4` | `captcha_id`, `pageurl` | `risk_type` | JSON object `{captcha_id, lot_number, pass_token, gen_time, captcha_output}` | the 5-key validate object given to the site's `initGeetest4` validate/callback — usually hidden inputs or a JSON POST body; do **not** rename the keys |
| 9 | KeyCaptcha | `keycaptcha` | `s_s_c_user_id`, `s_s_c_session_id`, `s_s_c_web_server_sign`, `s_s_c_web_server_sign2`, `pageurl` | `soft_id` | one **pipe-delimited** string: `hash\|sign\|url\|session_id\|1` | put the **whole string** into the existing hidden input `name="capcode" id="capcode"`; the page's own JS splits it — do not split it yourself |
| 10 | Lemin | `lemin` | `captcha_id`, `pageurl` | `div_id`, `api_server` | JSON `{answer, challenge_id}` | hidden inputs `lemin_answer` and `lemin_challenge_id` |
| 11 | Capy | `capy` | `captchakey`, `pageurl` | `api_server`, `version` (`puzzle`\|`avatar`), `useragent` | JSON `{captchakey, challengekey, answer}` | hidden inputs `capy_captchakey`, `capy_challengekey`, `capy_answer` |
| 12 | Yandex SmartCaptcha | `yandex` | `sitekey`, `pageurl` | `userAgent`, `cookies` | JSON `{"status":1,"request":"<token>"}` | `<input name="smart-token">` (or POST the token to the site backend) |
| 13 | Amazon WAF | `amazon_waf` | `sitekey`, `iv`, `context`, `pageurl` | `challenge_script`, `captcha_script`, `jsapi_script`, `userAgent` | JSON `{captcha_voucher, existing_token}` | sent as the `captcha_voucher` / `existing_token` POST fields of the WAF challenge call; the resulting `aws-waf-token` cookie is what unlocks the site |
| 14 | MTCaptcha | `mt_captcha` | `sitekey`, `pageurl` | `proxy`, `proxytype` | JSON token string of the form `v1(00cc43a5,1adfe4b4,<sitekey>,<sig>**)` | `<input name="mtcaptcha-verifiedtoken">` |
| 15 | FriendlyCaptcha | `friendly_captcha` | `sitekey`, `pageurl` | `version` (`v1` default / `v2`), `module_script`, `nomodule_script` | JSON `{token}` (`f8b10f4a…​.AgAD`) | v2: `<input name="frc-captcha-solution">` (or `data-solution-field-name` override) — v1: `input#cap_token`; or the `data-callback` function. Widget must **not** be loaded |
| 16 | Image captcha | `post` (file) or `base64` (`body`) | `key` + `file` **or** `body` | `phrase`, `regsense`, `numeric`, `calc`, `min_len`, `max_len`, `language`, `lang`, `textinstructions`, `imginstructions`, `header_acao` | plain text answer | paste into whatever `<input>` the page's image captcha posts |
| — | Text captcha | *(no `method`)* — `textcaptcha` param | `textcaptcha` | `lang` | plain text answer | page-specific question field |

Not in this table but referenced by the extension: **Arkose Labs / FunCaptcha** (`method=funcaptcha`)
— out of scope for this brief, but it is the only other type the extension ships a handler for.

---

## 3. Per-type notes

### 3.1 reCAPTCHA v2 (`userrecaptcha`)

Detect: `data-sitekey` on a `.g-recaptcha` div, or `k=` in an `www.google.com/recaptcha/api2/anchor`
iframe URL. `googlekey` = that sitekey value.

Request (canonical example from the docs):

```
POST https://2captcha.com/in.php
key=YOUR_KEY&method=userrecaptcha&googlekey=6Le-wvkSVVABCPBMRTvw0Q4Muexq1bi0DJwx_mJ-&pageurl=https://mysite.com/page/with/recaptcha&json=1
```

Response: `{"status":1,"request":"2122988149"}`; result: `{"status":1,"request":"03AHJ_Vuve5Asa4ko…"}`.
Full request-parameter list (docs): `key`, `method=userrecaptcha`, `googlekey`, `pageurl`, `domain`,
`invisible`, `data-s`, `cookies`, `userAgent`, `header_acao`, `pingback`, `json`, `soft_id`, `proxy`,
`proxytype`.

Applying the token (verbatim from the docs):

> Locate the element with id `g-recaptcha-response` and make it visible deleting `display:none` …
> you can just use javascript to set the value of `g-recaptcha-response` field:
> `document.getElementById("g-recaptcha-response").innerHTML="TOKEN";`

Then submit the form. Where there is no submit button, a callback is used instead — found in
`data-callback="myCallbackFunction"`, in `grecaptcha.render('example', {callback: myCallbackFunction})`,
or by introspection:

```js
___grecaptcha_cfg.clients[0].aa.l.callback
```

> **Extension relevance:** the extension sets `textarea[name=g-recaptcha-response]` and can call the
> callback. That is still correct for v2.

### 3.2 reCAPTCHA v2 invisible

Same `method=userrecaptcha`, add `invisible=1`. Docs: *"invisible reCAPTCHA is located on a DIV layer
positioned -10 000 px from top"*, activated on page load / user action; on success **a callback
function is executed** in most cases. Detection: no "I'm not a robot" checkbox, iframe contains
`size=invisible`, or `___grecaptcha_cfg.clients[0].aa.l.size === 'invisible'`.

Applying (`Method 1: using javascript`, from the docs):
1. `document.getElementById("g-recaptcha-response").innerHTML="TOKEN";`
2. Execute the action that would normally follow solving — i.e. `form.submit()` on the form identified
   by id/name/class, or call the callback.
3. (Alternative documented hack) cut the reCAPTCHA div out of the DOM before submitting.

There is nothing to click: the token alone does not submit anything, so `autoSubmitForms` matters here.

### 3.3 reCAPTCHA v3 (`version=v3`)

Required: `googlekey`, `pageurl`, `version=v3`. `action` defaults to `verify` if omitted. `min_score`
documented default is `0.4`.

Request example from the docs:

```
https://2captcha.com/in.php?key=…&method=userrecaptcha&version=v3&action=verify&min_score=0.3&googlekey=6LfZil0UAAAAAAdm1Dpzsw9q0F11-bmervx9g5fE&pageurl=https://mysite.com/page/
```

Docs on score: *"the lowest score is 0.1 … the highest is 0.9"*, and the v1 page still says *"it's
almost impossible to get token with score higher than 0.3"* — **but the 2026 v2 docs advertise
`minScore` values `0.3`, `0.7`, `0.9`** and the `/demo/recaptcha-v3` example uses `score=0.9`. Treat
0.3 as the safe value, 0.9 as the "works on some sites" value.

Finding inputs: sitekey from `api.js?render=<sitekey>`; action from `grecaptcha.execute('<key>', {action: 'demo_action'})`.
Applying: the docs say the token "can be sent to the target website inside `g-recaptcha-response`
form field or passed to a callback function". In practice v3 has no widget: the token is handed to the
site's `.then(function (token) { window.verifyRecaptcha(token) })` equivalent, i.e. usually POSTed to
the server alongside the form. On the 2captcha demo the site's own `window.verifyRecaptcha(token)` is
the sink.

`res.php` for v3 additionally supports `action=reportgood` / `action=reportbad` (accept/decline
feedback, refund eligibility).

### 3.4 reCAPTCHA Enterprise

Enterprise is **not a separate `method`**: it is `userrecaptcha` plus `enterprise=1`.

Detection (from docs): `enterprise.js` instead of `api.js`
(`<script src="https://recaptcha.net/recaptcha/enterprise.js">`) and `grecaptcha.enterprise.METHOD`
calls instead of `grecaptcha.METHOD`. Then decide which flavour it is:

* v2 / v2 invisible → send `googlekey`, `pageurl`, `enterprise=1`, possibly `data-s` (value of `s` /
  `data-s`), `invisible=1` for invisible.
* v3 → send `googlekey`, `pageurl`, `version=v3`, `enterprise=1`, `action` from
  `grecaptcha.enterprise.execute` (optional, may be undefined), `min_score`.

Token application is *identical* to the matching non-Enterprise flow — the docs say "use the token in
the same way it is used on your target website".

API v2 task types for reference: `RecaptchaV2EnterpriseTaskProxyless` / `RecaptchaV2EnterpriseTask`
(with `enterprisePayload` object, e.g. `{"s":"…"}`) and `RecaptchaV3TaskProxyless` (`isEnterprise:
true`). Solution keys: `gRecaptchaResponse` **and** `token` (both present, same value).

### 3.5 hCaptcha (`hcaptcha`) — documented contract is archived, page is gone

⚠ The current site has **no hCaptcha documentation**: `/api-docs/hcaptcha` → 404, `/p/hcaptcha` and
`/demo/hcaptcha` → 301 to the homepage, and hCaptcha is absent from the API-v1 single-page docs too
(that page no longer documents KeyCaptcha either — see §3.9) *and* from the official
`2captcha-python` / `2captcha-php` READMEs. Wayback: `200` on 2024-10-09, `404` by 2025-08-06.

Last published contract (archived `api-docs` page, 2024-10-09) — v1 `in.php` params:

| param | req | notes |
|---|---|---|
| `method` | Yes | `hcaptcha` |
| `sitekey` | Yes | `data-sitekey` of the hCaptcha div, or `sitekey` in requests to hCaptcha API |
| `pageurl` | Yes | full page URL |
| `invisible` | No | `1` for invisible hCaptcha ("very rare case") |
| `domain` | No | `hcaptcha.com` (default) or `js.hcaptcha.com` |
| `data` | No | custom data, mostly with `invisible=1`; seen as `rqdata` in network requests |
| `userAgent` | No | **deprecated** — set your own UA to the worker UA returned in the response instead |

Result (API v2 shape, archived):

```json
{"solution": {"token": "P1_eyJ0eXAiOiJKV…", "respKey": "E0_eyJ0eXAiOiJKV…",
  "userAgent": "Mozilla/5.0 (X11; Linux x86_64) … Chrome/112.0.5614.0 Safari/537.36",
  "gRecaptchaResponse": "P1_eyJ0eXAiOiJKV…"}}
```

`respKey` is a second value some hCaptcha integrations require alongside the token.

Applying (archived v1 text, verbatim): *"Set the returned useragent value for your browser/HTTP client
and place the token into `h-captcha-response` and `g-recaptcha-response` hidden elements. Then submit
the form … hcaptcha also has a callback. If there is no form to submit you MUST explore the website
code and find the callback."*

### 3.6 Cloudflare Turnstile (`turnstile`)

Two distinct cases, and the parameter set differs:

**a) Standalone widget** — `sitekey` (`data-sitekey` on `.cf-turnstile`), `pageurl`. That's all.
Apply: *"place the token into `cf-turnstile-response` and `g-recaptcha-response` fields and submit the
form. Also, there can be a callback defined in `turnstile.render` call."*

**b) Cloudflare Challenge page** (site behind the Cloudflare interstitial) — you **MUST** also send
`action`, `data`, `pagedata`, and you **MUST** use the `useragent` returned with the token:

```js
// inject before the widget loads; turnstile.rended is misspelled in the official snippet
const i = setInterval(()=>{ if (window.turnstile) { clearInterval(i)
  window.turnstile.render = (a,b) => {
    let p = { method:"turnstile", key:"YOUR_API_KEY", sitekey:b.sitekey,
      pageurl: window.location.href, data: b.cData, pagedata: b.chlPageData,
      action: b.action, userAgent: navigator.userAgent, json: 1 }
    console.log(JSON.stringify(p)); window.tsCallback = b.callback; return 'foo' }
}},50)
```

Mapping: `data` ← `cData` (also `data-cdata` attr), `pagedata` ← `chlPageData`, `action` ← `action`
(also `data-action`), `userAgent` ← `navigator.userAgent`.

Result: `{"status":1,"request":"<token>","useragent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) …"}`
— note the key is **`useragent`** (lowercase) in `res.php`, while the *request* parameter is
`userAgent`. Get it wrong and the token is rejected on Challenge pages.

API v2: `TurnstileTaskProxyless` / `TurnstileTask`, solution `{token, userAgent}`.

### 3.7 GeeTest v3 (`geetest`)

Params: `gt`, `challenge`, `pageurl`; optional `api_server` (e.g. `api-na.geetest.com`), `offline`
(if `initGeetest` was called with `offline: true`), `new_captcha` (if called with `new_captcha: true`),
`userAgent`, proxy.

Important (docs): *"you should get a new `challenge` value for each request to our API. Once captcha
was loaded on the page the `challenge` value becomes invalid."* — so the extension must re-fetch the
challenge before each solve, not reuse the one captured at page load.

Result: always JSON (docs: *"Server will always return the response as JSON for Geetest"*):

```json
{"challenge":"1a2b3456cd67890e12345fab678901c2de",
 "validate":"09fe8d7c6ba54f32e1dcb0a9fedc8765",
 "seccode":"12fe3d4c56789ba01f2e345d6789c012|jordan"}
```

Apply: hidden inputs `geetest_challenge`, `geetest_validate`, `geetest_seccode` — values copied
verbatim, `seccode` keeps the `|<captcha_type>` suffix (`|jordan` in the example).

### 3.8 GeeTest v4 (`geetest_v4`)

Params: `captcha_id`, `pageurl`; optional `risk_type` (*"included in the captcha loading request.
It's dynamic, valid for a single use, and has an expiration time"*), proxy.

`captcha_id` is in the script src:
`https://gcaptcha4.geetest.com/load?captcha_id=e392e1d7fd421dc63325744d5a2b9c73&challenge=…&client_type=web&lang=en`.
Note the `challenge` in that URL is **not** an input to the API for v4 — only `captcha_id` (and
optionally `risk_type`). v3's `challenge` rule (fetch a fresh one each time) does not apply the same way.

Result (v1, `json=1`) is a JSON object, not a bare string:

```json
{"captcha_id":"e392e1d7fd421dc63325744d5a2b9c73",
 "lot_number":"7fafac97a43d4701aee908afa49c73ba",
 "pass_token":"6f1c27bd15777d5e9e6e1ba94604c28e7b13b94eed3f7c8b79ceaf4660da6320",
 "gen_time":"1648112802",
 "captcha_output":"FEB0Fyp2UEcHdeFQ0PEN-…"}
```

Apply: *"the same way it is done when you bypass the captcha manually"* — the 5 keys above are exactly
the object GeeTest v4 hands to the site's `initGeetest4({…})` success/validate callback
(`getValidate()`), so the site either (a) copies them into hidden inputs, or (b) POSTs them as JSON.
Keep the key names verbatim; don't rename `captcha_output`/`gen_time`.

API v2 equivalent: one `GeeTestTaskProxyless` task type with `version: 4` and
`initParameters: {"captcha_id": "…"}` (v3 uses top-level `gt` + `challenge` and `version: 3`).

### 3.9 KeyCaptcha (`keycaptcha`)

⚠ Its `/api-docs/keycaptcha` page now 301s to `/api-docs` (dropped from the 2026 API-v2 doc set) and it
is absent from the API-v1 page — **but** `https://2captcha.com/demo/keycaptcha` is live and documents
the API call, and the official SDKs still ship `keycaptcha()`. So: still supported, docs de-listed.

Params (all from page source): `s_s_c_user_id`, `s_s_c_session_id`, `s_s_c_web_server_sign`,
`s_s_c_web_server_sign2`, `pageurl`.

```
https://2captcha.com/in.php?key=…&s_s_c_user_id=10&s_s_c_session_id=9ff29e0176e78eb7ba59314f92dbac1b
 &s_s_c_web_server_sign=964635241a3e5e76980f2572e5f63452
 &s_s_c_web_server_sign2=3ca802a38ffc5831fa293ac2819b1204&method=keycaptcha&pageurl=http://2captcha.com/demo/keycaptcha
```

Result: a single **pipe-delimited** string (this is the "split" case in the brief — but the split is the
*site's* job, not yours):

```
OK|ebdb5a6bf76da6887db60ef2041ab946|964635241a3e5e76980f2572e5f63452|http://back10.keycaptcha.com/swfs/ckc/5bded85426de3c57a7529a84bd0d4d08-|9ff29e0176e78eb7ba59314f92dbac1b|1
```

Apply (verbatim):
1. Delete `<script language="JavaScript" src="http://backs.keycaptcha.com/swfs/cap.js"></script>`.
2. Delete `<div id="div_for_keycaptcha">…</div>`.
3. `Locate the element with id="capcode" and change it's value to the response received from our server:
   <input name="capcode" id="capcode" value="1|2|3|4|5" type="hidden">`
4. Submit the form.

So: **whole token string → `input#capcode`**, one value, pipes intact. The page's own KeyCaptcha JS
(which parses that string) has been removed in step 1, which is why the submit works.

### 3.10 Lemin (`lemin`)

Params: `captcha_id`, `pageurl`; optional `div_id` (id of the captcha's parent div), `api_server`
(default `https://api.leminnow.com/`).

`captcha_id` comes from the script src:
`https://api.leminnow.com/captcha/v1/cropped/CROPPED_1abcd2f_a1234b567c890d12ef3a456bc78d901d/js`.

Result: JSON `{"answer":"0x0xcgx0x0xbs…","challenge_id":"a33515c5-9095-4c2a-b2eb-c86214d62f98"}`.

Apply: *"passing them in the corresponding request fields: `answer`, `challenge_id`"* (the docs' names).
The extension writes `lemin_answer` / `lemin_challenge_id` instead — see §4.6; which pair a given site
reads is site-specific (Lemin's own widget posts `lemin_answer`/`lemin_challenge_id` in many
deployments, while the API docs name the bare keys).

API v2: `LeminTaskProxyless` / `LeminTask` with `captchaId`, `divId`, `leminApiServerSubdomain`,
solution `{answer, challenge_id}`.

### 3.11 Capy Puzzle (`capy`)

Params: `captchakey`, `pageurl`; optional `api_server` (root of the script URL, default
`https://jp.api.capy.me/`), `version` (`puzzle` default, or `avatar`), `useragent`.

`captchakey` from `https://api.capy.me/puzzle/get_js/?k=PUZZLE_Abc1dEFghIJKLM2no34P56q7rStu8v`, or from a
`[name=capy_captchakey]` input already in the form.

Result: `{"captchakey":"PUZZLE_…","challengekey":"y1Pu234nCwq56WnqB7y8TSZq0Qzp0ltK","answer":"0xax8ex0xax84x…"}`.

Apply: hidden inputs `capy_captchakey`, `capy_challengekey`, `capy_answer` (values from the response;
`captchakey` is echoed back unchanged).

### 3.12 Yandex SmartCaptcha (`yandex`)

**Note: this one is new in the v1 docs (2026) and the extension's `method: "yandex"` is right, but the
parameter and apply details are newer than the extension's code.** Docs: *"Include your API key, set
method to yandex, add the sitekey you found, and pass the full page URL in the pageurl parameter."*

```
https://2captcha.com/in.php?key=…&method=yandex&sitekey=AbC0defgHiJKLm12Opq34rst5uV6w7XYzaBcdE8f&pageurl=https://mysite.com/register
```

Optional: `userAgent`, `cookies`. Result: token string, e.g. `{"status":1,"request":"dV9xNjYyNTU3…"}`.

Apply (verbatim): *"By default, the token goes into a hidden input field with name="smart-token" and
gets submitted with the form. The website might also receive the token via a callback or by calling
`smartCaptcha.getResponse`. You can inject the token directly into the request to the website's
backend."*

The same section also documents an **image mode** (`coordinatescaptcha=1`, `img_type=smart_captcha` |
`pazl_smart_captcha`, `body`, `imginstructions`, `task` for puzzle step order, `textinstructions`,
`lang`) which returns `coordinates` — the extension implements only the token mode.

API v2 equivalents: `YandexSmartCaptchaTaskProxyless` / `YandexSmartCaptchaTask` (token),
`SmartCaptchaTask` (image → coordinates), `PazlCaptchaTask` (kaleidoscope puzzle).

### 3.13 Amazon WAF (`amazon_waf`)

Two mutually exclusive modes; pick by which script the page loads:

**challenge_script mode** — required: `sitekey` (value of `key` in page source), `iv`, `context`,
`pageurl`; optional `challenge_script` (URL of `challenge.js`), `captcha_script` (URL of `captcha.js`),
`userAgent`.

**jsapi_script mode** — required: `sitekey`, `jsapi_script` (URL of `jsapi.js`), `pageurl`; optional
`userAgent`.

> Docs: *"for each request to our API, you need to get a new values `websiteKey` `iv` `context`"* — they
> are one-shot per challenge, so don't cache them.

Result:

```json
{"status":1,"request":{
  "captcha_voucher":"eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.eyJ0aW1lc3RhbXAi…",
  "existing_token":"25b7ee41-2d4e-46f7-a52e-2d53d10c199a:EQoAf2Zd5kEWAAAA:qGp2oQxLMEny1L7q…"}}
```

Apply: *"Normally the values are sent in the corresponding fields of the POST request, but you
definitely need to check how it is used on your case."* Concretely: the two values are the
`captcha_voucher` / `existing_token` fields of the AWS WAF challenge verification request; the WAF
answers with an `aws-waf-token` cookie which is what actually grants access. Handle it as a
cookie-setting step, not just a form field.

API v2: `AmazonTaskProxyless` / `AmazonTask`, with `challengeScript` / `captchaScript` / `jsapiScript`
(camelCase) and solution `{captcha_voucher, existing_token}`.

### 3.14 MTCaptcha (`mt_captcha`)

Not implemented in this v3.3.3 tree (no `enabledForMTCaptcha`, no handler dir); `upstream-3.7.2/` has one — see §4.13. Contract for reference:

`method=mt_captcha`, `sitekey`, `pageurl`, optional proxy. (Note the **underscore**: `mt_captcha`, not
`mtcaptcha`.) Sitekey from `window.mtcaptchaConfig.sitekey` or
`window.mtcaptcha.getConfiguration().sitekey`.

Result: a token *string* with a distinctive wrapper — `{"status":1,"request":"v1(00cc43a5,1adfe4b4,MTPublic-DemoKey9M,0080ab49…IJexMsishqlg**)"}`
(API v2 shows the same under `solution.token`). Do not strip the `v1(…)` wrapper.

Apply (from `/demo/mtcaptcha`): *"In developer's console, find input with
name="mtcaptcha-verifiedtoken", and put there received token."*

### 3.15 FriendlyCaptcha (`friendly_captcha`)

Not implemented in this v3.3.3 tree either (`upstream-3.7.2/` has it — §4.13). `method=friendly_captcha`, `sitekey` (the `data-sitekey` of
the captcha div), `pageurl`; optional `version` (`v1` default, `v2`), `module_script`,
`nomodule_script`.

> Important (docs): *"To successfully use the received token, the captcha widget must not be loaded on
> the page. To do this, you need to abort request to `/friendlycaptcha/...module.min.js` on the page.
> When the captcha widget is already loaded on the page, there is a high probability that the received
> token will not work."*

Result: `{"token":"f8b10f4ad796484bae963b1ebe3ce2bb.ZXL8Z…AAAAAA.AgAD"}`.

Apply — **the field name changed between versions**:
* v2 docs: `input` with name `frc-captcha-solution` (custom name via `data-solution-field-name`);
  `document.querySelector('input.frc-captcha-solution').value = token;`
* v1 docs: `input#cap_token` ("set as the `value` attribute of the input#cap_token element");
  or call the `data-callback` function with the token: `doneCallback(token)`.

### 3.16 Image captcha (`post` / `base64`) and Text captcha

**Image**: `method` selects the transport, not a captcha type —
`method=post` + multipart `file`, or `method=base64` + `body` (base64 string; data-URI prefix
accepted). Optional shaping params: `phrase`, `regsense`, `numeric` (0–4), `calc`, `min_len`, `max_len`,
`language` (1 Cyrillic / 2 Latin), `lang`, `textinstructions` (≤140 chars, UTF-8), `imginstructions`
(≤400×150 px, ≤100 kB), `header_acao`. Limits: JPEG/PNG/GIF, ≤100 kB, ≤1000 px per side.
Result: plain text answer. Apply: type it into the page's captcha input.
API v2 type: `ImageToTextTask` (`body` only, base64).

**Text**: no `method` — POST `textcaptcha=<question>` (plus `key`, optional `lang`); answer is plain
text. API v2 type: `TextCaptchaTask` with `comment`.

**Grid / click variants** (relevant background for image captchas): `method=base64` with
`recaptcha=1` (grid), `coordinatescaptcha=1` (click), `rotatecaptcha`, `textcaptcha`. reCAPTCHA Grid is
*not* a separate method: *"This type of reCAPTCHA does not have a separate API method and is solved
using the universal Grid method"* — `recaptchacols` / `recaptcharows` optional; 300×300 px ⇒ 3×3 else
4×4; answer `OK|click:3/8/9`.

---

## 4. Where the extension's older code is out of date

Ordered by how much breakage each one causes. Line refs are to this repo (v3.3.3).

### 4.1 `res.php` result envelope is truncated — `useragent` is thrown away (high)

`common/api.js:336` — `return json.request || json;`

The API's answer object carries **sibling keys next to `request`** for several types:

```json
{"status":1,"request":"<token>","useragent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) … Chrome/115.0.0.0"}
```

Turnstile: *"you MUST set the User-Agent of your browser or HTTP client to the value returned from our
API together with the token"* (mandatory on Cloudflare Challenge pages). hCaptcha: *"Set the returned
useragent value for your browser/HTTP client"*. The extension returns only `json.request`, so the UA is
lost before any handler sees it. Return the envelope (or `{token, useragent}`) and thread it through
`onSolved`.

Same line also loses `{"status":1,"request":{…}}` shape distinctions for GeeTest — it happens to work
because the object is returned whole, but the code never checks whether it got a bare object.

### 4.2 Turnstile cannot solve Challenge pages, and callback widgets never fire (high)

`content/captcha/turnstile/processor.js`:
* `getParams()` sends only `url` + `sitekey` — no `action`, no `data` (cData), no `pagedata`
  (chlPageData), no `userAgent`. On the Cloudflare interstitial these three are **required**; without
  them the token is rejected.
* `getCallback()` returns `null` (line 55), so a `turnstile.render({callback})` widget is filled but the
  site is never told; only `cf-turnstile-response` / `g-recaptcha-response` inputs are set.
* `content/captcha/turnstile/hunter.js` keys off `document.getElementById("cf-turnstile")` — implicit
  rendering (class `.cf-turnstile` with no such id, or `turnstile.render()` on a div) is never detected.
  The documented hook is to monkey-patch `window.turnstile.render` (see the official snippet in §3.6)
  and keep `b.callback` for later.
* `getHelper()` resolves the container from an `inputId` that only the hunter can set, so the class-based
  path is doubly dead.

### 4.3 reCAPTCHA v3 default score `0.5` is not a documented value (medium-high)

`common/config.js:28` — `recaptchaV3MinScore: 0.5`, sent as `min_score` via the `score → min_score`
map. The 2026 docs advertise `minScore` **0.3 / 0.7 / 0.9** (v2 `RecaptchaV3TaskProxyless`) and the
v1 page still warns that scores above 0.3 are almost unobtainable; `/demo/recaptcha-v3` uses `0.9`.
Sending 0.5 asks for a score band the service does not document and often cannot deliver → timeouts and
refunds. Offer exactly 0.3 / 0.7 / 0.9 in the options UI and default to 0.3.

### 4.4 hCaptcha: contract can no longer be verified, and the handler is incomplete (medium-high)

2captcha **removed** hCaptcha from its site: `/api-docs/hcaptcha` 404, `/p/hcaptcha` and
`/demo/hcaptcha` 301 → homepage, absent from the API-v1 page, absent from the official
`2captcha-python`/`2captcha-php` READMEs. Wayback shows 200 on 2024-10-09 and 404 by 2025-08-06.
Whatever the method's current status, the extension's handler does not implement the last documented
contract:
* `content/captcha/hcaptcha/processor.js` `onSolved` writes the container `<textarea>` and
  `data-hcaptcha-response` on the iframe — it never writes `g-recaptcha-response` (docs: place the token
  in **both** `h-captcha-response` and `g-recaptcha-response`).
* No use of `respKey` (returned alongside the token; some integrations require it).
* No `invisible` / `domain` / `data` (rqdata) params; `getParams()` sends only `url` + `sitekey`.
* No `useragent` handling (see 4.1).
* `content/captcha/hcaptcha/interceptor.js` patches `hcaptcha.getResponse` to read the textarea — fine
  as a hack, but it also patches `grecaptcha.getResponse` unconditionally, which can confuse pages that
  legitimately use reCAPTCHA alongside hCaptcha.

Recommendation: keep the handler but mark hCaptcha "unverified / legacy" in the UI until 2captcha
publishes a page again, and at minimum write both fields + apply the UA.

### 4.5 GeeTest v3: stale `challenge` and a faked `getValidate()` (medium)

* Docs: *"you should get a new `challenge` value for each request to our API. Once captcha was loaded
  on the page the `challenge` value becomes invalid."* The interceptor
  (`content/captcha/geetest/interceptor.js:54`) captures `params.challenge` from the page's
  `initGeetest` call and the processor reuses it for every attempt — retries will silently fail.
* `getValidate()` is replaced with a stub returning `{geetest_challenge: null, geetest_validate: null,
  geetest_seccode: null}` (`interceptor.js:125`), so any site that serialises `getValidate()` itself
  gets nulls and submits an invalid form. The extension only works for sites that read the hidden
  inputs. Prefer filling real values into the proxy's `getValidate()` result.
* `seccode` must keep its `|<captcha_type>` suffix (`12fe3d4c…|jordan`); copying is fine, but any
  trimming/re-encoding added later would break it.

### 4.6 Lemin field names differ from the docs (medium)

Docs say the values go into fields named `answer` and `challenge_id`; the extension writes
`lemin_answer` / `lemin_challenge_id` (`content/captcha/lemin/processor.js:44-45`, and the interceptor
reads the same names back). Both spellings exist in the wild (Lemin's own widget uses the `lemin_`
prefix in many deployments), so this is not automatically wrong — but it is site-specific and should be
verified per target, or both pairs should be written.

### 4.7 KeyCaptcha: doc page delisted; `removeScript()` is broken (medium)

* `/api-docs/keycaptcha` now 301s to `/api-docs` and the type is gone from both API-v1 and API-v2 doc
  sets, yet `/demo/keycaptcha` is live and every official SDK still exposes `keycaptcha()`. Treat it as
  "supported but de-documented" and don't remove the handler on the strength of the 301 alone.
* The token handling is right: whole pipe-delimited string into `#capcode` after removing the
  `caps.js` script and `#div_for_keycaptcha` div.
* Bug: `content/captcha/keycaptcha/processor.js` `removeScript()` tests
  `if (typeof src == "string" && src.indexOf(scriptUrl))` — `indexOf` returns `-1` when the URL is
  **absent**, and `-1` is truthy, so it removes the *first* matching `<script>` it doesn't want and
  breaks out of the loop. It should be `src.indexOf(scriptUrl) !== -1`.

### 4.8 Yandex: token mode only, no callback, no image mode (medium-low)

`content/captcha/yandex/processor.js` sends `url` + `sitekey` and writes `input[name=smart-token]`,
which matches the documented default. Missing: `getCallback()` returns `null` (so token-via-callback
sites never complete), `userAgent` / `cookies` are never sent, and the newly documented
`smartCaptcha.getResponse` override path is not handled. The image mode
(`coordinatescaptcha=1`, `img_type=smart_captcha|pazl_smart_captcha`, `imginstructions`, `task`) is
not implemented at all.

### 4.9 Amazon WAF: only half the documented modes (medium-low)

`getParams()` sends `sitekey` + `iv` + `context` + `url` — correct for `challenge_script` mode — but
never sends `challenge_script`, `captcha_script`, `jsapi_script` or `userAgent`. Sites that load only
`jsapi.js` (the second documented mode, which needs `jsapi_script`) are unsupported. Token application
is actually current and good: hidden inputs `amazon_waf_captcha_voucher` /
`amazon_waf_existing_token` plus an override of `AwsWafIntegration.getToken`/`hasToken` — that is the
right way to feed a solved voucher into the AWS WAF SDK; just remember the end state is the
`aws-waf-token` cookie, so a page that navigates away needs the cookie set, not the form submitted.

### 4.10 Missing types (medium)

`config.js` has no `enabledForMTCaptcha` / `enabledForFriendlyCaptcha` and there are no handler dirs in
this tree. If those types are advertised as supported, they aren't here — but `upstream-3.7.2/` has
both handlers, so this is a port, not new work (see §4.13). Field names to use when adding them:
`mt_captcha` → `input[name="mtcaptcha-verifiedtoken"]` (§3.14); `friendly_captcha` →
`input[name="frc-captcha-solution"]` for v2 (v1: `input#cap_token`) plus the `data-callback`
function, and the widget's module script must be blocked before solving (§3.15).

### 4.11 No API v2 anywhere (low, strategic)

Nothing in `common/api.js` touches `api.2captcha.com/createTask` / `getTaskResult`. That means no
`reportgood` / `reportbad` feedback (refund + priority-solver stats, docs call it *recommended*), no
`get2` (price + answer in one call), no `getbalance` via `action=getbalance`. v1 still works, so this is
a roadmap item, not a bug.

### 4.12 Already correct — don't "fix" these

* `method` values: `userrecaptcha`, `geetest`, `geetest_v4`, `hcaptcha`, `keycaptcha`, `funcaptcha`,
  `lemin`, `yandex`, `capy`, `amazon_waf`, `turnstile`, `base64` — all match the docs.
* Param renames `url → pageurl`, `sitekey → googlekey` (reCAPTCHA only), `sitekey → captchakey` (Capy),
  `score → min_score`, `apiServer → api_server`, `captchaId → captcha_id`, `divId → div_id`,
  `callback → pingback`, `base64 → body`, `rows/cols → recaptcharows/recaptchacols`. Note reCAPTCHA is
  the *only* type that wants `googlekey`; Turnstile/hCaptcha/Yandex/Amazon/MTCaptcha/Friendly all take
  `sitekey`.
* `header_acao=1` + `json=1` on every request, POST to `/in.php`, GET to `/res.php`.
* `enterprise=1`, `invisible=1`, `data-s`, `version=v3` for reCAPTCHA.
* GeeTest field names `geetest_challenge` / `geetest_validate` / `geetest_seccode`; Capy
  `capy_captchakey` / `capy_challengekey` / `capy_answer`; Lemin `challenge_id` + `answer` payload keys.

---

## 5. Sources

Primary (fetched 2026-12-04):

* API v1 single-page reference — <https://2captcha.com/2captcha-api> (changelog shows 2026 entries;
  sections used: reCAPTCHA v2/callback/invisible/v3/Enterprise, Geetest, Geetest v4, Capy, Lemin,
  Turnstile + Challenge pages, Amazon WAF, MTCaptcha, Friendly, Normal/Text, Grid)
* API v2 docs index — <https://2captcha.com/api-docs>
  * <https://2captcha.com/api-docs/recaptcha-v2>
  * <https://2captcha.com/api-docs/recaptcha-v3>
  * <https://2captcha.com/api-docs/recaptcha-v2-enterprise>
  * <https://2captcha.com/api-docs/cloudflare-turnstile>
  * <https://2captcha.com/api-docs/geetest>
  * <https://2captcha.com/api-docs/capy-puzzle-captcha>
  * <https://2captcha.com/api-docs/lemin>
  * <https://2captcha.com/api-docs/yandex-smart-captcha>
  * <https://2captcha.com/api-docs/amazon-aws-waf-captcha>
  * <https://2captcha.com/api-docs/mtcaptcha>
  * <https://2captcha.com/api-docs/friendly-captcha>
  * <https://2captcha.com/api-docs/normal-captcha>
  * <https://2captcha.com/api-docs/text>
  * <https://2captcha.com/api-docs/create-task>, <https://2captcha.com/api-docs/get-task-result>
* Demo pages (test credentials + apply instructions):
  * <https://2captcha.com/demo/recaptcha-v2>, <https://2captcha.com/demo/recaptcha-v2-invisible>,
    <https://2captcha.com/demo/recaptcha-v3>, <https://2captcha.com/demo/recaptcha-v2-enterprise>
    (sitekey `6LfB5_IbAAAAAMCtsjEHEHKqcB9iQocwwxTiihJu`, action `demo_action`)
  * <https://2captcha.com/demo/cloudflare-turnstile> (sitekey `3x00000000000000000000FF`)
  * <https://2captcha.com/demo/geetest>, <https://2captcha.com/demo/geetest-v4>
    (captcha_id `e392e1d7fd421dc63325744d5a2b9c73`)
  * <https://2captcha.com/demo/keycaptcha> (s_s_c_user_id `184015`, plus the pipe-token → `#capcode` steps)
  * <https://2captcha.com/demo/lemin>, <https://2captcha.com/demo/mtcaptcha> (sitekey
    `MTPublic-KzqLY1cKH`), <https://2captcha.com/demo/normal>
* Official client libraries (confirms which methods are still maintained):
  * <https://raw.githubusercontent.com/2captcha/2captcha-python/master/README.md>
  * <https://raw.githubusercontent.com/2captcha/2captcha-php/master/README.md>

Archived / negative evidence:

* <https://web.archive.org/web/20241009122122/https://2captcha.com/api-docs/hcaptcha> — last good
  hCaptcha doc (200 on 2024-10-09)
* <https://web.archive.org/web/20240911233114/https://2captcha.com/2captcha-api> — v1 page while it
  still contained the hCaptcha and KeyCaptcha sections (used for `userAgent` deprecation note, `capcode`)
* `https://2captcha.com/api-docs/hcaptcha` → **404**; `https://2captcha.com/p/hcaptcha` and
  `https://2captcha.com/demo/hcaptcha` → **301** to `/`
* `https://2captcha.com/api-docs/keycaptcha` → **301** to `/api-docs` (but `/demo/keycaptcha` → 200)
* Wayback CDX for `2captcha.com/api-docs/hcaptcha`: `20241009 → 200`, `20250806 → 404`

Third-party corroboration for hCaptcha's classic `in.php` form (used only to sanity-check the
archived params, not as primary source): API endpoint mapping tables listing
`method=hcaptcha&sitekey=…&pageurl=…` against 2Captcha, e.g.
<https://blog.captchaai.com/captchaai-api-endpoint-mapping-competitors>.

### 4.13 Cross-check against `upstream-3.7.2/` in this repo (important context)

The deobfuscated v3.3.3 tree is **not** the newest upstream. `upstream-3.7.2/content/captcha/` already
contains `mt_captcha/` and `friendly_captcha/` handlers, a `recaptcha_audio/` handler, and it **no
longer ships `hcaptcha/` at all** — which lines up exactly with 2captcha de-documenting hCaptcha
(§3.5). So the missing-types gap in §4.10 is a v3.3.3 gap, fixable by porting, not a design decision.

Upstream 3.7.2 Turnstile also already implements what §4.2 says is missing:
* `interceptor.js` installs a `Proxy` on `window.turnstile` and hooks `render`, capturing
  `cData → data`, `chlPageData → pagedata`, `action`, and stashing the site callback in
  `window.turnstileCallback`;
* `getParams()` sends `method`, `url`, `sitekey`, `pageurl`, `data`, `pagedata`, `action`,
  `userAgent`;
* `validate.js` calls `window.turnstileCallback(<token>)`;
* there is a `getParamsV2()` returning `{type:"TurnstileTaskProxyless", websiteURL, websiteKey, data,
  pagedata, action, userAgent}` — i.e. **upstream is already API-v2-ready**, which confirms §4.11's
  direction.

What upstream still gets wrong per this contract: it also returns `json.request` only, so the
`useragent` value from `res.php` is still dropped (§4.1) even though it asks for it on the request side.
