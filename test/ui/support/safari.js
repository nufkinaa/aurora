"use strict";
// Safari's engine under these tests: UI_BROWSER=webkit (how, and what it cannot show: docs/testing.md).
// It is Playwright's build of WebKit, no iPhone. What the tests ask Chrome for through its DevTools is
// answered here the WebKit way; what this build has not got skips the test and says so.
const { webkit } = require("playwright-core");

class NotInWebkit extends Error {}

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";
// Where there is a finger: an iPhone's own rules in the stylesheet count, and the edges of its screen can be
// set (before the page is opened).
const edges = new WeakMap(); // context -> { top, right, bottom, left }
const dress = async (context) => {
  await context.addInitScript(() => Object.defineProperty(Navigator.prototype, "maxTouchPoints", { get: () => 5 }));
  await context.route(/\/css\/aurora\.css/, async (route) => {
    const res = await route.fetch();
    const css = (await res.text())
      .replaceAll("(-webkit-touch-callout: none)", "(display: block)")
      .replace(/env\(safe-area-inset-(\w+), 0px\)/g, (_, side) => `${(edges.get(context) || {})[side] || 0}px`);
    await route.fulfill({ response: res, body: css });
  });
};

// The few DevTools calls the tests make.
const session = (context, page) => {
  const input = page._connection.toImpl(page).delegate._pageProxySession;
  let last = [];
  return {
    detach: async () => {},
    send: async (method, params = {}) => {
      if (method === "Input.dispatchTouchEvent") {
        if (params.touchPoints && params.touchPoints.length) last = params.touchPoints.map((t, i) => ({ x: Math.round(t.x), y: Math.round(t.y), id: i + 1 }));
        return input.send(method, { type: params.type, modifiers: 0, touchPoints: last });
      }
      if (method === "Emulation.setSafeAreaInsetsOverride") return void edges.set(context, params.insets);
      throw new NotInWebkit(`asks Chrome's DevTools (${method})`);
    },
  };
};

const launch = async (options) => {
  process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "1"; // (it would look for a tool of its own that is not here)
  const browser = await webkit.launch(options);
  const open = browser.newContext.bind(browser);
  browser.newContext = async (o = {}) => {
    const phone = o.hasTouch && o.viewport && Math.min(o.viewport.width, o.viewport.height) < 500;
    const context = await open({ ...(phone ? { userAgent: IPHONE } : {}), ...o }); // (an iPad says it is a Mac, as this build does)
    if (o.hasTouch) await dress(context);
    context.newCDPSession = async (page) => session(context, page);
    const page = context.newPage.bind(context);
    context.newPage = async () => {
      const p = await page(), size = p.setViewportSize.bind(p);
      // (the page hears of its new size with the next picture)
      p.setViewportSize = async (to) => { await size(to); await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))).catch(() => {}); };
      return p;
    };
    return context;
  };
  return browser;
};

module.exports = { on: process.env.UI_BROWSER === "webkit", launch, NotInWebkit };
