/**
 * script.js — content-side engine.
 *
 * Responsibilities:
 *   1. Inject the page-world discovery modules (interceptors/hunters + the page-world copies of
 *      core_helpers.js and communication_helpers.js) as <script src> tags.
 *   2. Watch <captcha-widget> elements in <head> (published by those modules), build the solver
 *      button for each new widget, place it, and tell the background page about the captcha.
 *   3. Drive the button through ready -> solving -> solved/error and run the post-solve actions
 *      (token callback, form auto-submit, retry on error).
 *   4. Answer DOM messages from page-world code (getConfig / solve / getRecaptchaV3InterceptorInfo)
 *      and the context-menu command from the background page.
 *
 * The page world and the extension world cannot see each other's globals, so <captcha-widget>,
 * <solver-ext-message> and the two helper <textarea>s in the DOM are the wire between them.
 */

// ---------------------------------------------------------------------------------------------
// 1. Page-world script injection
// ---------------------------------------------------------------------------------------------

Config.getAll().then(function (config) {
    const isBlocked = isBlockDomain(config.blackListDomain);

    // Each entry is [path, enabled]; a single-element entry is always injected.
    let scripts = [
        ['content/core_helpers.js'],
        ['content/communication_helpers.js'],
    ];

    if (config.isPluginEnabled) {
        scripts = [
            ...scripts,
            ['content/captcha/geetest/interceptor.js', config.enabledForGeetest && !isBlocked],
            ['content/captcha/geetest_v4/interceptor.js', config.enabledForGeetest_v4 && !isBlocked],
            ['content/captcha/keycaptcha/hunter.js', !isBlocked],
            ['content/captcha/recaptcha/hunter.js',
                config.enabledForRecaptchaV2 && config.recaptchaV2Type === 'token' && !isBlocked],
            ['content/captcha/recaptcha/interceptor.js',
                (config.enabledForRecaptchaV2 || config.enabledForInvisibleRecaptchaV2 || config.enabledForRecaptchaV3) && !isBlocked],
            ['content/captcha/recaptcha_audio/hunter.js',
                config.isPluginEnabled && config.enabledForRecaptchaAudio && !isBlocked],
            ['content/captcha/arkoselabs/interceptor.js', config.enabledForArkoselabs && !isBlocked],
            ['content/captcha/arkoselabs/hunter.js', !isBlocked],
            ['content/captcha/lemin/interceptor.js', config.enabledForLemin && !isBlocked],
            ['content/captcha/yandex/interceptor.js', config.enabledForYandex && !isBlocked],
            ['content/captcha/amazon_waf/interceptor.js', config.enabledForAmazonWaf && !isBlocked],
            ['content/captcha/turnstile/hunter.js', !isBlocked],
            ['content/captcha/turnstile/interceptor.js', config.enabledForTurnstile && !isBlocked],
            ['content/captcha/mt_captcha/interceptor.js',
                config.isPluginEnabled && config.enabledForMTCaptcha && !isBlocked],
        ];
    }

    scripts.forEach(entry => {
        if (entry.length > 1 && !entry[1]) return;

        let scriptElement = document.createElement('script');
        scriptElement.src = chrome.runtime.getURL(entry[0]);
        (document.head || document.documentElement).prepend(scriptElement);
    });
});

// ---------------------------------------------------------------------------------------------
// 2. Processor registry — each content/captcha/<type>/processor.js registers itself here.
// ---------------------------------------------------------------------------------------------

var CaptchaProcessors = {
    list: {},

    register: function (processor) {
        this.list[processor.captchaType] = processor;
    },

    get: function (captchaType) {
        return this.list[captchaType];
    },
};

// ---------------------------------------------------------------------------------------------
// 3. Widget discovery loop (2 s)
// ---------------------------------------------------------------------------------------------

