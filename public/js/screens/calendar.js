// The calendar (#/calendar): a month with the pictures of what comes out on its
// days, and beside it (under it on a phone) the day you chose and the days after.
// The server makes the days and their words (src/media/calendar.js).
//   Keys: arrows move by day, PageUp / PageDown by month, Home / End to the ends
//   of the week, Enter into the day's titles. A phone swipes the month.
import { el, icons, posterImg, restoreScrollY, emptyState, reducedMotion, viewWidth } from "../ui.js";
import { api } from "../api.js";
import { state } from "../state.js";
import { openItem } from "../components.js";
import { navigate } from "../router.js";
import { track } from "../usage.js";
import { attachMenu, warmMyList } from "../cardmenu.js";
import { monthWeeks, cellOf, monthInfo, monthKeys, firstPick, monthOf, monthPick, addDays } from "../calgrid.js";
import { playNow } from "../playnow.js";

const AFTER = 8; // titles listed from the chosen day on
let kept = {}; // back from a title: the same month, day and place

const intl = () => { try { return Intl.DateTimeFormat().resolvedOptions(); } catch { return {}; } };
const canPlay = (e) => !!e.play || e.canSave;
const play = (e, button) => {
  if (e.play) return navigate(`#/play/${encodeURIComponent(e.play.id)}`);
  const ep = e.type === "show" && (e.episodes || [])[0];
  return playNow({ ...e.item, imdbId: e.imdbId }, { episode: ep ? { season: ep.season, episode: ep.episode } : null, button });
};
const WAITS = { saving: "Getting ready", waiting: "Asked for" };

