// Equivalence check: run the shipped (obfuscated) processor and the readable reconstruction in
// identical mocked environments, then compare (a) every observed DOM/chrome operation and
// (b) the returned values. Catches selector typos, reordered writes, changed message names.
// Usage: node verify-equivalence.js
// Compares each shipped processor against its readable reconstruction by running both in identical
// mocked environments and diffing the observed DOM/chrome operations and return values.
const fs = require('fs');
const vm = require('vm');
const util = require('util');

const path = require('path');
// This file lives in deobfuscated/geetest-mtcaptcha-lemin-keycaptcha/.
const DEOB = process.env.DEOB || __dirname;
const ROOT = path.resolve(__dirname, '..', '..');
const CASES = {
  geetest: {
    dir: 'geetest',
    widgetInfo: {
      captchaType: 'geetest',
      widgetId: 'gt-1',
      containerId: 'geetest-holder',
      gt: 'gt-1',
      challenge: 'challenge-1',
      apiServer: 'api.geetest.com',
    },
    solution: { geetest_challenge: 'CH', geetest_validate: 'VA', geetest_seccode: 'SC|jordan' },
  },
  geetest_v4: {
    dir: 'geetest_v4',
    widgetInfo: { captchaType: 'geetest_v4', widgetId: 'cid-4', captchaId: 'cid-4' },
    solution: {
      captcha_id: 'cid-4',
      lot_number: 'LOT',
      pass_token: 'PASS',
      gen_time: '1700000000',
      captcha_output: 'OUT',
    },
  },
  mt_captcha: {
    dir: 'mt_captcha',
    widgetInfo: { captchaType: 'mt_captcha', widgetId: 1, sitekey: 'MT-SITEKEY' },
    solution: 'MT-ANSWER-TOKEN',
  },
  lemin: {
    dir: 'lemin',
    widgetInfo: {
      captchaType: 'lemin',
      widgetId: 'lemin-cid',
      captchaId: 'lemin-cid',
      divId: 'lemin-div',
      apiServer: 'https://api.leminnow.com',
    },
    solution: { challenge_id: 'LEM-CH', answer: 'LEM-ANS' },
  },
  keycaptcha: {
    dir: 'keycaptcha',
    widgetInfo: {
      captchaType: 'keycaptcha',
      widgetId: 0,
      containerId: 'div_for_keycaptcha',
      userId: 'USER-1',
      sessionId: 'SESS-1',
      webServerSign: 'SIGN-1',
      webServerSign2: 'SIGN-2',
      captchaFieldId: 'cap_field',
      submitButtonId: 'sub_btn',
    },
    solution: 'KEYCAPTCHA-ANSWER',
  },
};

const ser = (v) => {
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'number' || typeof v === 'boolean' || v === null) return String(v);
  if (v === undefined) return 'undefined';
  if (v !== null && typeof v === 'object') {
    try {
      const json = JSON.stringify(v);
      if (json && json !== '{}') return json;
    } catch (e) {
      /* Proxy / circular */
    }
  }
  return '<mock>';
};

// Proxy mock that records every get/set/call. `length` returns a real number so loops and
// `!x.length` guards take their "interesting" branch.
function mock(label, log, ctx) {
  const target = function () {};
  return new Proxy(target, {
    get(t, p) {
      if (p === 'length') {
        log.push(`get ${label}.length`);
        return ctx.lengthValue;
      }
      if (p === Symbol.toPrimitive) return () => ctx.lengthValue;
      if (p === 'then' || p === Symbol.iterator) return undefined;
      if (p === 'nodeType') return 1;
      log.push(`get ${label}.${String(p)}`);
      return mock(`${label}.${String(p)}`, log, ctx);
    },
    set(t, p, v) {
      log.push(`set ${label}.${String(p)} = ${ser(v)}`);
      return true;
    },
    has() {
      return false;
    },
    apply(t, self, args) {
      log.push(`call ${label}(${args.map(ser).join(', ')})`);
      const name = label.split('.').pop();
      if (name === 'attr') return 'https://example.com/some-script.js';
      if (name === 'eq') return mock(`${label}[${ser(args[0])}]`, log, ctx);
      return mock(`${label}()`, log, ctx);
    },
  });
}

function makeEnv(lengthValue) {
  const log = [];
  const ctx = { lengthValue };
  const $ = function (arg) {
    log.push(`call $(${ser(arg)})`);
    return mock('$()', log, ctx);
  };
  const iframe = {
    contentWindow: mock('iframe.contentWindow', log, ctx),
    querySelectorAll: (sel) => {
      log.push(`call iframe.querySelectorAll(${ser(sel)})`);
      return [];
    },
  };
  const verifiedToken = mock('input[name=mtcaptcha-verifiedtoken]', log, ctx);
  const document = {
    querySelector: (sel) => {
      log.push(`call document.querySelector(${ser(sel)})`);
      if (sel === 'input[name=mtcaptcha-verifiedtoken]') return verifiedToken;
      return mock(`document.querySelector(${ser(sel)})`, log, ctx);
    },
    querySelectorAll: (sel) => {
      log.push(`call document.querySelectorAll(${ser(sel)})`);
      if (sel === 'iframe') return [iframe];
      return [];
    },
    createElement: (tag) => {
      log.push(`call document.createElement(${ser(tag)})`);
      return mock(`document.createElement(${ser(tag)})`, log, ctx);
    },
    body: mock('document.body', log, ctx),
    head: mock('document.head', log, ctx),
  };
  return {
    log,
    globals: {
      $,
      document,
      chrome: mock('chrome', log, ctx),
      location: { href: 'https://example.com/some/page?x=1' },
    },
  };
}

