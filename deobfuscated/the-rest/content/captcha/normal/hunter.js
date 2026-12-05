/**
 * Image ("normal") CAPTCHA hunter.
 *
 * Deobfuscated from upstream-3.7.2/content/captcha/normal/hunter.js.
 *
 * Unlike the widget-API captchas, an image CAPTCHA has no JS widget to hook, so
 * the user marks the image and the answer input once per host via the context
 * menu; those XPaths are stored in settings.normalSources. Every 2 s the hunter
 * checks the current host against that list, reads the image, and registers the
 * widget with the framework.
 */
let normalHunterInterval = setInterval(function () {
        Config.getAll().then((config) => {
                let currentHost = new URL(location.href).host,
                    matchedSource = null;

                config.normalSources.forEach((source) => {
                    source.host == currentHost &&
                        source.image.length &&
                        source.input.length &&
                        getElementByXpath(source.image) &&
                        getElementByXpath(source.input) &&
                        (matchedSource = source);
                });

                if (!matchedSource) return;
                if (window.isCaptchaWidgetRegistered('normal', 0)) return;

                getNormalCaptchaWidgetInfo(matchedSource, function (widgetInfo) {
                    registerCaptchaWidget(widgetInfo);
                });
            })
            .catch((error) => {
                clearInterval(normalHunterInterval);
            });
    }, 2000),

    getElementByXpath = function (xpath) {
        return document.evaluate(
            xpath,
            document,
            null,
            XPathResult.FIRST_ORDERED_NODE_TYPE,
            null
        ).singleNodeValue;
    },

    getNormalCaptchaWidgetInfo = function (source, onWidgetInfo) {
        let imageElement = getElementByXpath(source.image),
            inputElement = getElementByXpath(source.input),
            formElement = inputElement.closest('form');

        // Guard against the 2 s timer racing itself while an image is being read.
        if (imageElement.getAttribute('image-reader') == 'in-progress') return;
        imageElement.setAttribute('image-reader', 'in-progress');

        ImageReader.getBase64(imageElement, function (base64) {
            if (!imageElement.id) imageElement.id = 'normal-captcha-' + Date.now();
            if (!inputElement.id) inputElement.id = 'normal-captcha-answer-' + Date.now();
            if (formElement && !formElement.id) {
                formElement.id = 'normal-captcha-container-' + Date.now();
            }

            onWidgetInfo({
                captchaType: 'normal',
                widgetId: 0,
                imageId: imageElement.id,
                inputId: inputElement.id,
                containerId: formElement ? formElement.id : undefined,
                base64: base64,
            });
        });
    };

const ImageReader = {
    getBase64: function (imageElement, onBase64) {
        if (imageElement.src.indexOf('data:image/') == -1) {
            // Same-origin images read fine through a canvas; cross-origin ones
            // throw a SecurityError on toDataURL and must go through the
            // extension's own frame instead.
            try {
                this.getBase64ViaCanvas(imageElement, onBase64);
            } catch (error) {
                this.getBase64FromTaintedImage(imageElement, onBase64);
            }
        } else {
            this.getBase64FromSrc(imageElement, onBase64);
        }
    },

    getBase64FromSrc: function (imageElement, onBase64) {
        let dataUri = decodeURI(imageElement.src).replace(/\s+/g, '');
        onBase64(this.removeDataPrefix(dataUri));
    },

    getBase64ViaCanvas: function (imageElement, onBase64) {
        let canvas = document.createElement('canvas');
        canvas.width = imageElement.naturalWidth;
        canvas.height = imageElement.naturalHeight;
        let context = canvas.getContext('2d');
        context.drawImage(
            imageElement,
            0,
            0,
            imageElement.naturalWidth,
            imageElement.naturalHeight
        );
        let dataUri = canvas.toDataURL('image/png');
        onBase64(this.removeDataPrefix(dataUri));
    },

    // Ask the background page to load the image in its own (privileged) frame
    // and publish the bytes via chrome.storage.local.
    getBase64FromTaintedImage: function (imageElement, onBase64) {
        chrome.runtime.sendMessage(
            {
                command: 'loadTaintedImageInBackgroundFrame',
                img_src: imageElement.src,
            },
            function (response) {
                // No listener answered (or the background has no DOM, e.g. an
                // MV3 service worker): fall back to a 1x1 iframe in this page.
                if (response === undefined) {
                    let iframe = document.createElement('iframe');
                    iframe.src = imageElement.src;
                    iframe.width = '1px';
                    iframe.height = '1px';
                    iframe.name = imageElement.src;
                    document.body.appendChild(iframe);
                }
            }
        );

        let pollTimer = setInterval(function () {
            chrome.storage.local.get('taintedImageBase64', function (result) {
                if (result.taintedImageBase64) {
                    onBase64(result.taintedImageBase64);
                    clearInterval(pollTimer);
                    chrome.storage.local.remove('taintedImageBase64');
                }
            });
        }, 200);
    },

    removeDataPrefix: function (dataUri) {
        return dataUri.replace(/^data:image\/(png|jpg|jpeg|pjpeg|gif|bmp|pict|tiff);base64,/i, '');
    },
};

// Runs inside the 1x1 background/hidden frame: read the single <img> there and
// stash its base64 where the content script's poller will find it.
$(document).ready(function () {
    if (
        window.top != window.self &&
        document.body &&
        document.body.children.length == 1 &&
        document.getElementsByTagName('img').length == 1
    ) {
        let imageElement = document.getElementsByTagName('img')[0];
        if (imageElement.src != window.location.href) return;

        let readImage = function () {
            ImageReader.getBase64(this, (base64) => {
                chrome.storage.local.set({ taintedImageBase64: base64 });
            });
        };

        imageElement.complete
            ? readImage.call(imageElement)
            : (imageElement.onload = readImage);
    }
});
