// What Chrome lets through and an iPhone does not. An init script for a page: the user agent, and
// WebKit's rule for who may start sound (HTMLMediaElement.cpp, MediaElementSession.cpp): an
// element plays only when load() or play() was called on it once INSIDE a press; the autoplay
// attribute counts for nothing. And the iPhone's own full screen player, which closes with its film.
// window.__wk: { refused, fs } - plays refused, and what the full screen player did.
"use strict";
const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.6.1 Mobile/15E148 Safari/604.1";

const inPage = (ua) => {
  Object.defineProperty(navigator, "userAgent", { get: () => ua });
  const wk = window.__wk = { refused: 0, fs: [], full: null, small: null };
  const free = new WeakSet();
  let press = false;
  addEventListener("click", (e) => { if (e.isTrusted) { press = true; setTimeout(() => { press = false; }, 0); } }, true);
  const P = HTMLMediaElement.prototype;
  const { play, load } = P;
  const { setAttribute } = Element.prototype;
  P.load = function () { if (press) free.add(this); return load.call(this); };
  P.play = function () {
    if (press) free.add(this);
    if (free.has(this) || this.muted) return play.call(this);
    wk.refused++;
    return Promise.reject(new DOMException("The request is not allowed by the user agent.", "NotAllowedError"));
  };
  Object.defineProperty(P, "autoplay", { get: () => false, set: () => {} });
  Element.prototype.setAttribute = function (k, v) { if (!(k === "autoplay" && this instanceof HTMLMediaElement)) setAttribute.call(this, k, v); };
  // (true of the small window as well: HTMLMediaElement::isFullscreen asks for any mode)
  Object.defineProperty(P, "webkitDisplayingFullscreen", { get() { return wk.full === this || wk.small === this; } });
  Object.defineProperty(P, "webkitPresentationMode", { get() { return wk.full === this ? "fullscreen" : wk.small === this ? "picture-in-picture" : "inline"; } });
  Object.defineProperty(document, "fullscreenEnabled", { get: () => false });
  P.webkitEnterFullscreen = function () {
    if (this.readyState < 1 || !free.has(this)) throw new DOMException("", "InvalidStateError");
    wk.full = this;
    wk.fs.push("in");
    this.dispatchEvent(new Event("webkitbeginfullscreen"));
  };
  P.webkitExitFullscreen = function () {
    if (wk.full !== this && wk.small !== this) return;
    wk.full = wk.small = null;
    wk.fs.push("out");
    this.dispatchEvent(new Event("webkitendfullscreen"));
  };
  new MutationObserver(() => { if (wk.full && !wk.full.isConnected) { wk.full = null; wk.fs.push("gone"); } }).observe(document, { childList: true, subtree: true });
};

const asWebKit = (page, ua = IPHONE_UA) => page.addInitScript(inPage, ua);
module.exports = { asWebKit, IPHONE_UA };
