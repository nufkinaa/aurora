// An iPhone and an iPad for a whole page: what their browser does differently from Chrome
// (iphone.js), what it does not have at all, their size, and the clock, the island and the home
// bar at the edges.
"use strict";
const { iphone, UA } = require("./iphone");

// A page that asks for one of these without looking stops there on an iPhone.
const lacks = ({ phone }) => {
  for (const k of ["requestIdleCallback", "cancelIdleCallback", "showOpenFilePicker", "showSaveFilePicker", "showDirectoryPicker", "scheduler", "navigation", "documentPictureInPicture", "BackgroundFetchManager"]) delete window[k];
  for (const k of ["connection", "getBattery", "deviceMemory", "keyboard", "userAgentData"]) delete Navigator.prototype[k];
  addEventListener("scrollend", (e) => e.stopImmediatePropagation(), true);
  // (on an iPhone only the film itself fills the screen)
  if (phone) { delete Element.prototype.requestFullscreen; delete Document.prototype.fullscreenEnabled; }
};

const IPAD = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15"; // (an iPad says it is a Mac)
const device = (width, height, userAgent, [top, bottom]) => ({
  viewport: { width, height }, device: { screen: { width, height }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, userAgent }, inset: { top, bottom }, phone: userAgent === UA,
});
const phone = device(393, 852, UA, [59, 34]);
const small = device(320, 568, UA, [20, 0]);
const tablet = device(820, 1180, IPAD, [24, 20]);
const tabletSide = device(1180, 820, IPAD, [24, 20]);

// Put on before the page is opened. -> its CDP session (for the finger)
const wear = async (page, { phone, inset: { top, bottom } }) => {
  await iphone(page);
  await page.addInitScript(lacks, { phone });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top, topMax: top, bottom, bottomMax: bottom } });
  return cdp;
};

module.exports = { phone, small, tablet, tabletSide, wear };
