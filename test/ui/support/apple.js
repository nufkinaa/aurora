// An iPhone and an iPad for a whole page: what their browser does differently from Chrome
// (iphone.js), what it does not have at all, their size, and the clock, the island and the home
// bar at the edges.
"use strict";
const { iphone, UA } = require("./iphone");

// A page that asks for one of these without looking stops there on an iPhone.
const lacks = ({ phone }) => {
  // (how the site knows an iPad from a Mac)
  for (const [k, v] of [["maxTouchPoints", 5], ["platform", phone ? "iPhone" : "MacIntel"]]) Object.defineProperty(Navigator.prototype, k, { configurable: true, get: () => v });
  for (const k of ["requestIdleCallback", "cancelIdleCallback", "showOpenFilePicker", "showSaveFilePicker", "showDirectoryPicker", "scheduler", "navigation", "documentPictureInPicture", "BackgroundFetchManager"]) delete window[k];
  for (const k of ["connection", "getBattery", "deviceMemory", "keyboard", "userAgentData"]) delete Navigator.prototype[k];
  addEventListener("scrollend", (e) => e.stopImmediatePropagation(), true);
  // (on an iPhone only the film itself fills the screen)
  if (phone) { delete Element.prototype.requestFullscreen; delete Document.prototype.fullscreenEnabled; }
};

// The keyboard comes with a field and goes with it, a moment later, over the page: only the
// visual viewport is told.
const keyboard = (px) => {
  let up = 0, soon = 0;
  Object.defineProperty(visualViewport, "height", { configurable: true, get: () => document.documentElement.clientHeight - up });
  const to = (n) => { clearTimeout(soon); soon = setTimeout(() => { if (up === n) return; up = n; visualViewport.dispatchEvent(new Event("resize")); }, 90); };
  document.addEventListener("focusin", (e) => { if (e.target.matches("input:not([type=checkbox], [type=radio], [type=range], [type=file]), textarea")) to(px); });
  document.addEventListener("focusout", () => to(0));
};

const IPAD = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15"; // (an iPad says it is a Mac)
const device = (width, height, userAgent, [top, bottom, sides = 0], keys) => ({
  viewport: { width, height }, device: { screen: { width, height }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, userAgent }, inset: { top, bottom, sides }, keys, phone: userAgent === UA,
});
const phone = device(393, 852, UA, [59, 34], 336);
const phoneSide = device(852, 393, UA, [0, 21, 59], 209);
const small = device(320, 568, UA, [20, 0], 253);
const tablet = device(820, 1180, IPAD, [24, 20], 400);
const tabletSide = device(1180, 820, IPAD, [24, 20], 440);

// Put on before the page is opened. -> its CDP session (for the finger)
const wear = async (page, { phone, keys, inset: { top, bottom, sides } }) => {
  await iphone(page);
  await page.addInitScript(lacks, { phone });
  await page.addInitScript(keyboard, keys);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top, topMax: top, bottom, bottomMax: bottom, left: sides, leftMax: sides, right: sides, rightMax: sides } });
  return cdp;
};

module.exports = { phone, phoneSide, small, tablet, tabletSide, wear };