let CAPTCHA_WIDGETS_LOOP = setInterval(function () {
    Config.getAll().then(config => {
        if (!config.isPluginEnabled) return;
        if (config.apiKey === null) return;
        if (isBlockDomain(config.blackListDomain)) return;

        $('head').find('captcha-widget').each(function () {
            let $widget = $(this);
            let widgetInfo = prepareWidgetInfo($widget[0].dataset);

            // A discovery module called resetCaptchaWidget(): drop the stale button and force
            // this widget to be processed again on the next tick.
            if (widgetInfo.reset) {
                getSolverButton(widgetInfo.captchaType, widgetInfo.widgetId).remove();
                $widget.removeAttr('data-loaded');
                $widget.removeAttr('data-reset');
            }

            if (widgetInfo.loaded) return;

            let processor = CaptchaProcessors.get(widgetInfo.captchaType);

            if (processor.canBeProcessed(widgetInfo, config)) {
                let $button = createSolverButton(widgetInfo.captchaType, widgetInfo.widgetId, config);

                if (config.buttonPosition === 'fixed') {
                    $('body').append($button);
                } else {
                    processor.attachButton(widgetInfo, config, $button);
                }

                if (typeof processor.clickButton === 'function') {
                    processor.clickButton(widgetInfo, config, $button); // auto-solve
                }

                $widget[0].dataset.loaded = true; // set before the calls below, so a throw here
                                                  // leaves the widget marked as processed

                const mappedParams = Config.mapParams(
                    processor.getParams(widgetInfo, config),
                    widgetInfo.captchaType
                );
                const paramsV2 = processor.getParamsV2(widgetInfo, config);
                const captchaName = processor.getName(widgetInfo, config);

                // The trailing '*' is ignored by Port.postMessage (it takes one argument).
                background.postMessage({
                    name: 'update',
                    command: '2captcha-devtools',
                    data: {
                        captchaType: widgetInfo.captchaType,
                        captchaName: captchaName,
                        params: {
                            key: config.apiKey,
                            method: widgetInfo.captchaType,
                            ...mappedParams,
                            json: 1,
                        },
                        params_v2: {
                            clientKey: config.apiKey,
                            task: paramsV2,
                        },
                    },
                }, '*');
            }
        });
    });
}, 2000);

// ---------------------------------------------------------------------------------------------
// 4. Background port
// ---------------------------------------------------------------------------------------------

var background = chrome.runtime.connect({ name: 'content' });

background.onMessage.addListener(function (message) {
    if (message.action !== 'solve') return;

    // Late answer to a page-world sndMsgSlvr('solve') call: write it back into the DOM.
    if (message.request.messageId) {
        return respondToWebPageMessage(message);
    }

    let $button = getSolverButton(message.request.captchaType, message.request.widgetId);

    if (message.error === undefined) {
        changeSolverButtonState($button, 'solved', chrome.i18n.getMessage('solved'));
        doActionsOnSuccess(message);
    } else {
        changeSolverButtonState($button, 'error', message.error);
        tryAgain($button);
    }
});

background.onDisconnect.addListener(function () {
    clearInterval(CAPTCHA_WIDGETS_LOOP);
});

// ---------------------------------------------------------------------------------------------
// 5. Post-solve actions
// ---------------------------------------------------------------------------------------------

function doActionsOnSuccess(message) {
    let widgetInfo = getWidgetInfo(message.request.captchaType, message.request.widgetId);
    let processor = CaptchaProcessors.get(message.request.captchaType);

    Config.getAll().then(config => {
        processor.onSolved(widgetInfo, message.response.code, config);

        // Page-side success callback: hand the function name to the page world via the DOM.
        let callback = processor.getCallback(widgetInfo);

        if (callback) {
            let callbackTrigger = document.createElement('textarea');

            callbackTrigger.id = 'twcpt-callback-trigger';
            callbackTrigger.setAttribute('data-function', callback);
            callbackTrigger.value = message.response.code;
            document.body.appendChild(callbackTrigger);
        }

        if (config.autoSubmitForms === true) {
            let submitDelay = parseInt(config.submitFormsDelay) * 1000;

            setTimeout(function () {
                if (!executeAutoSubmitRule(config.autoSubmitRules)) {
                    processor.getForm(widgetInfo).submit();
                }
            }, submitDelay);
        }
    });
}

function isBlockDomain(blackListDomain) {
    const patterns = blackListDomain.split('\n') || [];

    for (let i = 0; i < patterns.length; i++) {
        if (patterns[i]) {
            const pattern = new RegExp(patterns[i], 'i');

            if (pattern.test(location.href)) return true;
        }
    }

    return false;
}

// Queues the user's auto-submit script for the page world (see communication_helpers.js) when
// the current URL matches a rule. Returns true when a rule matched.
function executeAutoSubmitRule(rules) {
    for (let i = 0; i < rules.length; i++) {
        let urlPattern = new RegExp(rules[i].url_pattern);

        if (urlPattern.test(location.href)) {
            let codeTrigger = document.createElement('textarea');

            codeTrigger.id = 'twcpt-autosubmit-code';
            codeTrigger.value = rules[i].code;
            document.body.appendChild(codeTrigger);

            return true;
        }
    }

    return false;
}

