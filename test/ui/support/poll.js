"use strict";
// Wait until a function run in the page gives a truthy answer, asking from the
// test's side.
//
// Why not page.waitForFunction: when its function is async, the wait is over
// at once (Playwright 1.64 takes the promise as a true answer), so the read
// after it races what it was meant to wait for. Here the page is asked with
// page.evaluate, which does await the promise, every 100 ms until the answer
// is truthy or the time is up (15 s, as helpers.js gives every page).
//
//   await pollPage(page, async (id) => (await (await fetch(u)).json()).ok, id, { timeout: 10000 });
//
// Gives the truthy answer; throws once the time is up. An ask that throws (a
// fetch during a navigation, say) is asked again; its error is in the message
// if it is still throwing at the end.
async function pollPage(page, fn, arg, { timeout = 15000 } = {}) {
  const until = Date.now() + timeout;
  let lastError = null;
  for (;;) {
    try {
      const v = await page.evaluate(fn, arg);
      if (v) return v;
      lastError = null;
    } catch (e) {
      lastError = e;
    }
    if (Date.now() >= until) {
      throw new Error(`pollPage: not true within ${timeout} ms${lastError ? ` (last error: ${lastError.message})` : ""}\n${fn}`);
    }
    await page.waitForTimeout(100);
  }
}

module.exports = { pollPage };
