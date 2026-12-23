// Wrapped season on Home (elia, 2026-12-02): one line that leads to the year,
// gone at midnight on 1 January 2027 in Israel. One date, here; the TV and
// the phone keep their own copy of it (tv-native wrappedPromo).
// A viewer can put it away on this browser, per profile.
import { el, icons } from "./ui.js";
import { navigate } from "./router.js";
import { ls } from "./store.js";

// 2027-01-01 00:00 Asia/Jerusalem (UTC+2 in winter)
const WRAPPED_PROMO_UNTIL = Date.UTC(2026, 11, 31, 22, 0, 0);

export const wrappedSeason = (now = Date.now()) => now < WRAPPED_PROMO_UNTIL;

const hideKey = (pid) => `aurora.wrappedPromo.hidden.${pid || "-"}`;
// (".all": the browser tests' switch, test/ui/helpers.js)
const hidden = (pid) => ls.get(hideKey(pid)) === "1" || ls.get("aurora.wrappedPromo.hidden.all") === "1";

// The line, or null when the season is over or this profile put it away.
export function wrappedPromo(profile, now = Date.now()) {
  if (!profile || !wrappedSeason(now) || hidden(profile.id)) return null;
  const year = new Date(WRAPPED_PROMO_UNTIL - 1).getUTCFullYear();
  const line = el("div", { class: "note" },
    el("button", { type: "button", class: "note-go focusable", "data-ui": "home.wrapped", onclick: () => navigate("#/wrapped") },
      el("span", { class: "note-icon", "aria-hidden": "true", html: icons.star }),
      el("span", { class: "note-words" }, `Your ${year} is ready`),
      el("b", {}, "See it")),
    el("button", {
      type: "button", class: "note-x focusable", "data-ui": "home.wrapped.hide", "aria-label": "Hide this", title: "Hide",
      onclick: () => { ls.set(hideKey(profile.id), "1"); line.remove(); },
      html: icons.close,
    }));
  return line;
}
