// Aurora Wrapped (#/wrapped): a year of evenings as a show, then the same year in plain numbers.
//
// The whole show stands on one picture: the light over the planet is this person's own day (every
// hour as high as it was watched, js/wrappedcard.js), and the light on the planet's edge is how
// far the show has got: it runs along the edge by itself and the next page comes when it arrives.
// Everything that moves is a CSS animation or that one light, so pausing is pausing them, and
// nothing is drawn per frame. What is said, and which pages there are: js/wrappedrules.js.
//
// Tap or → for the next page, the left third or ← for the one before, hold or Space to pause.
// Reduced motion: the numbers first, and a show whose pages wait for a press.
import { el, icons, artUrl, posterImg, haptic, toast, reducedMotion, emptyState, setBusy } from "../ui.js";
import { api } from "../api.js";
import { state, isKids } from "../state.js";
import { navigate, untilLeave } from "../router.js";
import { horizon } from "../horizon.js";
import { lightCanvas, paintCard, shareCard, canShare } from "../wrappedcard.js";
import * as R from "../wrappedrules.js";

const many = (n, one, more = `${one}s`) => `${n.toLocaleString("en")} ${n === 1 ? one : more}`;
const day = (iso, opts = { month: "long", day: "numeric" }) => {
  const d = new Date(/^\d{4}-\d\d-\d\d$/.test(iso) ? `${iso}T12:00:00` : iso);
  return isNaN(d) ? "" : d.toLocaleDateString("en", opts);
};
const button = (label, onclick, ui, primary = false) => el("button", { type: "button", class: `btn focusable${primary ? " btn-primary" : ""}`, ...ui, onclick }, label);

