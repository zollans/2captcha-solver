/**
 * communication_helpers.js — DOM-based RPC between the page world and the extension world.
 *
 * The same file is loaded twice: as a content script (manifest content_scripts) and as a page
 * script (script.js injects it through a <script src>). Both copies talk through DOM nodes that
 * the two worlds share:
 *
 *   page world  --<solver-ext-message data-action=... >-->  content world  (script.js, 200 ms poll)
 *   page world  <--       data-response="<uri-encoded json>" -- content world
 *
 * Two more element-based channels are serviced here, both polled every second:
 *   <textarea id="twcpt-callback-trigger" data-function="...">  -> window[fn](value)
 *   <textarea id="twcpt-autosubmit-code">                       -> tiny JSON-lines interpreter
 */

window.sndMsgSlvr = function (action, data) {
    return new Promise(function (resolve, reject) {
        // One shared container; hidden because it is pure transport.
        let messagesContainer = document.querySelector('body > solver-ext-messages');

        if (!messagesContainer) {
            messagesContainer = document.createElement('solver-ext-messages');
            messagesContainer.style.display = 'none';
            document.body.appendChild(messagesContainer);
        }

        let messageElement = document.createElement('solver-ext-message');

        messageElement.dataset.action = action;
        messageElement.dataset.messageId = Date.now();

        if (data) {
            messageElement.dataset.data = encodeURIComponent(JSON.stringify(data));
        }

        messagesContainer.appendChild(messageElement);

        // The responder writes data-response on the very same node when it is done.
        let responsePoll = setInterval(function () {
            if (messageElement.dataset.response) {
                try {
                    let response = JSON.parse(decodeURIComponent(messageElement.dataset.response));

                    response.error ? reject(new Error(response.error)) : resolve(response);
                } catch (e) {
                    reject(new Error('Cannot parse message response'));
                }

                // clearTimeout (not clearInterval) is what the original shipped with; both
                // share one id space in browsers, so the interval is cancelled either way.
                clearTimeout(responsePoll);
                messageElement.remove();

                if (!messagesContainer.childNodes.length) {
                    messagesContainer.remove();
                }
            }
        }, 200);
    });
};

// Page world -> content world callback channel: script.js (content world) creates this textarea
// with the name of a page-world function to invoke and the solved token as its value.
setInterval(function () {
    let triggerElement = document.querySelector('textarea[id=twcpt-callback-trigger]');

    if (triggerElement) {
        let functionName = triggerElement.getAttribute('data-function');
        let value = triggerElement.value;

        triggerElement.remove();
        window[functionName](value);
    }
}, 1000);

// Auto-submit rules: script.js (content world) drops the configured code here; this world runs
// it because only it can touch the page's own JS objects.
setInterval(function () {
    let codeElement = document.querySelector('textarea[id=twcpt-autosubmit-code]');

    if (codeElement) {
        let instructions = codeElement.value.trim().split('\n');

        codeElement.remove();

        let context = null;

        for (let i = 0; i < instructions.length; i++) {
            let instruction = JSON.parse(instructions[i]);

            if (instruction.type === 'source') {
                if (instruction.value === 'window') context = window;
                if (instruction.value === 'document') context = document;
            } else if (instruction.type === 'property') {
                context = context[instruction.value];
            } else if (instruction.type === 'method') {
                // Only 'method' calls; the trailing return value is discarded (side effects only).
                context = instruction.args && instruction.args.length
                    ? context[instruction.value](...instruction.args)
                    : context[instruction.value]();
            } else if (instruction.type === 'index') {
                context = context[instruction.value];
            }
        }
    }
}, 1000);