export const renderCalendar = async (root) => {
  if (!state.profile) { navigate("#/"); return; }
  track("feat", { f: "calendar" });
  const phone = viewWidth() <= 760;
  const title = el("h1", { class: "page-title", id: "cal-month", "aria-live": "polite" }, new Date().toLocaleDateString(intl().locale, { month: "long" }));
  const nav = el("div", { class: "cal-nav" });
  const body = el("div", { class: "cal-in", "aria-busy": "true" },
    el("div", { class: "cal-grid" }, ...Array.from({ length: 5 }, (_, r) => el("div", { class: "cal-row" }, ...Array.from({ length: 7 }, (_, c) => el("div", { class: "cal-ghost" }, (r * 4 + c) % 5 ? null : el("div", { class: "skeleton" })))))),
    el("div", { class: "cal-side" }));
  const screen = el("div", { class: "screen browse cal" }, el("header", { class: "browse-head" }, title, nav), body);
  root.append(screen);
  warmMyList();

  let cal;
  try {
    cal = await api.calendar(state.profile.id, intl().locale || navigator.language || "en-GB", intl().timeZone || null);
  } catch {
    title.textContent = "Calendar";
    body.replaceWith(emptyState({ title: "The calendar did not come", text: "The server didn't answer. Give it a moment.", action: { label: "Try again", ui: "calendar.retry", onclick: () => navigate("#/calendar") } }));
    return;
  }
  if (!screen.isConnected) return;
  if (!cal.counts.titles) {
    title.textContent = "Calendar";
    body.replaceWith(emptyState({ title: "Nothing to wait for yet", text: "Add shows and films to My List, and the days they come out show up here.", action: { label: "Find something", href: "#/shows", ui: "mylist.browse" } }));
    return;
  }
  body.removeAttribute("aria-busy");

  const { grid, today } = cal;
  const months = monthKeys(grid);
  const inRange = (key) => months.includes(monthOf(key));
  let pick = kept.pick && grid.byDay[kept.pick] && inRange(kept.pick) ? kept.pick : firstPick(cal);
  if (!inRange(pick)) pick = today;
  let shown = monthOf(pick);

  // ---------- the month ----------
  const arrow = (dir, label, icon) => el("button", { type: "button", class: "btn-icon focusable", "data-ui": "calendar.month", "aria-label": label, html: icon, onclick: () => goMonth(dir) });
  const prev = arrow(-1, "Previous month", icons.chevronLeft);
  const next = arrow(1, "Next month", icons.chevronRight);
  const back = el("button", { type: "button", class: "btn quiet focusable", "data-ui": "calendar.today", onclick: () => pickDay(today) }, "Today");
  nav.append(back, prev, next);
  const sheet = el("div", { class: "cal-sheet" });
  const table = el("div", { class: "cal-grid", role: "grid", "aria-labelledby": "cal-month" },
    el("div", { class: "cal-week", role: "row" }, ...grid.weekdays.map((w) => el("div", { role: "columnheader", "aria-label": w.short }, phone ? w.narrow : w.short))),
    sheet);
  const side = el("aside", { class: "cal-side" });
  body.replaceChildren(table, side);

  const pictures = phone ? 1 : 2;
  const nameOf = (key) => { const d = grid.byDay[key]; return d ? [d.label, d.date].filter(Boolean).join(", ") : key; };
  const dayCell = (key) => {
    const c = cellOf(grid, key, shown, today);
    const more = c.items.length - pictures;
    const live = inRange(key);
    return el("div", { class: "cal-cell", role: "gridcell", "aria-selected": String(key === pick) },
      el("button", {
        type: "button", "data-ui": "calendar.day", "data-day": key, disabled: live ? null : true, tabindex: key === pick ? "0" : "-1",
        class: ["cal-day", live ? "focusable" : "", c.inMonth ? "" : "other", c.past ? "past" : "", c.today ? "today" : "", key === pick ? "sel" : ""].filter(Boolean).join(" "),
        "aria-current": c.today ? "date" : null,
        "aria-label": c.items.length ? `${nameOf(key)}: ${c.items.map((e) => `${e.title}, ${e.what}`).join("; ")}` : nameOf(key),
        onclick: () => (key === pick && monthOf(key) === shown ? intoDay() : pickDay(key)),
      },
        el("span", { class: "cal-num" }, el("span", {}, String(c.n)), more > 0 ? el("small", {}, `+${more}`) : null),
        el("span", { class: "cal-pics" }, ...c.items.slice(0, pictures).map((e) => el("span", { class: "cal-pic" }, posterImg(e.poster || (e.item && e.item.cover), e.title, "card-poster", "card-fallback", { w: 60 }))))));
  };
  // A new month under a mouse that has not moved: hovering is focusing
  // (focus.js), so what it hovers is not heard until it moves.
  let still = false;
  const moved = (e) => { if (e.movementX || e.movementY) still = false; };
  const over = (e) => { if (still && sheet.contains(e.target)) e.stopPropagation(); };
  window.addEventListener("mousemove", moved, true);
  window.addEventListener("mouseover", over, true);
  const paintMonth = (from = 0) => {
    const info = monthInfo(grid, shown);
    title.replaceChildren(info.month, ...(info.year === today.slice(0, 4) ? [] : [" ", el("span", { class: "cal-year" }, info.year)]));
    still = true;
    sheet.replaceChildren(...monthWeeks(shown, grid.weekStart).map((w) => el("div", { class: "cal-row", role: "row" }, ...w.map(dayCell))));
    prev.disabled = shown === months[0];
    next.disabled = shown === months[months.length - 1];
    if (from && !reducedMotion()) sheet.animate([{ opacity: 0, transform: `translateX(${from * 28}px)` }, {}], { duration: 320, easing: "cubic-bezier(.22, .8, .24, 1)" });
  };
  const buttonOf = (key) => sheet.querySelector(`[data-day="${key}"]`);

  // ---------- the chosen day, and what comes after it ----------
  const line = (e) => {
    const open = el("button", { type: "button", class: "cal-title focusable", "data-ui": "calendar.open", "aria-label": [e.title, e.what, e.detail].filter(Boolean).join(", "), onclick: () => openItem(e.item) },
      el("span", { class: "soon-pic" }, posterImg(e.poster || (e.item && e.item.cover), e.title, "card-poster", "card-fallback", { w: 60 })),
      el("span", { class: "soon-words" },
        el("span", { class: "card-name", dir: "auto" }, e.title),
        el("span", { class: "card-meta" }, WAITS[e.state] || e.what),
        e.detail && !WAITS[e.state] ? el("span", { class: "card-meta", dir: "auto" }, e.detail) : null));
    const go = canPlay(e) ? el("button", { type: "button", class: "btn small focusable", "data-ui": "calendar.play", "aria-label": `Play ${e.title}`, html: `${icons.play}<span>Play</span>`, onclick: () => play(e, go) }) : null;
    attachMenu(open, e.item);
    return el("div", { class: "cal-line" }, open, go);
  };
  const paintSide = () => {
    const part = (key, items) => el("section", { "data-day": key }, el("h2", { class: key === today ? "now" : null }, nameOf(key)), ...(items.length ? items.map(line) : [el("p", {}, "Nothing out on this day.")]));
    const parts = [part(pick, grid.byDay[pick].items)];
    let left = AFTER - grid.byDay[pick].items.length;
    for (let d = addDays(pick, 1); left > 0 && grid.byDay[d] && inRange(d); d = addDays(d, 1)) {
      const items = grid.byDay[d].items;
      if (items.length) { parts.push(part(d, items)); left -= items.length; }
    }
    side.replaceChildren(...parts, ...(cal.empty.pending ? [el("p", {}, cal.empty.pending)] : []));
    if (!reducedMotion()) side.animate([{ opacity: 0.2 }, {}], { duration: 200, easing: "ease-out" });
  };
  const intoDay = () => {
    const first = side.querySelector(".cal-title");
    if (!first) return;
    if (viewWidth() < 1100) side.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
    first.focus({ preventScroll: true });
  };

  const pickDay = (key, focus = false) => {
    if (!grid.byDay[key] || !inRange(key)) return;
    const was = pick;
    const to = monthOf(key);
    pick = key;
    if (to !== shown) {
      const from = to > shown ? 1 : -1;
      shown = to;
      paintMonth(from);
    } else for (const k of [was, key]) { const old = buttonOf(k); if (old) old.parentElement.replaceWith(dayCell(k)); }
    back.hidden = pick === today;
    paintSide();
    if (focus) buttonOf(key).focus({ preventScroll: true });
  };
  // another month opens on its first day that brings something (this one: today)
  const goMonth = (dir, keepDay = false) => {
    const to = months[months.indexOf(shown) + dir];
    if (!to) return;
    const first = Object.keys(grid.byDay).sort().find((d) => monthOf(d) === to && grid.byDay[d].items.length);
    pickDay(keepDay || to === monthOf(today) || !first ? monthPick(grid, pick, to, today, keepDay) : first);
  };

  // ---------- keys, a swipe ----------
  // the day an arrow leads to; off the edge of the weeks shown it leads out of the grid
  const STEP = { left: -1, right: 1, up: -7, down: 7 };
  const stepped = (from, dir) => {
    if (!from || !from.dataset || !from.dataset.day || !sheet.contains(from)) return null;
    const cells = [...sheet.querySelectorAll(".cal-day")];
    const i = cells.indexOf(from), j = i + STEP[dir];
    const row = Math.abs(STEP[dir]) !== 1 || Math.floor(j / 7) === Math.floor(i / 7);
    return j >= 0 && j < cells.length && row && inRange(cells[j].dataset.day) ? cells[j].dataset.day : null;
  };
  sheet.addEventListener("keydown", (ev) => {
    const from = ev.target.closest(".cal-day");
    if (!from) return;
    const dir = /^Arrow/.test(ev.key) ? ev.key.slice(5).toLowerCase() : null;
    const to = dir && stepped(from, dir);
    if (to) { ev.preventDefault(); pickDay(to, true); }
    else if (ev.key === "PageUp" || ev.key === "PageDown") { ev.preventDefault(); goMonth(ev.key === "PageUp" ? -1 : 1, true); buttonOf(pick).focus({ preventScroll: true }); }
    else if (ev.key === "Home" || ev.key === "End") {
      ev.preventDefault();
      const days = [...from.closest(".cal-row").querySelectorAll(".cal-day:not(:disabled)")];
      pickDay(days[ev.key === "Home" ? 0 : days.length - 1].dataset.day, true);
    }
  });
  const onNavMove = (ev) => { if (stepped(document.activeElement, ev.detail)) ev.preventDefault(); }; // (the site's own arrow walker gives way)
  document.addEventListener("nav-move", onNavMove);
  let touch = null;
  table.addEventListener("touchstart", (ev) => { const t = ev.touches[0]; touch = ev.touches.length === 1 ? { x: t.clientX, y: t.clientY, at: Date.now() } : null; }, { passive: true });
  table.addEventListener("touchend", (ev) => {
    if (!touch) return;
    const dx = ev.changedTouches[0].clientX - touch.x, dy = ev.changedTouches[0].clientY - touch.y;
    if (Date.now() - touch.at < 800 && Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.6) goMonth(dx < 0 ? 1 : -1);
    touch = null;
  }, { passive: true });

  back.hidden = pick === today;
  paintMonth();
  paintSide();
  if (kept.y) restoreScrollY(kept.y);
  return () => {
    kept = { pick, y: scrollY || 0 };
    document.removeEventListener("nav-move", onNavMove);
    window.removeEventListener("mousemove", moved, true);
    window.removeEventListener("mouseover", over, true);
  };
};
