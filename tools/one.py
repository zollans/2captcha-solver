"""Seed an unpacked extension and run one demo type through it."""

import asyncio
import hashlib
import json
import re
import sys
import urllib.parse
import urllib.request

import websockets

PORT = 9222
EXT = "/ext"
DEMO = sys.argv[1] if len(sys.argv) > 1 else "https://2captcha.com/demo/recaptcha-v2"
EID = "".join(chr(ord("a") + int(c, 16)) for c in hashlib.sha256(EXT.encode()).hexdigest()[:32])


def api(path, method="GET"):
    request = urllib.request.Request(f"http://127.0.0.1:{PORT}{path}", method=method)
    with urllib.request.urlopen(request, timeout=20) as response:
        raw = response.read().decode("utf-8", "replace")
    try:
        return json.loads(raw)
    except ValueError:
        return {"raw": raw}


async def ev(ws_url, expr, timeout=30):
    async with websockets.connect(ws_url, max_size=20 * 1024 * 1024, open_timeout=10) as ws:
        await ws.send(json.dumps({"id": 1, "method": "Runtime.evaluate",
                                  "params": {"expression": expr, "awaitPromise": True, "returnByValue": True}}))
        while True:
            message = json.loads(await asyncio.wait_for(ws.recv(), timeout=timeout))
            if message.get("id") == 1:
                result = message.get("result", {})
                if result.get("exceptionDetails"):
                    return {"error": json.dumps(result["exceptionDetails"])[:200]}
                return result.get("result", {}).get("value")


PROBE = """JSON.stringify({
  buttons: [...document.querySelectorAll('div.captcha-solver')].map((b) => b.getAttribute('data-state')),
  toast: [...document.querySelectorAll('.twocaptcha-toast')].map((n) => (n.innerText || '').trim()).join('|'),
  tokens: [...document.querySelectorAll('textarea, input')].filter((t) => /response/i.test(t.name || '')).map((t) => (t.value || '').length)
})"""


async def main():
    key = json.load(open("/solver/twocaptcha.json", encoding="utf-8"))["apiKey"]
    source = open(f"{EXT}/common/config.js", encoding="utf-8").read()
    flags = sorted(set(re.findall(r"(autoSolve[A-Za-z0-9_]*)\s*:", source)))
    config = {"apiKey": key, "valute": "USD", "isPluginEnabled": True, "autoSubmitForms": False}
    config.update({flag: True for flag in flags})
    options = api("/json/new?" + urllib.parse.quote(f"chrome-extension://{EID}/options/options.html", safe=""), "PUT")
    await asyncio.sleep(2)
    print("seed:", await ev(options["webSocketDebuggerUrl"],
                            f"chrome.storage.local.set({{config:{json.dumps(config)}}}).then(() => 'ok')"))
    api("/json/close/" + options["id"])

    target = api("/json/new?" + urllib.parse.quote(DEMO, safe=""), "PUT")
    for step in range(20):
        await asyncio.sleep(5)
        value = await ev(target["webSocketDebuggerUrl"], PROBE)
        print(f"[{step*5:3d}s]", value, flush=True)
        if isinstance(value, str):
            state = json.loads(value)
            if state.get("tokens") and max(state["tokens"]) > 0:
                break
    api("/json/close/" + target["id"])


asyncio.run(main())
