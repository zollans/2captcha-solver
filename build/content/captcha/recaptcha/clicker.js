/**
 * reCAPTCHA v2 "click" mode — local image-grid solver.
 *
 * Behaviour-identical reconstruction of upstream-3.7.2/content/captcha/recaptcha/clicker.js.
 * This is a content script (isolated world) that drives the reCAPTCHA image challenge
 * itself: it screenshots the challenge grid, asks the extension backend to label the
 * tiles, then clicks the tiles with synthetic mouse events.
 *
 * Port protocol (chrome.runtime.connect({name:'content'}), handled in background/background.js):
 *   out: {command:'recaptcha', params:{method:'base64', recaptcha:1, body:<base64>,
 *                                     textinstructions:<question>, recaptcharows, recaptchacols,
 *                                     img_type:'recaptcha', previousID}}
 *        {command:'solved'}                                  (anchor already ticked)
 *   in : {command:'recaptcha', response:{code, captchaId}} | {command:'recaptcha', error}
 *
 * background.js routes command 'recaptcha' to API.grid(params); the response `code`
 * is the solver's answer: question numbers ("3,7") or click coordinates.
 */
(() => {

    const port = chrome.runtime.connect({name: 'content'});
    const MAX_ATTEMPTS = 10;
    const TIMER_LABEL = 'clicker';

    let solvedReported = true;        // guards the one-shot {command:'solved'} message
    let attempts = 0;                 // failed rounds; reset when the anchor gets ticked
    let gridSize = -1;                // 3 or 4, derived from the tile count (9 or 16)
    let question = '';                // last challenge instruction text
    let lastChallengeSignature = '';  // JSON of [mainImage, tiles] to avoid re-submitting the same grid
    let clickedTilesCount = 0;        // never incremented in this build
    let lastClickedTile = null;       // element the mouse last moved to
    let lastCaptchaId = null;         // id returned by the backend, sent back as previousID
    let tileImages = [];              // tile image urls of the current challenge

    function start() {

        port.onMessage.addListener(async function (message) {
            if (message.command !== 'recaptcha') return;

            if (message.error) {
                // Solver failed: reload the challenge and count the attempt.
                clickReloadButton();
                lastChallengeSignature = '';
                attempts++;
                return;
            }

            await onSolverResponse(message.response);
        });

        setInterval(async function () {
            const config = await Config.getAll();

            // This clicker only runs for the legacy "click" recaptchaV2 mode.
            if (!(config.isPluginEnabled
                && config.enabledForRecaptchaV2
                && config.recaptchaV2Type === 'click')) return;

            if (getAnchorElement() && solvedReported) checkAnchorState();

            if (hasImageChallenge()) {
                if (!await noTilesSelected()) return;

                const challenge = await getChallenge();
                if (!challenge) return;

                await submitChallenge(challenge);
            }
        }, 1000);
    }

    // ---------------------------------------------------------------- page state

    function getAnchorElement() {
        return document.querySelector('#recaptcha-anchor');
    }

    function hasImageChallenge() {
        return document.querySelector('#rc-imageselect') !== null;
    }

    /**
     * Polls the anchor checkbox. Side effects only: resets the attempt counter and
     * reports {command:'solved'} once when the anchor is already ticked.
     * NOTE: always returns false, so the caller's early return never fires (kept as in original).
     */
    function isAnchorChecked() {
        const anchor = getAnchorElement();
        let checked;
        if (anchor != null) checked = anchor.getAttribute('aria-checked') === 'true';

        if (checked) {
            attempts = 0;
            if (!solvedReported) {
                port.postMessage({command: 'solved'});
                solvedReported = true;
            }
        }

        return false;
    }

    function checkAnchorState() {
        if (isAnchorChecked()) {
            attempts = 0;
            return;
        }
        clickAnchor();
        solvedReported = false;
    }

    function clickAnchor() {
        const anchor = getAnchorElement();
        if (anchor != null) anchor.click();
    }

    function clickReloadButton() {
        const reload = document.querySelector('#recaptcha-reload-button');
        if (reload != null) reload.click();
    }

    // ---------------------------------------------------------------- challenge read-out

    /** True when no tile has been selected yet (grid freshly rendered). */
    function noTilesSelected() {
        return new Promise(resolve => {
            const tiles = document.querySelectorAll('.rc-imageselect-tile');
            const dynamicSelected = document.querySelectorAll('.rc-imageselect-dynamic-selected');

            if (tiles.length > 0 && dynamicSelected.length === 0) resolve(true);
            else resolve(false);
        });
    }

    /** Reads the "Select all images with ..." prompt shown above the grid. */
    function getQuestion() {
        const lines = document.querySelector('.rc-imageselect-instructions').innerText.split('\n');

        // The last line is either the instruction itself or the "[Click verify...]" hint.
        if (lines[lines.length - 1].indexOf('Click ') !== -1
            || lines[lines.length - 1].indexOf('click skip') !== -1) {
            lines.pop();
        }

        return lines.join(' ');
    }

    function selectMoreErrorVisible() {
        return document.querySelector('.rc-imageselect-error-select-more').style.display !== 'none';
    }

    function dynamicMoreErrorVisible() {
        return document.querySelector('.rc-imageselect-error-dynamic-more').style.display !== 'none';
    }

    function isIncorrectResponse() {
        const el = document.querySelector('.rc-imageselect-incorrect-response');
        return el == null || el.style.display !== '';
    }

    /**
     * Screenshots the current grid. Returns null when it is not worth submitting:
     * too many failed rounds, no prompt, a validation error on screen, an unexpected
     * tile count, or an unchanged grid.
     *
     * The challenge image set is either 9 (3x3) or 16 (4x4) tiles. Tile <img> elements
     * with naturalWidth === 100 are the small "dynamic" tiles (overlay pieces), the one
     * with naturalWidth >= 300 is the big background image.
     */
    function getChallenge() {
        return new Promise(resolve => {
            if (attempts >= MAX_ATTEMPTS) return resolve(false);

            question = getQuestion();
            if (!question) return resolve(false);

            if (selectMoreErrorVisible()) {
                clickRandomTile().catch(console.error);
                return resolve(false);
            }
            if (dynamicMoreErrorVisible()) {
                clickRandomTile().catch(console.error);
                return resolve(false);
            }

            const images = Array.from(document.querySelectorAll('.rc-imageselect-tile img'));
            const tileCount = images.length;

            let mainImageUrl = null;
            let hasTileImages = false;

            if (tileCount !== 9 && tileCount !== 16) return resolve(false);
            gridSize = tileCount === 9 ? 3 : 4;

            const tileUrls = Array(tileCount).fill(null);

            for (let i = 0; i < tileCount; i++) {
                const img = images[i];
                if (img.naturalWidth >= 300) {
                    mainImageUrl = img.getAttribute('src');
                } else if (img.naturalWidth === 100) {
                    tileUrls[i] = img.getAttribute('src');
                    hasTileImages = true;
                }
            }

            const signature = JSON.stringify([mainImageUrl, tileUrls]);
            if (lastChallengeSignature === signature) return resolve(false);
            lastChallengeSignature = signature;

            clickedTilesCount = 0;

            resolve({
                question: question,
                rows: gridSize,
                cols: gridSize,
                url: mainImageUrl,
                urls: tileUrls
            });
        });
    }

    /** Picks a random tile and clicks it (used to dismiss "select more" validation errors). */
    async function clickRandomTile() {
        let tiles = Array.from(document.querySelectorAll('.rc-imageselect-tile'));
        const index = randRange(0, tiles.length);

        tiles[index].click();
        await moveAndClickElements([tiles[index]], lastClickedTile);
        lastClickedTile = tiles[index];
        await clickVerifyButton();
    }

    // ---------------------------------------------------------------- submission

    async function submitChallenge(challenge) {
        if (!isIncorrectResponse()) attempts++;

        const {question: promptText, url, urls} = challenge;
        const hasOverlayTiles = urls.findIndex(u => u != null) !== -1;

        if (!hasOverlayTiles) {
            const image = await imageToDataUrl(url);
            await sendRecaptchaRequest({question: promptText, image: image});
        } else {
            // Compose the tiles onto the background image so the solver sees the real grid.
            let image = await imageToDataUrl(url);
            for (let i = 0; i < urls.length; i++) {
                if (urls[i]) {
                    tileImages.push(urls[i]);
                    const tile = await imageToDataUrl(urls[i]);
                    image = await overlayTile(image, tile, i);
                }
            }
            await sendRecaptchaRequest({question: promptText, image: image});
        }
    }

    /** Draws one 100x100 tile at its (row, col) position on a copy of the grid image. */
    function overlayTile(baseDataUrl, tileDataUrl, index) {
        return new Promise((resolve, reject) => {
            const base = new Image();
            base.src = baseDataUrl;

            base.onload = function () {
                const canvas = document.createElement('canvas');
                canvas.width = base.width;
                canvas.height = base.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(base, 0, 0, gridSize * 100, gridSize * 100);

                const tile = new Image();
                tile.src = tileDataUrl;

                tile.onload = function () {
                    const col = index % gridSize;
                    const row = Math.floor(index / gridSize);
                    ctx.drawImage(tile, col * 100, row * 100, 100, 100);
                    resolve(canvas.toDataURL('image/png'));
                };
                tile.onerror = err => reject(err);
            };
            base.onerror = err => reject(err);
        });
    }

    /** Sends the base64 challenge image to the extension backend (API.grid). */
    async function sendRecaptchaRequest(challenge) {
        const params = {
            method: 'base64',
            recaptcha: 1,
            body: challenge.image.slice(challenge.image.indexOf(';base64,') + 8),
            textinstructions: challenge.question,
            recaptcharows: gridSize,
            recaptchacols: gridSize,
            img_type: 'recaptcha',
            previousID: lastCaptchaId
        };

        console.log('send params', params);
        console.time(TIMER_LABEL);
        port.postMessage({command: 'recaptcha', params: params});
    }

    /** Splits the solver answer into stripped integers ("1, 4, 7" -> ['1','4','7']). */
    function extractNumbers(text) {
        const re = /(\d+)/gm;
        let match;
        const numbers = [];

        while ((match = re.exec(text)) !== null) {
            // Guard against zero-length matches (only possible with an empty \d+ match).
            if (match.index === re.lastIndex) re.lastIndex++;
            if (match[1]) numbers.push(match[1]);
        }

        return numbers;
    }

    async function onSolverResponse(response) {
        console.log('response', response);
        console.timeEnd(TIMER_LABEL);

        let numbers = [];
        if (response && response.code) numbers = extractNumbers(response.code);

        if (!numbers.length) {
            await clickVerifyButton();
            return;
        }

        lastCaptchaId = response.captchaId;

        let tiles = Array.from(document.querySelectorAll('.rc-imageselect-tile'));
        for (let i = 0; i < numbers.length; i++) {
            tiles[numbers[i] - 1].click();
            await delay(100);
        }

        await clickVerifyButton();
    }

    /**
     * Clicks "verify" (unless the 3x3 grid is still empty), then performs a realistic
     * move+click on the verify button and refreshes the stored prompt.
     */
    async function clickVerifyButton() {
        let shouldClick = true;

        if (gridSize === 3 && clickedTilesCount === 0) {
            shouldClick = await noTilesSelected();
        }

        if (shouldClick) {
            let verifyButton = document.querySelector('#recaptcha-verify-button');
            if (verifyButton != null) {
                verifyButton.click();
                lastClickedTile = null;
                lastCaptchaId = null;
                solvedReported = true;
            }

            tileImages = [];
            await moveAndClickElements([document.querySelector('#recaptcha-verify-button')], lastClickedTile);
            question = getQuestion();
        }
    }

    // ---------------------------------------------------------------- synthetic mouse

    function randRange(min, max) {
        // NOTE: inclusive of `max` (and therefore able to return out-of-range indexes).
        const range = max - min + 1;
        return Math.floor(Math.random() * range + min);
    }

    function delay(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    /** Absolute page coordinates of an element's top-left corner, with +-5px jitter. */
    function elementCenter(element) {
        let rect;
        if (element != null) rect = element.getBoundingClientRect();

        if (!rect) return {x: 0, y: 0};

        return {
            x: rect.left + window.scrollX - document.documentElement.clientLeft + randRange(-5, 5),
            y: rect.top + window.scrollY - document.documentElement.clientTop + randRange(-5, 5)
        };
    }

    function cubicBezier(t, p0, p1, p2, p3) {
        const [x0, y0] = p0;
        const [x3, y3] = p3;
        const [x1, y1] = p1;
        const [x2, y2] = p2;

        const x = x0 * Math.pow(1 - t, 3)
            + 3 * x1 * t * Math.pow(1 - t, 2)
            + 3 * x2 * t * t * (1 - t)
            + x3 * Math.pow(t, 3);
        const y = y0 * Math.pow(1 - t, 3)
            + 3 * y1 * t * Math.pow(1 - t, 2)
            + 3 * y2 * Math.pow(t, 2) * (1 - t)
            + y3 * Math.pow(t, 3);

        return [x, y];
    }

    /** 30 sample points along a slightly randomised cubic bezier from -> to. */
    function bezierPoints(from, to, count = 30) {
        let offsets = [];
        let acc = 0;
        let step = 1;

        for (let i = 0; i < count; ++i) {
            offsets.push(acc);

            if (i < count / 10) step += randRange(60, 100);
            else if (i >= count * 9 / 10) {
                step -= randRange(60, 100);
                step = Math.max(20, step);
            }

            acc += step;
        }

        let points = [];
        let start = [from.x, from.y];
        let control1 = [(from.x + to.x) / 2 + randRange(30, 100), (from.y + to.y) / 2 + randRange(30, 100)];
        let control2 = [(from.x + to.x) / 2 + randRange(30, 100), (from.y + to.y) / 2 + randRange(30, 100)];
        let end = [to.x, to.y];

        for (let offset of offsets) {
            let [x, y] = cubicBezier(offset / acc, start, control1, control2, end);
            points.push({x: x, y: y});
        }

        return points;
    }

    /** Dispatches mousemove events along the bezier path. */
    function moveMouseAlong(from, to) {
        let points = bezierPoints(from, to, randRange(10, 20));

        for (let i = 0; i < points.length; i++) {
            document.body.dispatchEvent(new MouseEvent('mousemove', {
                bubbles: true,
                clientX: points[i].x,
                clientY: points[i].y
            }));
        }
    }

    function mouseDown(point) {
        document.body.dispatchEvent(new MouseEvent('mousedown', {
            bubbles: true,
            clientX: point.x,
            clientY: point.y
        }));
    }

    function mouseUp(point) {
        document.body.dispatchEvent(new MouseEvent('mouseup', {
            bubbles: true,
            clientX: point.x,
            clientY: point.y
        }));
    }

    async function mouseClickAt(from, to) {
        moveMouseAlong(from, to);
        await delay(randRange(50, 100));
        mouseDown(to);
        await delay(randRange(50, 100));
        mouseUp(to);
    }

    /** Hidden-click helper: dispatch a click at a point via elementFromPoint (unused). */
    function dispatchSyntheticClick(point) {
        const event = document.createEvent('MouseEvent');
        const target = document.elementFromPoint(point.x, point.y);

        event.initMouseEvent('click', true, true, window, null, point.x, point.y,
            0, 0, false, false, false, false, 0, null);
        target.dispatchEvent(event);
    }

    /** Builds [start, ...element centres] for a mouse path. */
    function buildPointPath(elements, useLargeStart, startFrom) {
        const points = [];

        if (startFrom) points.push(elementCenter(startFrom));
        else points.push({
            x: useLargeStart ? randRange(420, 530) : randRange(10, 100),
            y: useLargeStart ? randRange(200, 300) : randRange(5, 200)
        });

        for (let i = 0; i < elements.length; i++) {
            points.push(elementCenter(elements[i]));
        }

        return points;
    }

    async function moveThroughPoints(points) {
        for (let i = 0; i < points.length - 1; i++) {
            await mouseClickAt(points[i], points[i + 1]);
        }
    }

    async function moveAndClickElements(elements, startFrom = null) {
        let points = buildPointPath(elements, false, startFrom);
        await moveThroughPoints(points);
    }

    /**
     * Unused in this build: converts a solver answer made of {x, y} tile offsets into
     * absolute page coordinates, anchored at the grid element.
     */
    function tileCoordsFromElement(element, offsets, startFrom = null) {
        const points = [];

        if (startFrom) points.push(elementCenter(startFrom));
        else points.push({x: randRange(420, 530), y: randRange(200, 300)});

        const origin = elementCenter(element);
        for (let i = 0; i < offsets.length; i++) {
            const offset = offsets[i];
            points.push({x: origin.x + offset.x * 1, y: origin.y + offset.y * 1});
        }

        return points;
    }

    /** Loads an image and returns it as a data: URL (screenshot of the grid). */
    function imageToDataUrl(url) {
        return new Promise((resolve, reject) => {
            let img = new Image();
            img.src = url;
            img.setAttribute('crossOrigin', 'anonymous');

            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                canvas.getContext('2d').drawImage(img, 0, 0, img.width, img.height);
                resolve(canvas.toDataURL());
            };
            img.onerror = err => reject(err);
        });
    }

    /**
     * Unused in this build: handles solver responses that carry click coordinates
     * (response.code = [{x, y}, ...]) instead of numbering the tiles.
     */
    async function onCoordsResponse(response) {
        let code = response && response.code;
        if (!code) return;

        console.log('coords', code);
        let target = document.querySelector('.rc-imageselect-target');
        const absoluteCoords = tileCoordsFromElement(target, code);
        console.log('absoluteCoords', absoluteCoords);

        await moveThroughPoints(absoluteCoords);
        await delay(1500);
        await clickVerifyButton();
    }

    /** Unused in this build: move then dispatch a synthetic click (no mousedown/up). */
    async function mouseClickViaEvent(from, to) {
        moveMouseAlong(from, to);
        await delay(randRange(50, 100));
        dispatchSyntheticClick(to);
    }

    start();

})();
