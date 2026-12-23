// An iPhone's or iPad's keyboard lies over the page and moves nothing out of its way
// (WebKit has no interactive-widget: bugs.webkit.org 259770), so the buttons at the foot
// of a sheet end up behind it. While somebody types, --kb is how much of the page it
// covers at the bottom; sheets stand on it (css/n/kit.css .modal-backdrop, admin.css .sheet).
// (ui.js, which asks for this file, is also read by tests that have no window)
const seen = typeof window === "undefined" ? null : window.visualViewport;
const TYPES = /^(text|search|email|password|tel|url|number)$/;
const typing = () => {
  const e = document.activeElement;
  return !!e && (e.tagName === "TEXTAREA" || (e.tagName === "INPUT" && TYPES.test(e.type)));
};
let was = 0;
const measure = () => {
  // (not while the page is pinched larger; and only while typing: iOS 26 leaves the seen
  // part a little shorter after the keyboard has gone)
  const covered = typing() && seen.scale < 1.02 ? Math.round(innerHeight - seen.height - seen.offsetTop) : 0;
  const kb = covered > 80 ? covered : 0;
  if (kb === was) return;
  was = kb;
  document.documentElement.style.setProperty("--kb", `${kb}px`);
};
if (seen) {
  seen.addEventListener("resize", measure);
  seen.addEventListener("scroll", measure);
  document.addEventListener("focusout", () => setTimeout(measure, 60));
}
