// Wrapped season on Home (elia, 2026-12-02): a shortcut to the year's Wrapped
// above the shelves, gone at midnight on 1 January 2027 in Israel. One date,
// here; the TV and the phone keep their own copy of it (tv-native wrappedPromo).
// A viewer can put it away (×) on this browser, per profile.
import { el, icons } from "./ui.js";
import { navigate } from "./router.js";

// 2027-01-01 00:00 Asia/Jerusalem (UTC+2 in winter)
export const WRAPPED_PROMO_UNTIL = Date.UTC(2026, 11, 31, 22, 0, 0);

export const wrappedPromoOn = (now = Date.now()) => now < WRAPPED_PROMO_UNTIL;

const hideKey = (pid) => `aurora.wrappedPromo.hidden.${pid || "-"}`;
// (".all": the browser tests' switch, test/ui/helpers.js)
const hidden = (pid) => { try { return localStorage.getItem(hideKey(pid)) === "1" || localStorage.getItem("aurora.wrappedPromo.hidden.all") === "1"; } catch { return false; } };
const hide = (pid) => { try { localStorage.setItem(hideKey(pid), "1"); } catch {} };

// The strip, or null when the season is over or this profile put it away.
export function wrappedPromo(profile, now = Date.now()) {
  if (!profile || !wrappedPromoOn(now) || hidden(profile.id)) return null;
  const year = new Date(WRAPPED_PROMO_UNTIL - 1).getUTCFullYear();
  const name = (profile.name || "").trim();
  const wrap = el("div", { class: "wp-strip" });
  const go = el("button", {
    "data-ui": "home.wrapped",
    type: "button",
    class: "wp-card focusable",
    "aria-label": `Aurora Wrapped ${year}: see your year`,
    onclick: () => navigate("#/wrapped"),
  },
    el("span", { class: "wp-sky", "aria-hidden": "true" },
      el("i", { class: "wp-curtain a" }), el("i", { class: "wp-curtain b" }), el("i", { class: "wp-sheen" })),
    el("span", { class: "wp-star", "aria-hidden": "true" }, "★"),
    el("span", { class: "wp-text" },
      el("span", { class: "wp-k" }, `Aurora Wrapped ${year}`),
      el("strong", { class: "wp-title" }, name ? `${name}, your year is ready.` : "Your year is ready."),
      // (children's accounts are never on the board: docs/play/wrapped.md)
      el("span", { class: "wp-sub" }, profile.kids
        ? "Your hours, your favourites, and a few awards."
        : "Your hours, your place on the board, and a few awards nobody asked for.")),
    el("span", { class: "wp-cta" }, "See your year"));
  const x = el("button", {
    "data-ui": "home.wrapped.hide",
    type: "button",
    class: "wp-x focusable",
    "aria-label": "Hide the Wrapped shortcut",
    title: "Hide",
    onclick: (e) => { e.stopPropagation(); hide(profile.id); wrap.remove(); },
    html: icons.close,
  });
  wrap.append(go, x);
  return wrap;
}