// ---------- pieces ----------
// a node that comes in `after` ms, with its page
const later = (after, node) => { node.style.setProperty("--d", `${after}ms`); node.classList.add("comes"); return node; };
// a number whose digits roll to their place, the last one last
const roll = (text, after = 0) => {
  let k = 0;
  return el("span", { class: "roll", role: "text", "aria-label": text }, [...text].map((c) => {
    if (!/\d/.test(c)) return el("span", { "aria-hidden": "true" }, c);
    const n = Number(c) + 10 * (1 + (k++ % 2));
    return el("span", { class: "digit", "aria-hidden": "true" }, c, el("i", { style: `--n:${n};--d:${after + k * 140}ms` }, Array.from({ length: n + 1 }, (_, i) => el("b", {}, String(i % 10)))));
  }));
};
const picture = (t, w = 400) => el("span", { class: "year-pic" }, !t.poster ? el("span", { class: "card-fallback" }, [...t.name][0]) : posterImg(t.poster, t.name, "card-poster", "card-fallback", { w, eager: true }));
const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l2.7 6.3 6.8.6-5.2 4.5 1.6 6.7L12 17l-5.9 3.6 1.6-6.7-5.2-4.5 6.8-.6z" fill="currentColor"/></svg>';
const AWARDS = {
  flame: "M12 3c1 3-1 4.300-2.500 6.200C8 11 7 12.300 7 14.500a5 5 0 0 0 10 0c0-2-1-3.500-2-5-.500 1.500-1 2-2 2.500.500-3 0-6.500-1-9z",
  door: "M6 21V4h12v17M3.500 21h17M14.500 12.500v.010", loop: "M17 3l3 3-3 3M4 11V9.500A3.500 3.500 0 0 1 7.500 6H20M7 21l-3-3 3-3M20 13v1.500a3.500 3.500 0 0 1-3.500 3.500H4",
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2.500M12 19.500V22M2 12h2.500M19.500 12H22M4.900 4.900l1.800 1.800M17.300 17.300l1.800 1.800M4.900 19.100l1.800-1.800M17.300 6.700l1.800-1.800",
  moon: "M20 14.500A8 8 0 0 1 9.500 4 8 8 0 1 0 20 14.500z", flag: "M5.500 21V4h12l-2 4 2 4h-12",
  plate: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7.500a4.500 4.500 0 1 0 0 9 4.500 4.500 0 0 0 0-9z", sofa: "M5 11V8.500A2.500 2.500 0 0 1 7.500 6h9A2.500 2.500 0 0 1 19 8.500V11M5 11a2 2 0 0 0-2 2v5h18v-5a2 2 0 0 0-4 0v1.500H7V13a2 2 0 0 0-2-2z",
};
const awardList = (list, after = 0, step = 0) => el("ol", { class: "awards" }, list.map((a, i) => later(after + i * step, el("li", {},
  el("i", { html: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${AWARDS[a.icon] || AWARDS.flag}"/></svg>` }),
  el("span", {}, el("b", {}, a.title), el("span", { dir: "auto" }, a.line))))));
const genreLines = (w) => {
  const all = R.genreShares(w).slice(0, 5);
  return el("ul", { class: "genre-bars" }, all.map((g, i) => el("li", { style: `--f:${(g.share / all[0].share).toFixed(3)};--d:${500 + i * 140}ms` }, el("span", {}, g.name), el("span", {}, `${Math.round(g.share * 100)}%`), el("i", {}))));
};
const weekBars = (w) => {
  const max = Math.max(1, ...w.byWeekday);
  return el("div", { class: "week", role: "img", "aria-label": `Most of it on ${R.DAYS[w.topWeekday]}s` }, R.DAYS.map((name, i) =>
    el("span", { class: i === w.topWeekday ? "top" : "", style: `--f:${Math.max(0.04, (w.byWeekday[i] || 0) / max).toFixed(3)};--d:${500 + i * 80}ms` }, el("i", {}), name.slice(0, 1))));
};
const box = (stars) => {
  const [x, y] = [0, 1].map((k) => stars.map((s) => s[k]));
  const wide = Math.max(70, Math.max(...x) - Math.min(...x) + 8);
  const tall = Math.max(34, Math.max(...y) - Math.min(...y) + 8);
  return `${(Math.max(...x) + Math.min(...x) - wide) / 2} ${(Math.max(...y) + Math.min(...y) - tall) / 2} ${wide} ${tall}`;
};
// the kind of viewer, as a constellation that draws itself
const constellation = (type) => el("div", { class: "sign", "aria-hidden": "true", html: `<svg viewBox="${box(type.stars)}">${type.lines.map(([a, b], i) => `<line x1="${type.stars[a][0]}" y1="${type.stars[a][1]}" x2="${type.stars[b][0]}" y2="${type.stars[b][1]}" pathLength="1" style="--d:${500 + i * 190}ms"/>`).join("")}${type.stars.map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="${i ? 1.7 : 2.5}" style="--d:${300 + i * 190}ms"/>`).join("")}</svg>` });
// every night a star, the best streak joined up
const nightSky = (w, wide) => {
  const { stars, con } = R.skyLayout(w, wide);
  const [W, H] = wide ? [1000, 360] : [400, 380];
  const max = Math.max(1, ...stars.map((s) => s.m));
  const at = (p) => [(p.x * W).toFixed(1), (p.y * H).toFixed(1)];
  const size = (s) => (wide ? 1 : 0.8) * (1.2 + 2.6 * Math.sqrt(s.m / max));
  const step = 1700 / Math.max(1, con.length);
  return el("div", { class: "nights", "aria-hidden": "true", html: `<svg viewBox="0 0 ${W} ${H}">${stars.map((s) => { const [x, y] = at(s); return `<circle class="far" cx="${x}" cy="${y}" r="${size(s).toFixed(1)}"/>`; }).join("")}${con.slice(1).map((c, i) => { const [a, b] = [at(con[i]), at(c)]; return `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" pathLength="1" style="--d:${Math.round(900 + i * step)}ms;--t:${Math.round(step + 60)}ms"/>`; }).join("")}${con.map((c, i) => { const [x, y] = at(c); return `<circle cx="${x}" cy="${y}" r="${(size(stars[c.i]) * 1.5).toFixed(1)}" style="--d:${Math.round(800 + i * step)}ms"/>`; }).join("")}</svg>` });
};
const stampCard = (st, kids) => el("div", { class: "stamps", role: "img", "aria-label": `A card with ${st.shown} of 10 stars` },
  el("p", {}, el("b", {}, "Aurora"), el("span", {}, `Card ${st.full + (st.shown === 10 ? 0 : 1)}`)),
  el("div", {}, Array.from({ length: 10 }, (_, i) => el("span", {}, i === 9 && !kids ? "Free*" : String(i + 1), i < st.shown ? el("i", { html: STAR, style: `--d:${900 + i * 170}ms;--r:${[-9, 7, -4, 11, -6, 5, -11, 8, -3, 6][i]}deg` }) : null))),
  el("small", {}, kids ? "A star for every night." : "*It is never free."));

// ---------- the pages of the show: { ms, light: how high the sky stands, say, draw() } ----------
const pagesOf = (ctx) => {
  const { w, name, kids, year, type } = ctx;
  const felt = R.hoursFelt(w.totalSec);
  const place = R.rankFor(w, { kids });
  const [first] = w.topTitles || [];
  const st = R.stampsFor(w, { kids });
  const awards = R.awardsFor(w, { kids });
  const words = R.interventionFor(w, name, { kids });
  const h1 = (after, ...kids_) => later(after, el("h1", {}, kids_));
  const p = (after, ...kids_) => later(after, el("p", { dir: "auto" }, kids_));
  const small = (text) => later(0, el("p", { class: "year-small" }, text));
  const huge = (text, after = 200) => el("div", { class: `year-huge${text.length > 4 ? " long" : ""}` }, roll(text, after));
  const all = {
    opening: { ms: 7000, light: 1, say: `${name}, this is your ${year}.`, draw: () => [
      h1(300, el("span", { class: "year-name", dir: "auto" }, `${name},`), el("br"), `this is your ${year}`),
      p(1300, `You pressed play ${many(w.plays, "time")} on ${many(w.activeDays, "night")} since ${day(w.since)}.`),
      p(2500, "The light down there is yours. Every ray is an hour of your day, as high as you watched in it.")] },
    hours: { ms: 8000, light: 0.7, say: `${felt.value} ${felt.unit} watched. ${felt.lines.join(" ")}`, draw: () => [
      huge(felt.value), later(1700, el("h1", { class: "year-unit" }, `${felt.unit} watched`)), ...felt.lines.map((l, i) => p(2500 + i * 900, l))] },
    rank: place && { ms: 8800, light: 0.45, say: `${R.ordinal(place.rank)} of ${place.of} on this Aurora, by hours watched. ${place.lines.join(" ")}`, draw: () => {
      const { rungs, mine } = R.ladderFor(place.rank, place.of);
      return [small("Who watched the most here"),
        el("div", { class: "climb", "aria-hidden": "true" }, Array.from({ length: rungs }, (_, i) => rungs - 1 - i).map((r, i) => el("i", { class: r === mine ? "mine" : "", style: `--f:${(0.16 + 0.84 * ((i + 1) / rungs) ** 1.4).toFixed(3)};--d:${300 + i * 110}ms` }))),
        later(1500, el("h1", {}, `${R.ordinal(place.rank)} of ${place.of}`)), ...place.lines.map((l, i) => p(2500 + i * 1100, l))];
    } },
    top: first && { ms: 8000, light: 0.75, say: `Your number one: ${first.name}, ${R.fmtH(first.sec)}.`, draw: () => [
      small("You watched this the most"), later(1300, el("h1", { class: first.name.length > 26 ? "long" : "", dir: "auto" }, first.name)),
      p(1900, `${R.fmtH(first.sec)}, ${Math.round(R.share(first.sec, w.totalSec) * 100)}% of everything${first.show ? ". One episode at a time." : "."}`),
      first.poster ? el("div", { class: "moon" }, picture(first, 500)) : null] },
    podium: { ms: 7800, light: 0.5, say: `Your top three: ${(w.topTitles || []).slice(0, 3).map((t) => t.name).join(", ")}.`, draw: () => {
      const [a, b, c, ...rest] = w.topTitles;
      const step = (t, n, after) => el("div", { class: `step-${n}`, style: `--d:${after}ms` }, el("p", {}, el("b", { dir: "auto" }, t.name), el("span", {}, R.fmtH(t.sec))), picture(t));
      return [h1(0, "Your top three"), rest.length ? p(2300, `Then ${rest.slice(0, 2).map((t) => t.name).join(" and ")}.`) : null, el("div", { class: "podium" }, step(b, 2, 700), step(a, 1, 1200), step(c, 3, 300))];
    } },
    genres: { ms: 7200, light: 0.45, say: `Your genres: ${R.genreShares(w).slice(0, 5).map((g) => `${g.name} ${Math.round(g.share * 100)}%`).join(", ")}.`, draw: () => [
      h1(0, `Mostly ${w.topGenres[0].name}`), p(250, w.topGenres[1] ? `with a weakness for ${w.topGenres[1].name}` : ""), genreLines(w)] },
    night: { ms: 8400, light: 1.15, hours: true, say: `Most of it on ${R.DAYS[w.topWeekday]}s, around ${R.hourLabel(R.primeHour(w) || 0)}.`, draw: () => [
      small("Your hour"), h1(200, `${R.DAYS[w.topWeekday]}, ${R.hourLabel(R.primeHour(w))}`), weekBars(w),
      p(2100, w.lateNightSessions ? (kids ? `${many(w.lateNightSessions, "late adventure")}. We won't tell.` : `${many(w.lateNightSessions, "time")} you pressed play after midnight. We saw that.`) : "In bed before midnight. Allegedly.")] },
    streak: { ms: 8800, light: 0.35, say: `Your longest streak: ${w.bestStreak} nights in a row.`, draw: () => [
      h1(0, `${many(w.bestStreak, "night")} in a row`), p(300, `${day(w.streak.from)} to ${day(w.streak.to)}. Every star is a night you watched.`),
      nightSky(w, innerWidth > innerHeight * 0.9)] },
    longest: { ms: 6800, light: 0.6, say: `Your longest sitting: ${R.clock((w.longestSession || {}).watchedSec || 0)} of ${(w.longestSession || {}).title}.`, draw: () => {
      const s = w.longestSession;
      const h = s.watchedSec / 3600;
      return [small("Your longest sitting"), huge(R.clock(s.watchedSec)), later(1500, el("h1", { class: "year-unit" }, "hours without getting up")), p(1900, `“${s.title}”`),
        el("div", { class: "sitting", "aria-hidden": "true" }, Array.from({ length: Math.ceil(h) }, (_, i) => el("i", { style: `--f:${Math.min(1, h - i).toFixed(3)};--d:${2000 + i * 320}ms` }))),
        p(3300, kids ? "What a marathon!" : h >= 3 ? "Your couch would like a word." : h >= 1.5 ? "Respectable. One popcorn refill long." : "Short and sweet, like a good trailer.")];
    } },
    stamps: st && { ms: 8200, light: 0.4, say: `If Aurora had a loyalty card. ${st.lines.join(" ")}`, draw: () => [
      small("If Aurora had a loyalty card"), later(150, stampCard(st, kids)), h1(1000 + st.shown * 170, many(st.nights, "night")), p(1400 + st.shown * 170, st.lines[st.lines.length - 1])] },
    awards: { ms: 3800 + awards.length * 1500, light: 0.35, say: awards.map((a) => `${a.title}: ${a.line}`).join(" "), draw: () => [
      h1(0, kids ? `Gold stars for ${name}` : "Nobody asked for these awards"), awardList(awards, 900, 1400)] },
    type: { ms: 8800, light: 0.8, say: `You are ${type.name}. ${type.verdict}`, draw: () => [
      small("You are"), constellation(type), h1(2000, type.name), p(2700, type.verdict)] },
    roasts: { ms: 3000 + words.length * 2500, light: 0.35, say: words.join(" "), draw: () => { ctx.card(); return [
      h1(0, kids ? `Look at you, ${name}` : `We need to talk, ${name}`), el("ol", { class: "roasts" }, words.map((t, i) => later(1200 + i * 2400, el("li", { dir: "auto" }, t))))]; } },
    finale: { hold: true, light: 0.7, say: "That was your year. A picture of it, to share.", draw: () => {
      const spot = el("div", { class: "year-card skeleton" });
      ctx.card().then((c) => { if (c) { c.setAttribute("role", "img"); c.setAttribute("aria-label", `${name}'s ${year}: ${R.fmtH(w.totalSec)} watched, ${type.name}`); spot.classList.remove("skeleton"); spot.replaceChildren(c); } });
      return [later(0, spot), h1(300, "That was your year"), later(600, el("div", { class: "year-end" }, button(canShare() ? "Share" : "Save the picture", ctx.share, { "data-ui": "wrapped.share" }, true), button("Play again", () => ctx.show(), { "data-ui": "wrapped.replay" }), button("The numbers", () => ctx.numbers(), { "data-ui": "wrapped.all" })))];
    } },
  };
  return R.chaptersFor(w, { kids }).map((id) => all[id] && { id, ...all[id] }).filter(Boolean);
};

