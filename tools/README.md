# Test harness

`matrix.py`, `one.py` and `diagnose.py` drive a throwaway Chromium with this extension loaded unpacked, seed
`chrome.storage.local.config` (key + every `autoSolve*` flag), and walk 2captcha's own demo pages:

```
docker run -d --name ext-matrix --shm-size=1g \
  -v "$PWD:/ext" -v flip_solver:/solver:ro --entrypoint sh <chromium-image> -c \
  'Xvfb :99 -screen 0 1280x900x24 -nolisten tcp & sleep 2; DISPLAY=:99 chromium --no-sandbox \
   --user-data-dir=/tmp/profile --load-extension=/ext --remote-debugging-port=9222 about:blank'
docker exec -u root ext-matrix chmod 644 /tmp/matrix.py
docker exec ext-matrix python3 /tmp/matrix.py
```

`/solver/twocaptcha.json` must hold `{"apiKey": "..."}`. Runs cost money: every demo type that reaches the API
buys a solve.
