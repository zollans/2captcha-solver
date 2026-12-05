"""Walk 2captcha's own demo pages with the shipped extension loaded, and record how each captcha type behaves.

Runs inside a throwaway browser container. Seeds the extension's chrome.storage config (key + every autoSolve flag),
then for each demo: opens it, waits for the widget, and reports what the extension did — its own button state, whether a
token reached the page, and whether the demo said the captcha passed.
"""

import asyncio
import json
import os
import sys
import urllib.parse
import urllib.request

import websockets

PORT = int(os.environ.get("CDP_PORT", "9222"))
EXT_PATH = "/ext"
# An unpacked extension's id comes from its absolute path: sha256(path) cut to 32 nibbles, each as a-p.
import hashlib
EXT_ID = "".join(chr(ord("a") + int(c, 16)) for c in hashlib.sha256(EXT_PATH.encode()).hexdigest()[:32])
KEY_FILE = "/solver/twocaptcha.json"
EXT_CONFIG = os.environ.get("EXT_CONFIG", "/ext/common/config.js")

DEMOS = [
    ("recaptcha_v2", "https://2captcha.com/demo/recaptcha-v2"),
    ("recaptcha_v2_invisible", "https://2captcha.com/demo/recaptcha-v2-invisible"),
    ("recaptcha_v3", "https://2captcha.com/demo/recaptcha-v3"),
    ("turnstile", "https://2captcha.com/demo/cloudflare-turnstile"),
    ("geetest", "https://2captcha.com/demo/geetest"),
    ("geetest_v4", "https://2captcha.com/demo/geetest-v4"),
    ("keycaptcha", "https://2captcha.com/demo/keycaptcha"),
    ("lemin", "https://2captcha.com/demo/lemin"),
    ("mtcaptcha", "https://2captcha.com/demo/mtcaptcha"),
    ("normal_image", "https://2captcha.com/demo/normal"),
]

PROBE = """JSON.stringify({
  url: location.href,
  buttons: [...document.querySelectorAll('div.captcha-solver')].map((b) => b.getAttribute('data-state')),
  tokens: [...document.querySelectorAll('textarea, input')]
    .filter((t) => /g-recaptcha-response|h-captcha-response|cf-turnstile-response|mtcaptcha|lemin|keycaptcha|geetest/i.test(t.name || t.id || ''))
    .map((t) => ({name: t.name || t.id, len: (t.value || '').length})),
  passed: /(passed successfully|captcha passed|you have successfully|success)/i.test(document.body ? document.body.innerText : ''),
  text: (document.body ? document.body.innerText : '').replace(/\\s+/g, ' ').slice(0, 160)
})"""


def api(path, method="GET"):
    request = urllib.request.Request(f"http://127.0.0.1:{PORT}{path}", method=method)
    with urllib.request.urlopen(request, timeout=20) as response:
        raw = response.read().decode("utf-8", "replace")
    try:
        return json.loads(raw)
    except ValueError:
        return {"raw": raw}


async def evaluate(ws_url, expression, timeout=30):
    async with websockets.connect(ws_url, max_size=20 * 1024 * 1024, open_timeout=10) as ws:
        await ws.send(json.dumps({"id": 1, "method": "Runtime.evaluate",
                                  "params": {"expression": expression, "awaitPromise": True, "returnByValue": True}}))
        while True:
            message = json.loads(await asyncio.wait_for(ws.recv(), timeout=timeout))
            if message.get("id") == 1:
                result = message.get("result", {})
                if result.get("exceptionDetails"):
                    return {"error": json.dumps(result["exceptionDetails"])[:200]}
                return result.get("result", {}).get("value")


async def seed(flags):
    # Chrome rejects a percent-encoded URL here; /json/close answers plain text, so api() tolerates it.
    target = api(f"/json/new?chrome-extension://{EXT_ID}/options/options.html", "PUT")
    await asyncio.sleep(2)
    config = {"apiKey": flags["apiKey"], "valute": "USD", "isPluginEnabled": True, "autoSubmitForms": False}
    for name in flags["autoSolve"]:
        config[name] = True
    expression = f"chrome.storage.local.set({{config: {json.dumps(config)}}}).then(() => 'ok')"
    result = await evaluate(target["webSocketDebuggerUrl"], expression)
    api("/json/close/" + target["id"])
    return result


async def main():
    key = None if "--noseed" in sys.argv else json.load(open(KEY_FILE, encoding="utf-8"))["apiKey"]
    if "--noseed" in sys.argv:
        print("not seeding; using the stored config", flush=True)
    else:
        import re
        source = open(EXT_CONFIG, encoding="utf-8").read()
        auto_solve = sorted(set(re.findall(r"(autoSolve[A-Za-z0-9_]*)\s*:", source)))
        print("flags:", len(auto_solve), "| seed:", await seed({"apiKey": key, "autoSolve": auto_solve}), flush=True)

    only = next((a.split("=", 1)[1] for a in sys.argv if a.startswith("--only=")), "")
    wanted = {n for n in only.split(",") if n}
    for name, url in DEMOS:
        if wanted and name not in wanted:
            continue
        target = api("/json/new?" + urllib.parse.quote(url, safe=""), "PUT")
        ws_url = target["webSocketDebuggerUrl"]
        seen, passed, tokens = [], False, 0
        for step in range(24):
            await asyncio.sleep(5)
            raw = await evaluate(ws_url, PROBE)
            if isinstance(raw, dict):
                break
            state = json.loads(raw)
            for button in state["buttons"]:
                if button and button not in seen:
                    seen.append(button)
            tokens = max([t["len"] for t in state["tokens"]] or [0])
            passed = passed or state["passed"]
            if passed or tokens:
                break
        print(f"{name:<22} states={seen} token={tokens} passed={passed}", flush=True)
        api("/json/close/" + target["id"])
        await asyncio.sleep(1)


asyncio.run(main())