// Dead code kept from upstream: never called.
function executeAutoSubmitRuleCode(code) {}

function tryAgain($button) {
    Config.getAll().then(config => {
        // Throws if the button is gone (widget removed / page replaced) — the rejection is
        // unhandled, so an error state with a missing button produces a console error only.
        let errorCount = parseInt($button[0].dataset.countErrors || 0);

        if (config.repeatOnErrorTimes >= errorCount) {
            setTimeout(function () {
                $button.click();
            }, config.repeatOnErrorDelay * 1000);
        }
    });
}

function attachProxyParams(params, config) {
    if (!config.useProxy) return;

    let proxyUri = config.proxy.trim();

    if (!proxyUri.length) return;

    params.proxy = { type: config.proxytype, uri: proxyUri };
}

// ---------------------------------------------------------------------------------------------
// 6. Solver button
// ---------------------------------------------------------------------------------------------

function createSolverButton(captchaType, widgetId, config) {
    let $button = $(
        '\n        <div class="captcha-solver captcha-solver_' + config.buttonPosition +
        '" data-state="ready" data-captcha-type="' + captchaType +
        '" data-widget-id="' + widgetId +
        '">\n            <div class="captcha-solver-image">' +
        '\n                <img src="' + chrome.runtime.getURL('assets/images/icon_32.png') + '">' +
        '\n            </div>\n            <div class="captcha-solver-info">' +
        chrome.i18n.getMessage('solveWith2Captcha') +
        '</div>\n        </div>\n    '
    );

    $button.click(function () {
        // Clicking is only meaningful in ready/error; solving/solved ignore it.
        if (!['ready', 'error'].includes($button.attr('data-state'))) return;

        // One-shot widgets (disposable) refuse a second attempt after a failure.
        if ($button[0].dataset.countErrors && $button[0].dataset.disposable) {
            return changeSolverButtonState($button, 'error', 'EXPIRED');
        }

        changeSolverButtonState($button, 'solving', chrome.i18n.getMessage('solving'));

        let widgetInfo = getWidgetInfo(captchaType, widgetId);

        Config.getAll().then(function (config) {
            let params = CaptchaProcessors.get(captchaType).getParams(widgetInfo, config);

            attachProxyParams(params, config);

            background.postMessage({
                action: 'solve',
                captchaType: captchaType,
                widgetId: widgetId,
                params: params,
            });
        });
    });

    return $button;
}

function changeSolverButtonState($button, state, text) {
    $button.attr('data-state', state);
    $button.find('.captcha-solver-info').text(text);

    if (state === 'error') {
        $button[0].dataset.countErrors = parseInt($button[0].dataset.countErrors || 0) + 1;
    }
}

function getSolverButton(captchaType, widgetId) {
    return $('.captcha-solver[data-captcha-type=' + captchaType + '][data-widget-id=' + widgetId + ']');
}

// ---------------------------------------------------------------------------------------------
// 7. Widget info helpers
// ---------------------------------------------------------------------------------------------

function getWidgetInfo(captchaType, widgetId) {
    let $widget = $('head').find(
        'captcha-widget[data-captcha-type=' + captchaType + '][data-widget-id=' + widgetId + ']'
    );

    if (!$widget.length) return null;

    return prepareWidgetInfo($widget[0].dataset);
}

// DOMStringMap -> plain object, with the three literals that the dataset protocol uses.
function prepareWidgetInfo(dataset) {
    let info = {};

    for (let key in dataset) {
        info[key] = dataset[key];

        if (info[key] === 'null') info[key] = null;
        if (info[key] === 'false') info[key] = false;
        if (info[key] === 'true') info[key] = true;
    }

    return info;
}

// ---------------------------------------------------------------------------------------------
// 8. DOM message channel (page world -> content world), 200 ms poll
// ---------------------------------------------------------------------------------------------

