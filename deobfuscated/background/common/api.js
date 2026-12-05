/*
 * 2Captcha API client — reconstructed from the obfuscated v3.7.2 `common/api.js`.
 *
 * Every string literal here is byte-for-byte what the obfuscator's decoder produced
 * (the string array held e.g. "/in.php", "/res.php", "https://", "CAPCHA_NOT_READY",
 * "API_CONNECTION_ERROR", "API_HTTP_CODE_", "API_INCORRECT_RESPONSE", "Timeout ").
 *
 * Shape of the 3.7.2 client, as opposed to the older 3.3.x source:
 *   - the per-type wrappers no longer set `captcha.method` (the content-script
 *     processors put `method` into the params themselves). The only exception is
 *     `recaptcha_audio()`, which forces method="audio".
 *   - parameter renaming moved out of this class: `Config.mapParams(params, method)`
 *     (common/config.js) is called instead of `this.mapParams`.
 *   - there is no `hcaptcha()` wrapper in this build, and no hcaptcha content script.
 */

class TwoCaptcha {

    constructor(options) {
        if (typeof options == "string") {
            options = { apiKey: options }
        }

        let defaultOptions = {
            apiKey: "",
            service: "2captcha.com",
            softId: 0,
            defaultTimeout: 120,
            recaptchaTimeout: 600,
            pollingInterval: 10,
        }

        for (let key in defaultOptions) {
            this[key] = options[key] === undefined ? defaultOptions[key] : options[key];
        }
    }

    // Instantiated by background.js with
    // {service:'2captcha.com', defaultTimeout:300, pollingInterval:5, softId:2834}
    // so in the shipped extension: normal timeout 300 s, recaptcha timeout 600 s,
    // poll every 5 s, softId 2834.

    normal(captcha) {
        // no method assignment here in 3.7.2 — the normal processor sets method:"base64"
        return this.solve(captcha, { timeout: this.defaultTimeout });
    }

    recaptcha(captcha) {
        // no method assignment here in 3.7.2 — the recaptcha processor sets
        // method:"userrecaptcha"
        return this.solve(captcha, { timeout: this.recaptchaTimeout });
    }

    recaptcha_audio(captcha) {
        // The audio processor sends method:"AudioTask"; this wrapper overwrites it.
        captcha.method = "audio";

        return this.solve(captcha, { timeout: this.recaptchaTimeout });
    }

    geetest(captcha) {
        return this.solve(captcha);
    }

    geetest_v4(captcha) {
        return this.solve(captcha);
    }

    keycaptcha(captcha) {
        return this.solve(captcha);
    }

    arkoselabs(captcha) {
        return this.solve(captcha);
    }

    lemin(captcha) {
        return this.solve(captcha);
    }

    yandex(captcha) {
        return this.solve(captcha);
    }

    capy(captcha) {
        return this.solve(captcha);
    }

    amazon_waf(captcha) {
        return this.solve(captcha);
    }

    turnstile(captcha) {
        return this.solve(captcha);
    }

    mt_captcha(captcha) {
        return this.solve(captcha);
    }

    coordinates(captcha) {
        return this.solve(captcha);
    }

    grid(captcha) {
        // Used by the DevTools panel (command "recaptcha"): poll every second.
        return this.solve(captcha, { pollingInterval: 1 });
    }

    async solve(captcha, waitOptions) {
        let result = {};

        result.captchaId = await this.send(captcha);

        result.code = await this.waitForResult(result.captchaId, waitOptions);

        return result;
    }

    async send(captcha) {
        this.sendAttachDefaultParams(captcha);

        let files = this.extractFiles(captcha);

        // Config.mapParams() rewrites the friendly names into 2captcha's wire names
        // (url -> pageurl, hintText -> textinstructions, userrecaptcha.sitekey ->
        // googlekey, funcaptcha.sitekey -> publickey, capy.sitekey -> captchakey, ...)
        // and expands {proxy:{type,uri}} into proxytype/proxy. Return value is ignored
        // because Config.mapParams() mutates its argument.
        Config.mapParams(captcha, captcha.method);
        Config.mapParams(files, captcha.method);

        return await this.in(captcha, files);
    }