// ---------- the show ----------
const playShow = (screen, ctx) => {
  const pages = pagesOf(ctx);
  const still = reducedMotion();
  let at = -1;
  let paused = false;
  let light = []; // the animations of the light on the edge
  let here = 0; // where it stands, 0..1

  const tool = (icon, label, ui, onclick) => el("button", { type: "button", class: "icon-btn focusable", "aria-label": label, ...ui, html: icon, onclick });
  const prev = tool(icons.chevronLeft, "Back", { "data-ui": "story.prev" }, () => go(at - 1));
  const hold = tool(icons.pause, "Pause", { "data-ui": "story.pause" }, () => pause(!paused));
  const next = tool(icons.chevronRight, "Next", { "data-ui": "story.next" }, () => go(at + 1));
  const lit = el("div", { class: "year-lit" }, el("div", {}, horizon(1)));
  const sun = el("div", { class: "year-sun" });
  const sky = el("div", { class: "year-light" }, lightCanvas(ctx.w.byHour));
  const stage = el("div", { class: "year-stage" });
  const live = el("p", { class: "sr", "aria-live": "polite" });
  const root = el("div", { class: `year${still ? " still" : ""}` }, sky, lit, stage,
    el("div", { class: "door-ground" }, horizon(0), sun, el("div", { class: "year-hours", "aria-hidden": "true" }, el("span", {}, "6 pm"), el("span", {}, "midnight"), el("span", {}, "6 am")),
      el("div", { class: "door-foot" }, prev, still ? null : hold, next)),
    el("div", { class: "year-close" }, tool(icons.close, "Close", { "data-ui": "story.close" }, () => ctx.numbers())), live);

  // The light runs to where the show stands now, and then on with the page.
  const shine = (page) => {
    for (const a of light) a.cancel();
    const n = pages.length;
    const from = here;
    const start = at / n;
    const to = page.hold ? 1 : (at + 1) / n;
    const ms = page.hold ? 1400 : page.ms;
    const catchUp = Math.min(0.4, 500 / ms);
    const steps = [[0, from], [catchUp, page.hold ? from : start], ...[0.25, 0.5, 0.75, 1].map((k) => [catchUp + (1 - catchUp) * k, (page.hold ? from : start) + (to - (page.hold ? from : start)) * k])];
    const run = (node, f) => node.animate(steps.map(([offset, p]) => ({ offset, transform: f(p) })), { duration: still ? 1 : ms, fill: "forwards" });
    light = [
      run(lit, (p) => `translateX(${((p - 1) * 100).toFixed(3)}%)`), run(lit.firstChild, (p) => `translateX(${((1 - p) * 100).toFixed(3)}%)`),
      run(sun, (p) => `translate(${(p * 100).toFixed(3)}%, calc(var(--bend) * ${((2 * p - 1) ** 2).toFixed(4)}))`)];
    light[0].onfinish = () => { here = to; if (!page.hold && !still) go(at + 1); };
    light.now = () => { const t = light[0].currentTime / ms; const i = Math.max(1, steps.findIndex(([o]) => o >= t)); const [a, x] = steps[i - 1]; const [b, y] = steps[i] || steps[steps.length - 1]; return x + (y - x) * Math.min(1, (t - a) / (b - a || 1)); };
  };
  const pause = (on) => {
    paused = on;
    root.classList.toggle("paused", on);
    hold.innerHTML = on ? icons.play : icons.pause;
    hold.setAttribute("aria-label", on ? "Play" : "Pause");
    for (const a of light) if (a.playState !== "finished") on ? a.pause() : a.play();
  };
  const go = (i) => {
    if (i < 0) i = 0;
    if (i >= pages.length || i === at) return;
    if (light.now && light[0].playState !== "finished") here = light.now();
    at = i;
    const page = pages[i];
    const old = stage.lastElementChild;
    if (old) { old.classList.add("gone"); old.inert = true; setTimeout(() => old.remove(), still ? 0 : 240); }
    const node = el("section", { class: `year-page is-${page.id}` });
    node.append(...page.draw().filter(Boolean));
    stage.append(node);
    root.dataset.at = page.id;
    root.style.setProperty("--h", page.light);
    prev.disabled = i === 0;
    next.disabled = i === pages.length - 1;
    hold.disabled = !!page.hold;
    if (paused) pause(false);
    shine(page);
    live.textContent = `${i + 1} of ${pages.length}. ${page.say}`;
    haptic(4);
  };

  // ---------- fingers, keys ----------
  let down = null;
  const owns = (t) => !!(t.closest && t.closest("button, a"));
  stage.addEventListener("pointerdown", (e) => {
    if (e.button > 0 || owns(e.target)) return;
    down = { x: e.clientX, y: e.clientY, was: paused };
    down.wait = setTimeout(() => { if (down) { down.held = true; pause(true); } }, 220);
  });
  const up = (e) => {
    if (!down) return;
    const d = down;
    down = null;
    clearTimeout(d.wait);
    if (d.held) return pause(d.was);
    if (e.type === "pointercancel") return;
    const dx = e.clientX - d.x;
    if (Math.abs(dx) > 44) return go(at + (dx < 0 ? 1 : -1));
    if (Math.abs(e.clientY - d.y) < 16) go(at + (e.clientX < innerWidth / 3 ? -1 : 1));
  };
  const onKey = (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const to = { ArrowRight: at + 1, PageDown: at + 1, ArrowLeft: at - 1, PageUp: at - 1, Home: 0, End: pages.length - 1 }[e.key];
    if (to != null) { e.preventDefault(); e.stopPropagation(); return go(to); }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); return ctx.numbers(); }
    if (e.key === " " && !owns(document.activeElement) && !still) { e.preventDefault(); pause(!paused); }
  };
  const onHide = () => { if (document.hidden && !pages[at].hold) pause(true); };
  addEventListener("pointerup", up);
  addEventListener("pointercancel", up);
  addEventListener("keydown", onKey, true);
  document.addEventListener("visibilitychange", onHide);
  document.documentElement.classList.add("stage");

  for (const t of (ctx.w.topTitles || []).slice(0, 3)) if (t.poster) new Image().src = artUrl(t.poster, 400);
  screen.replaceChildren(root);
  go(0);
  return () => {
    for (const a of light) { a.onfinish = null; a.cancel(); }
    clearTimeout(down && down.wait);
    removeEventListener("pointerup", up);
    removeEventListener("pointercancel", up);
    removeEventListener("keydown", onKey, true);
    document.removeEventListener("visibilitychange", onHide);
    document.documentElement.classList.remove("stage");
  };
};