let webPageMsgInterval = setInterval(function () {
    $('body > solver-ext-messages').children().each(function () {
        let messageElement = $(this)[0];

        if (messageElement.dataset.received) return;

        // Marked before dispatch: a malformed payload is never retried.
        messageElement.dataset.received = true;

        if (messageElement.dataset.action === 'getConfig') {
            Config.getAll()
                .then(config => {
                    setWebPageMessageResponse(messageElement, config);
                })
                .catch(error => {
                    setWebPageMessageResponse(messageElement, { error: error.message });
                });
        } else if (messageElement.dataset.action === 'solve') {
            let payload = JSON.parse(decodeURIComponent(messageElement.dataset.data));

            background.postMessage({
                action: 'solve',
                captchaType: payload.captchaType,
                widgetId: payload.widgetId,
                params: payload.params,
                messageId: messageElement.dataset.messageId,
            });
        } else if (messageElement.dataset.action === 'getRecaptchaV3InterceptorInfo') {
            setWebPageMessageResponse(messageElement, {
                extId: chrome.runtime.id,
                i18n: {
                    solving: chrome.i18n.getMessage('solving'),
                    solved: chrome.i18n.getMessage('solved'),
                },
            });
        } else {
            setWebPageMessageResponse(messageElement, { error: 'unknown_action' });
        }
    });
}, 200);

// Answer to a 'solve' that came in over the DOM channel; the page-world caller polls the node.
function respondToWebPageMessage(message) {
    let $messageElement = $(
        'body > solver-ext-messages > solver-ext-message[data-message-id=' +
        message.request.messageId + ']'
    );

    if (!$messageElement.length) return;

    if (message.error) {
        setWebPageMessageResponse($messageElement[0], { error: message.error });
    } else {
        setWebPageMessageResponse($messageElement[0], { response: message.response.code });
    }
}

function setWebPageMessageResponse(element, response) {
    element.dataset.response = encodeURIComponent(JSON.stringify(response));
}

// ---------------------------------------------------------------------------------------------
// 9. Context-menu helper ("Mark as captcha source" / "Put captcha answer here")
// ---------------------------------------------------------------------------------------------

let contextMenuEl = null;

document.addEventListener('contextmenu', function (event) {
    contextMenuEl = event.target;
}, true);

chrome.runtime.onMessage.addListener(function (request, sender, sendResponse) {
    if (request.command == 'getContextMenuEl') {
        sendResponse({ xpath: getXPath(contextMenuEl) });

        if (request.element == 'input') {
            $('.twcpt-toast .close').click();
        } else if (request.showManual) {
            showToast(chrome.i18n.getMessage('normalManual'));
        }
    }
});

function showToast(message) {
    if (!$('body > .twcpt-toast-container').length) {
        $('body').append('<div class="twcpt-toast-container"></div>');
    }

    let $toast = $(
        '\n        <div class="twcpt-toast">\n            <img src="' +
        chrome.runtime.getURL('assets/images/logo.svg') +
        '" class="twcpt-toast-logo">\n            <button type="button" class="close">&times;</button>' +
        '\n            <div class="twcpt-toast-message">' + message +
        '</div>\n        </div>\n    '
    ).appendTo('.twcpt-toast-container');

    setTimeout(function () {
        $toast.addClass('visible');
    }, 50);

    $toast.find('button.close').click(function () {
        $toast.removeClass('visible');

        setTimeout(function () {
            $toast.remove();
        }, 300);
    });
}

// Builds an absolute XPath for the element the user right-clicked on.
function getXPath(element) {
    var part,
        parts = [],
        xpath = '',
        getNodeIndex = function (node) {
            var index = 1,
                sibling;

            if (node.nodeType == Node.ATTRIBUTE_NODE) return null;

            for (sibling = node.previousSibling; sibling; sibling = sibling.previousSibling) {
                if (sibling.nodeName == node.nodeName) ++index;
            }

            return index;
        };

    if (element instanceof Document) return '/';

    for (;
        element && !(element instanceof Document);
        element = element.nodeType == Node.ATTRIBUTE_NODE ? element.ownerElement : element.parentNode
    ) {
        part = parts[parts.length] = {};

        switch (element.nodeType) {
            case Node.TEXT_NODE:
                part.name = 'text()';
                break;
            case Node.ATTRIBUTE_NODE:
                part.name = '@' + element.nodeName;
                break;
            case Node.PROCESSING_INSTRUCTION_NODE:
                part.name = 'processing-instruction()';
                break;
            case Node.COMMENT_NODE:
                part.name = 'comment()';
                break;
            case Node.ELEMENT_NODE:
                part.name = element.nodeName;
                break;
        }

        part.position = getNodeIndex(element);
    }

    for (var i = parts.length - 1; i >= 0; i--) {
        part = parts[i];
        xpath += '/' + part.name;

        if (part.position != null) xpath += '[' + part.position + ']';
    }

    return xpath;
}