    async waitForResult(id, waitOptions) {
        if (!waitOptions) {
            waitOptions = {
                timeout: this.defaultTimeout,
                pollingInterval: this.pollingInterval,
            }
        }

        let startedAt = this.getTime();

        let timeout = waitOptions.timeout === undefined ? this.defaultTimeout : waitOptions.timeout;
        let pollingInterval = waitOptions.pollingInterval === undefined ? this.pollingInterval : waitOptions.pollingInterval;

        while (true) {
            // NOTE: sleeps *before* the first poll, so the first getResult never
            // happens sooner than pollingInterval seconds after submit.
            if (this.getTime() - startedAt < timeout) {
                await new Promise(resolve => setTimeout(resolve, pollingInterval * 1000));
            } else {
                break;
            }

            try {
                let code = await this.getResult(id);
                if (code) return code;
            } catch (e) {
                // anything other than CAPCHA_NOT_READY aborts the wait immediately
                throw e;
            }
        }

        throw new Error("Timeout " + timeout + " seconds reached");
    }

    getTime() {
        return parseInt(Date.now() / 1000);
    }

    async getResult(id) {
        try {
            return await this.res({
                action: "get",
                id: id,
            });
        } catch (e) {
            if (e.message == "CAPCHA_NOT_READY") {
                return null;
            }

            throw e;
        }
    }

    async balance() {
        let balance = await this.res({ action: "getbalance" });

        return parseFloat(balance);
    }

    async userInfo() {
        return await this.res({ action: "userinfo" });
    }

    async report(id, isCorrect) {
        let action = isCorrect ? "reportgood" : "reportbad";

        return await this.res({ action, id });
    }

    sendAttachDefaultParams(captcha) {
        if (this.softId > 0) {
            captcha.softId = this.softId;
        }
    }

    extractFiles(captcha) {
        let files = {};

        let fileKeys = ["file", "hintImg"];

        for (let i = 1; i < 10; i++) {
            fileKeys.push("file_" + i);
        }

        fileKeys.forEach(function (key) {
            if (captcha[key] !== undefined) {
                files[key] = captcha[key];
                delete captcha[key];
            }
        });

        return files;
    }

    async in(captcha, files) {
        // files is accepted but never used — the multipart branch of request()
        // flattens whatever remains in `data`, it is not a separate argument.
        return await this.request("POST", "/in.php", captcha, files);
    }

    async res(data) {
        return await this.request("GET", "/res.php", data);
    }

    async request(method, path, data, files) {
        data.key = this.apiKey;
        data.header_acao = 1;
        data.json = 1;

        // Endpoint host comes from this.service: "2captcha.com" by default,
        // "rucaptcha.com" when the account currency (valute) is RUB.
        let url = "https://" + this.service + path;

        let options = {
            method: method,
        };

        if (method === "GET") {
            let kv = [];

            for (let key in data) {
                // key names are not encoded, only values
                kv.push(key + "=" + encodeURIComponent(data[key]));
            }

            url += "?" + kv.join("&");
        } else {
            let formData = new FormData();

            for (let key in data) {
                if (typeof data[key] == "object") {
                    for (let ok in data[key]) {
                        formData.append(key + "[" + ok + "]", data[key][ok]);
                    }
                } else {
                    formData.append(key, data[key]);
                }
            }

            options.body = formData;
        }

        let response;

        try {
            response = await fetch(url, options);
        } catch (e) {
            throw new Error("API_CONNECTION_ERROR");
        }

        if (!response.ok) {
            throw new Error("API_HTTP_CODE_" + response.status);
        }

        let json;

        try {
            json = await response.json();
        } catch (e) {
            throw new Error("API_INCORRECT_RESPONSE");
        }

        // 2captcha answers {"status":0,"request":"ERROR_..."} for every API-level failure
        if (json.status === 0) {
            throw new Error(json.request);
        }

        return json.request || json;
    }

}
