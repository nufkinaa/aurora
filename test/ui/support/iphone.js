"use strict";
// What an iPhone does that the Chrome of these tests does not. Put on a page
// before it is opened: await iphone(page, { lands: 60 }).
//
//  - location.replace("#…") leaves the entry's old history.state where it is;
//    only the popstate event says null (WebKit bug 94181, still open).
//  - a long press sends no contextmenu. (What Chrome sends when the finger lifts, a click on
//    whatever has come up under it, is left as it is: an iPhone may do either.)
//  - a finger sends no mouse events before the click.
//  - it has no navigator.vibrate: the tap in the hand is a switch pressed off the screen.
//  - a step back lands when it likes (`lands`: so many ms later).
//  - its own rules in the stylesheet, @supports (-webkit-touch-callout: none), count.
//  - on the Home Screen: navigator.standalone, and the display mode with it.
const iphone = async (page, { lands = 0, standalone = true } = {}) => {
  await page.route(/\/css\/aurora\.css/, async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, body: (await res.text()).replaceAll("(-webkit-touch-callout: none)", "(display: block)") });
  });
  await page.addInitScript(({ lands, standalone }) => {
    let kept;
    navigation.addEventListener("navigate", (e) => { kept = e.navigationType === "replace" && e.hashChange ? { state: history.state } : null; });
    const { replaceState, back } = History.prototype;
    addEventListener("popstate", () => { if (kept) { const { state } = kept; kept = null; replaceState.call(history, state, ""); } }, true);
    if (lands) History.prototype.back = function () { setTimeout(() => back.call(this), lands); };
    for (const t of ["contextmenu", "mousedown", "mouseup", "mousemove", "mouseover", "mouseenter"]) {
      addEventListener(t, (e) => { e.stopImmediatePropagation(); if (t === "contextmenu") e.preventDefault(); }, true);
    }
    delete Navigator.prototype.vibrate;
    if (standalone) Object.defineProperty(Navigator.prototype, "standalone", { get: () => true });
  }, { lands, standalone });
};

// A finger. press(): down and up on one spot. hold(): long enough for a card's
// menu; the finger lifts where it lies.
const finger = async (page) => {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, at) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at ? [at] : [] });
  const spot = async (what) => {
    if (typeof what.boundingBox !== "function") return what;
    await what.scrollIntoViewIfNeeded();
    const b = await what.boundingBox();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const down = async (what, ms) => {
    const at = await spot(what);
    await send("touchStart", at);
    await page.waitForTimeout(ms);
    await send("touchEnd");
  };
  return { press: (what) => down(what, 40), hold: (what) => down(what, 640) };
};

// The user agent of an iPhone's Safari.
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";

module.exports = { iphone, finger, UA };
