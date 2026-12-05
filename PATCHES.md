# What this fork changes

Base: the 3.7.2 release build, whose source is obfuscated. The readable reconstructions in `deobfuscated/` were
produced from it and live in `build/`; everything else is the release as shipped.

## 1. A key saved at runtime now takes effect (the big one)

`background/background.js` created its 2captcha client once, from the config the worker saw when it started:

```js
Config.getAll().then(config => { if (config.apiKey) initApiClient(config.apiKey) })
```

A key written afterwards — by the options page, or by a host that seeds the extension at browser start — left `API`
undefined. Every solve then failed instantly with `Cannot read properties of undefined (reading 'recaptcha')`, the
button showed `error`, and nothing ever reached `in.php`. That is why the extension looked dead in 2026 while the
same key worked through the API directly.

`content_solve` now calls `ensureApiClient()`, which re-reads the config on every solve, rebuilds the client when the
key changed, applies the valute (`RUB` → rucaptcha.com), and refuses only when there is genuinely no key. Logging out
can no longer leave a stale client solving on the old key.

## 2. Evidence

`tools/matrix.py` drives a throwaway Chromium with the extension unpacked, seeds the key, and walks 2captcha's demo
pages. Before: every type that attached ended in `error`, and the account was still charged for the submitted tasks.
After: reCAPTCHA v2 / v2 invisible / v3, Turnstile, GeeTest v3 / v4 and MTCaptcha all reach `solved` with a token in
the page.

## 3. Proof-of-work captchas are clicked, not bought

`content/pow.js` runs at document start in every frame and clicks the widget that starts a proof-of-work challenge:
ALTCHA (light DOM or open shadow root), Prosopo/procaptcha, mCaptcha and Cap. Those widgets are not solved by 2captcha
at all — the page hashes until it finds the nonce and submits itself — so the only thing a fresh load waits for is the
click. The clicker never touches a widget that is already verifying or solved (a second click resets ALTCHA and starts
the wait over) and never buys anything.

Verified on Mojeek, which gates its results behind ALTCHA: with the patch the page goes "Verifying..." at 2 s and
shows results at 4 s with no click from the user or the agent.

FriendlyCaptcha is deliberately not clicked: it starts on its own and a stray click can cancel it.

## 4. What is no longer testable

- **KeyCaptcha**: 2captcha's demo says "KeyCAPTCHA has been shut down and is no longer available". The processor stays
  for sites that still embed it, but there is nothing live to test against.
- **Lemin**: `/demo/lemin` is a documentation page, not a live widget; the API method is still supported.
- **Image ("normal")**: by design the person marks the image and its input once per host with the context menu
  (`settings.normalSources`); there is no generic auto-detection to fix. Its MV3 background path (a `document`-based
  frame) is dead and should be reworked before relying on it.
