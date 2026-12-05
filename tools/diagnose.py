"""Why does the extension fail? Capture its toast, its service-worker console and its 2captcha traffic."""

import asyncio
import json
import sys
import urllib.parse
import urllib.request

import websockets

PORT = 9222
URL = sys.argv[1] if len(sys.argv) > 1 else "https://2captcha.com/demo/recaptcha-v2"


def api(path, method="GET"):
    request = urllib.request.Request(f"http://127.0.0.1:{PORT}{path}", method=method)
    with urllib.request.urlopen(request, timeout=20) as response:
        raw = response.read().decode("utf-8", "replace")
    try:
        return json.loads(raw)
    except ValueError:
        return {"raw": raw}


async def collect(ws_url, events, label, seconds):
    """Listen on one target for console lines and 2captcha network, and for the page also report the toast."""
    async with websockets.connect(ws_url, max_size=20 * 1024 * 1024, open_timeout=10) as ws:
        await ws.send(json.dumps({"id": 1, "method": "Runtime.enable"}))
        await ws.send(json.dumps({"id": 2, "method": "Log.enable"}))
        await ws.send(json.dumps({"id": 3, "method": "Network.enable"}))
        deadline = asyncio.get_event_loop().time() + seconds
        while asyncio.get_event_loop().time() < deadline:
            try:
                raw = await asyncio.wait_for(ws.recv(), timeout=max(0.5, deadline - asyncio.get_event_loop().time()))
            except asyncio.TimeoutError:
                break
            message = json.loads(raw)
            method = message.get("method")
            params = message.get("params", {})
            if method == "Runtime.consoleAPICalled":
                text = " ".join(str(a.get("value", a.get("description", ""))) for a in params.get("args", []))
                if text.strip():
                    events.append((label, "console", text[:300]))
            elif method == "Log.entryAdded":
                entry = params.get("entry", {})
                if entry.get("text"):
                    events.append((label, "log:" + str(entry.get("level")), entry["text"][:300]))
            elif method == "Network.requestWillBeSent":
                request = params.get("request", {})
                if "2captcha" in request.get("url", "") or "rucaptcha" in request.get("url", ""):
                    events.append((label, "2cap->", f"{request.get('method')} {request.get('url', '')[:90]} "
                                                    f"{(request.get('postData') or '')[:120]}"))
            elif method == "Network.responseReceived":
                response = params.get("response", {})
                if "2captcha" in response.get("url", "") or "rucaptcha" in response.get("url", ""):
                    events.append((label, "2cap<-", f"{response.get('status')} {response.get('url', '')[:70]}"))


PROBE = """JSON.stringify({
  buttons: [...document.querySelectorAll('div.captcha-solver')].map((b) => b.getAttribute('data-state')),
  toast: [...document.querySelectorAll('.twocaptcha-toast, .twocaptcha-alert, .captcha-solver-toast')].map((n) => (n.innerText || '').trim()).join(' | '),
  tokens: [...document.querySelectorAll('textarea, input')].filter((t) => /response/i.test(t.name || '')).map((t) => ({n: t.name, len: (t.value || '').length}))
})"""


async def main():
    target = api("/json/new?" + urllib.parse.quote(URL, safe=""), "PUT")
    page_ws = target["webSocketDebuggerUrl"]
    workers = [t for t in api("/json/list") if t["type"] == "service_worker" and "chrome-extension://" in t["url"]]
    events = []
    tasks = [asyncio.create_task(collect(page_ws, events, "page", 100))]
    if workers:
        tasks.append(asyncio.create_task(collect(workers[0]["webSocketDebuggerUrl"], events, "sw", 100)))

    await asyncio.sleep(8)
    for step in range(18):
        await asyncio.sleep(5)
        async with websockets.connect(page_ws, max_size=10 * 1024 * 1024) as ws:
            await ws.send(json.dumps({"id": 1, "method": "Runtime.evaluate",
                                      "params": {"expression": PROBE, "returnByValue": True}}))
            while True:
                message = json.loads(await asyncio.wait_for(ws.recv(), timeout=20))
                if message.get("id") == 1:
                    print(f"[{8 + step*5:3d}s]", message["result"]["result"].get("value"), flush=True)
                    break
        await asyncio.sleep(0.1)

    for task in tasks:
        task.cancel()
    print("--- events ---")
    for row in events[-40:]:
        print(*row)


asyncio.run(main())