// ---------- the numbers ----------
const showNumbers = (screen, ctx) => {
  const { w, name, kids, year, type } = ctx;
  const line = (label, value, note = null) => value && el("div", { class: "line" }, el("span", {}, el("b", {}, label), note ? el("small", { dir: "auto" }, note) : null), el("span", { class: "val" }, value));
  const part = (title, ...lines) => { const l = lines.flat().filter(Boolean); return l.length ? el("section", {}, el("h2", {}, title), ...l) : null; };
  const place = R.rankFor(w, { kids });
  const awards = R.awardsFor(w, { kids });
  const devices = w.byDevice || [];
  const all = devices.reduce((n, d) => n + d.sec, 0);
  const share = button(canShare() ? "Share the picture" : "Save the picture", ctx.share, { "data-ui": "wrapped.share" });
  screen.replaceChildren(el("header", { class: "page-head" }, el("div", {}, el("h1", { class: "page-title" }, `Your ${year} in numbers`), el("p", { class: "page-sub" }, `Since ${day(w.since, { month: "long", day: "numeric", year: "numeric" })}`)),
    el("div", { class: "room-do" }, el("button", { type: "button", class: "btn btn-primary focusable", "data-ui": "wrapped.story", html: `${icons.play}<span>Play the show</span>`, onclick: () => ctx.show() }), share)),
  el("div", { class: "numbers" },
    part("Time",
      line("Watched", R.fmtH(w.totalSec), R.hoursFelt(w.totalSec).lines[0]), line("Sittings", w.plays.toLocaleString("en")), line("Nights", String(w.activeDays)),
      w.bestStreak > 1 && line("Longest streak", many(w.bestStreak, "night"), w.streak && `${day(w.streak.from)} to ${day(w.streak.to)}`),
      w.longestSession && line("Longest sitting", R.fmtH(w.longestSession.watchedSec), w.longestSession.title),
      w.biggestDay && line("Biggest day", R.fmtH(w.biggestDay.sec), day(w.biggestDay.day)),
      place && line("On this Aurora", `${R.ordinal(place.rank)} of ${place.of}`, "By hours watched")),
    part("Watched the most", (w.topTitles || []).slice(0, 5).map((t) => el("div", { class: "line" }, el("span", { class: "add-pic" }, t.poster ? posterImg(t.poster, "", "card-poster", "card-fallback", { w: 92 }) : null), el("b", { dir: "auto" }, t.name), el("span", { class: "val" }, R.fmtH(t.sec))))),
    w.topGenres && w.topGenres.length ? part("Genres", genreLines(w)) : null,
    part("When",
      w.byWeekday && line("Most on", `${R.DAYS[w.topWeekday]}s`), R.primeHour(w) != null && line("Most around", R.hourLabel(R.primeHour(w))), w.lateNightSessions > 0 && line("Started after midnight", many(w.lateNightSessions, "time")),
      devices.map((d) => line({ Mobile: "On a phone", TV: "On a TV", Desktop: "On a computer", Tablet: "On a tablet", "?": "Somewhere else" }[d.name] || d.name, `${Math.round(R.share(d.sec, all) * 100)}%`))),
    part("You are", line(type.name, " ", type.verdict)),
    awards.length ? part(kids ? "Gold stars" : "Awards", awardList(awards)) : null,
    part(kids ? "Well done" : "And we need to talk", R.interventionFor(w, name, { kids }).map((t) => el("p", { class: "numbers-say", dir: "auto" }, t)))));
};