function load(file) {
  let registered = null;
  const ctx = { CaptchaProcessors: { register: (o) => (registered = o) }, console };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: file });
  return { obj: registered, ctx };
}

const METHODS = [
  'canBeProcessed',
  'getName',
  'getParams',
  'getParamsV2',
  'getHelper',
  'attachButton',
  'clickButton',
  'onSolved',
  'getForm',
  'getCallback',
  'setToken',
  'removeScript',
];

function runOne(spec, method, lengthValue) {
  const env = makeEnv(lengthValue);
  Object.assign(spec.ctx, env.globals);
  const { obj } = spec;
  const extConfig = {
    enabledForGeetest: true,
    enabledForGeetest_v4: true,
    enabledForMTCaptcha: true,
    enabledForLemin: true,
    enabledForKeycaptcha: true,
    autoSolveGeetest: true,
    autoSolveGeetest_v4: true,
    autoSolveMTCaptcha: true,
    autoSolveLemin: true,
    autoSolveKeycaptcha: true,
    buttonPosition: 'fixed',
  };
  let ret, err = null;
  try {
    ret =
      method === 'setToken'
        ? obj.setToken(env.globals.document.querySelector('iframe'), 'TOKEN')
        : method === 'onSolved'
          ? obj.onSolved(spec.widgetInfo, spec.solution)
          : obj[method](spec.widgetInfo, extConfig, mock('button', env.log, env));
  } catch (e) {
    err = `${e.constructor.name}: ${e.message}`;
  }
  let retStr;
  try {
    retStr = ret === undefined ? 'undefined' : util.inspect(ret, { depth: 2, breakLength: 200 });
  } catch (e) {
    retStr = '<uninspectable>';
  }
  return { log: env.log, retStr, err };
}

let failures = 0;
for (const [name, c] of Object.entries(CASES)) {
  const original = { ...c, ...load(`${ROOT}/upstream-3.7.2/content/captcha/${c.dir}/processor.js`) };
  const mine = { ...c, ...load(`${DEOB}/content/captcha/${c.dir}/processor.js`) };

  const present = METHOD_NAMES(original.obj);
  const minePresent = METHOD_NAMES(mine.obj);
  if (present.join(',') !== minePresent.join(',')) {
    failures++;
    console.log(`FAIL ${name}: method set differs\n  orig: ${present}\n  mine: ${minePresent}`);
  }
  if (original.obj.captchaType !== mine.obj.captchaType) {
    failures++;
    console.log(`FAIL ${name}: captchaType ${original.obj.captchaType} vs ${mine.obj.captchaType}`);
  }

  for (const method of present.filter((m) => METHODS.includes(m))) {
    for (const lengthValue of [0, 1]) {
      const a = runOne(original, method, lengthValue);
      const b = runOne(mine, method, lengthValue);
      if (process.env.DEBUG_ONE === `${name}.${method}`) {
        console.log(`DEBUG ${name}.${method} len=${lengthValue} err=${a.err}`);
        console.log('  log:', JSON.stringify(a.log));
        console.log('  ret:', a.retStr);
      }
      const sameLog = a.log.join('|') === b.log.join('|');
      const sameRet = a.retStr === b.retStr;
      const sameErr = a.err === b.err;
      if (!sameLog || !sameRet || !sameErr) {
        failures++;
        console.log(`FAIL ${name}.${method} (length=${lengthValue})`);
        if (!sameErr) console.log(`  err orig=${a.err} mine=${b.err}`);
        if (!sameRet) console.log(`  ret orig=${a.retStr}\n      mine=${b.retStr}`);
        if (!sameLog) {
          const n = Math.max(a.log.length, b.log.length);
          for (let i = 0; i < n; i++) {
            if (a.log[i] !== b.log[i]) {
              console.log(`  first log diff at ${i}:\n    orig: ${a.log[i]}\n    mine: ${b.log[i]}`);
              break;
            }
          }
        }
      }
    }
  }
}

function METHOD_NAMES(obj) {
  return Object.keys(obj);
}

if (process.env.SHOW_STATS) {
  for (const [name, c] of Object.entries(CASES)) {
    const o = { ...c, ...load(`${ROOT}/upstream-3.7.2/content/captcha/${c.dir}/processor.js`) };
    const stats = [];
    for (const m of Object.keys(o.obj).filter((x) => METHODS.includes(x))) {
      stats.push(`${m}:${runOne(o, m, 0).log.length}`);
    }
    console.log(`stats ${name}: ${stats.join(' ')}`);
  }
}
console.log(failures === 0 ? '\nALL EQUIVALENT' : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
