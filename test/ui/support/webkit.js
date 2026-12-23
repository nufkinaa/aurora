// What an iPhone's and an iPad's browser (WebKit) does differently from Chrome, put on in the page
// before anything of ours runs. Each line is something that has broken the site for a person.
"use strict";

const shim = ({ iphone }) => {
  // 1. location.replace("#/…") keeps the entry's history.state; Chrome gives the entry a new one.
  //    (WebKit, HistoryController::updateForSameDocumentNavigation: only the address of the item is
  //    changed.) A menu's line that leads somewhere was taken for a menu left open, and undone.
  let kept = null;
  if (window.navigation) navigation.addEventListener("navigate", (e) => {
    kept = e.navigationType === "replace" && e.hashChange && !e.info ? { state: history.state } : null;
  });
  addEventListener("popstate", () => { if (kept) { const { state } = kept; kept = null; if (state) history.replaceState(state, ""); } }, true);

  // 2. Holding a finger down sends no contextmenu: what a long press does has to come from the page.
  addEventListener("contextmenu", (e) => { e.preventDefault(); e.stopImmediatePropagation(); }, true);

  // 3. No vibration, no full screen for a page on an iPhone (only for the film itself).
  delete Navigator.prototype.vibrate;
  if (iphone) {
    delete Element.prototype.requestFullscreen;
    delete Document.prototype.fullscreenEnabled;
  }
  // …and what its WebKit does not have at all (a page that asks for it without looking stops there)
  for (const k of ["requestIdleCallback", "cancelIdleCallback", "showOpenFilePicker", "showSaveFilePicker", "showDirectoryPicker", "scheduler", "navigation", "documentPictureInPicture", "onscrollend", "BackgroundFetchManager"]) delete window[k];
  addEventListener("scrollend", (e) => e.stopImmediatePropagation(), true);
  for (const k of ["connection", "getBattery", "deviceMemory", "keyboard", "userAgentData"]) delete Navigator.prototype[k];

  // 4. Opened from the Home Screen.
  Object.defineProperty(navigator, "standalone", { get: () => true });
};

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1";
const IPAD = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15"; // (an iPad says it is a Mac)

// The browser context of each, for suite's `viewport` and `device`.
const phone = { viewport: { width: 393, height: 852 }, device: { screen: { width: 393, height: 852 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, userAgent: IPHONE }, inset: [59, 34] };
const small = { viewport: { width: 320, height: 568 }, device: { screen: { width: 320, height: 568 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, userAgent: IPHONE }, inset: [20, 0] };
const tablet = { viewport: { width: 820, height: 1180 }, device: { screen: { width: 820, height: 1180 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, userAgent: IPAD }, inset: [24, 20] };
const tabletSide = { viewport: { width: 1180, height: 820 }, device: { ...tablet.device, screen: { width: 1180, height: 820 } }, inset: [24, 20] };

const wear = async (page, which) => {
  await page.addInitScript(shim, { iphone: which === phone || which === small });
  const cdp = await page.context().newCDPSession(page);
  const [top, bottom] = which.inset;
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top, topMax: top, bottom, bottomMax: bottom } });
  return cdp;
};

module.exports = { phone, small, tablet, tabletSide, wear, IPHONE, IPAD };