export const renderWrapped = async (root) => {
  const screen = el("div", { class: "screen wrapped" });
  root.append(screen);
  const { profile } = state;
  let w;
  try { w = await api.wrapped(profile.id); }
  catch { return screen.append(emptyState({ title: "Can't reach Aurora", text: "Check your connection, or give it a moment.", action: { label: "Try again", onclick: () => { screen.remove(); renderWrapped(root); } } })); }
  if (!screen.isConnected) return;
  if (!w || w.empty) return screen.append(emptyState({ title: "Your sky is still dark", text: "Watch a few things, and your year shows up here.", action: { label: "Find something", onclick: () => navigate("#/") } }));

  const kids = isKids();
  let stop = null;
  let card = null;
  const ctx = {
    w, kids, name: profile.name, type: R.viewerType(w, { kids }), year: new Date().getMonth() === 0 ? new Date().getFullYear() - 1 : new Date().getFullYear(),
    card: () => (card = card || paintCard(ctx).catch(() => null)),
    show: () => { leave(); scrollTo(0, 0); stop = playShow(screen, ctx); },
    numbers: () => { leave(); showNumbers(screen, ctx); scrollTo(0, 0); },
    share: async (e) => {
      const btn = e.currentTarget;
      setBusy(btn, true);
      const r = await shareCard(await ctx.card(), { filename: `aurora-wrapped-${ctx.year}.png`, text: `My ${ctx.year}: ${R.fmtH(w.totalSec)} watched. I'm ${ctx.type.name}.` });
      setBusy(btn, false);
      if (r === "saved") toast("The picture is in your downloads."); else if (r === "no") toast("The picture couldn't be saved.");
    },
  };
  const leave = () => { if (stop) stop(); stop = null; };
  untilLeave(leave);
  if (reducedMotion()) ctx.numbers(); else ctx.show();
};
