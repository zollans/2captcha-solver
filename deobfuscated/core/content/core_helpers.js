/**
 * core_helpers.js — widget registry (content-script side).
 *
 * Every discovery module (hunter/interceptor) publishes a captcha it has found by calling
 * registerCaptchaWidget({...}) with a flat dataset object. The widget is stored as a
 * <captcha-widget> child of a single <captcha-widgets> element inside <head>, so the
 * page-world copy of this file (script.js injects it as a page script) and the content-script
 * copy both see the same DOM nodes: the DOM is the only shared state between the two worlds.
 *
 * Dataset keys are written verbatim, so a key such as captchaType becomes data-captcha-type.
 */

// Resolved once, 200 ms after the script is evaluated (the <head> may not exist yet at
// document_start, so the wait plus the fallback below are both needed).
function initCoreHelpers() {
    let widgetsContainer = document.querySelector('head > captcha-widgets');

    if (!widgetsContainer) {
        widgetsContainer = document.createElement('captcha-widgets');
        document.head.appendChild(widgetsContainer);
    }

    window.registerCaptchaWidget = function (widgetDataset) {
        let widgetElement = document.createElement('captcha-widget');

        for (let key in widgetDataset) {
            widgetElement.dataset[key] = widgetDataset[key];
        }

        widgetsContainer.appendChild(widgetElement);
    };

    window.isCaptchaWidgetRegistered = function (captchaType, widgetId) {
        let children = widgetsContainer.children;

        for (let i = 0; i < children.length; i++) {
            if (children[i].dataset.captchaType !== captchaType) continue;
            if (children[i].dataset.widgetId !== widgetId + '') continue;
            return true;
        }

        return false;
    };

    // Marks the widget for re-processing: the 2 s loop in script.js removes its solver button
    // and clears data-loaded, so a fresh button is built on the next tick.
    window.resetCaptchaWidget = function (captchaType, widgetId) {
        let children = widgetsContainer.children;

        for (let i = 0; i < children.length; i++) {
            let dataset = children[i].dataset;

            if (dataset.captchaType != captchaType) continue;
            if (dataset.widgetId != widgetId) continue;

            dataset.reset = true;
            break;
        }
    };

    window.getCaptchaWidgetButton = function (captchaType, widgetId) {
        return document.querySelector(
            ".captcha-solver[data-captcha-type='" + captchaType +
            "'][data-widget-id='" + widgetId + "']"
        );
    };
}

setTimeout(initCoreHelpers, 200);
