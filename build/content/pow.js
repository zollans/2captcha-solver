/**
 * Proof-of-work captchas: ALTCHA, Prosopo (procaptcha), mCaptcha, Cap.
 *
 * These are not visual puzzles and they are not bought from 2captcha: the widget runs a hash loop in the page and
 * submits itself once it finds the nonce. The only thing a fresh page load waits for is the click that starts it, so
 * that click is made here — by the extension, before the agent ever looks at the page. Nothing is answered, typed or
 * sent anywhere; if the widget is already solving, or already solved, it is left alone.
 *
 * FriendlyCaptcha (frc-captcha) is deliberately absent: it starts on its own, and a stray click can cancel it.
 */
(() => {
  const CLICKED = new WeakSet();
  const started = new WeakSet();

  // A click target per kind. ALTCHA keeps its checkbox in the light DOM on some builds and in an open shadow root on
  // others, so both are checked; the same goes for the widgets that render a start button.
  const SELECTORS = [
    'altcha-widget input[type="checkbox"]',
    'altcha-widget button',
    '.altcha-checkbox',
    '.altcha-widget input[type="checkbox"]',
    'mcaptcha-widget button',
    'mcaptcha-widget input[type="checkbox"]',
    'prosopo-widget button',
    'procaptcha-widget button',
    'cap-widget button',
    'cap-widget input[type="checkbox"]',
    '[data-captcha] button[type="button"]',
  ];
  const HOSTS = 'altcha-widget, mcaptcha-widget, prosopo-widget, procaptcha-widget, cap-widget';

  const candidates = () => {
    const found = [];
    for (const selector of SELECTORS) {
      try {
        found.push(...document.querySelectorAll(selector));
      } catch (error) {
        /* an invalid selector on an old browser: the next kind still runs */
      }
    }
    for (const host of document.querySelectorAll(HOSTS)) {
      const root = host.shadowRoot;
      if (!root) continue;
      found.push(...root.querySelectorAll('input[type="checkbox"], button'));
    }
    return found;
  };

  // A widget that has already begun (or finished) its work says so in its own state and must not be clicked again:
  // a second click on ALTCHA resets the challenge and starts the wait over.
  const busy = (node) => {
    const widget = node.closest('altcha-widget, mcaptcha-widget, prosopo-widget, procaptcha-widget, cap-widget')
      || (node.getRootNode && node.getRootNode().host);
    if (!widget) return false;
    if (widget.hasAttribute('data-state')) return true;
    if (widget.getAttribute('aria-busy') === 'true') return true;
    if (node.checked || node.getAttribute('aria-checked') === 'true') return true;
    return false;
  };

  const tick = () => {
    for (const node of candidates()) {
      if (CLICKED.has(node) || busy(node)) continue;
      CLICKED.add(node);
      try {
        node.click();
      } catch (error) {
        /* a widget that refuses a synthetic click will be solved by its own timer */
      }
    }
  };

  // New widgets are mounted after the first paint — SPA navigation, a challenge swapped in — so this keeps looking
  // while the page is open. It stops early once every widget on the page has been clicked.
  let idle = 0;
  const timer = setInterval(() => {
    const before = CLICKED;
    tick();
    idle = before === CLICKED ? idle + 1 : 0;
    if (idle > 20 && !document.querySelector(HOSTS)) clearInterval(timer);
  }, 700);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { started.add(document); tick(); }, { once: true });
  } else {
    tick();
  }
})();
