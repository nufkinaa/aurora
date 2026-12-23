// Which episodes of a show go onto this device: one line an episode, the next three ticked,
// one button. The ones on the server download now, one after another; the others when they
// are ready (a wish, offlineWish.js). Nothing is ever removed by it.
//   openChooser(show, { from })   show: { title, id (library id, or null), imdbId, poster,
//                                 seasons: [{ number, episodes: [{ season, episode, title, released, local }] }] }
//                                 from: { season, episode }, the next one to watch
import { el, icons, toast, fmtBytes, fmtDuration, openDialog } from "./ui.js";
import { progressFor } from "./state.js";
import * as offline from "./offline.js";
import * as wishes from "./offlineWish.js";
import { mark, copyHere, leaving, whenIndexed, words } from "./offlineUi.js";
import { saveSeveral, sayBatch } from "./offlineButtons.js";

// the server's own rates for a smaller copy (src/media/offline.js KBPS), video + sound
const KBPS = { 720: 2228, 480: 1078 };
const PRETICK = 3;
const FITS = 1.05; // (a little to spare)
// what a size usually comes to: 0 the file itself, else bytes a second (offline.js takesHere asks the server)
export const usualTakes = (quality) => ({ own: true, rate: quality === "original" || quality === "1080" ? 0 : (KBPS[quality] || KBPS[720]) * 1000 / 8 });
export const bytesAt = (row, { own, rate }, typical = 0) =>
  (rate ? Math.min((own && row.sizeBytes) || Infinity, Math.round(rate * (row.duration || typical))) : row.sizeBytes || 0);
// saved | saving | wished | ready (on the server) | later (not yet)
export const standing = ({ here, job, wish, onServer }) =>
  here ? "saved" : job ? "saving" : wish ? "wished" : onServer ? "ready" : "later";
const tickable = (st) => st === "ready" || st === "later";

export const openChooser = async (show, { from = null } = {}) => {
  if (!offline.available()) return;
  await whenIndexed();
  const seasons = (show.seasons || []).filter((s) => Number(s.number) > 0 && (s.episodes || []).length);
  if (!seasons.length) return void toast("No episodes yet");
  const today = new Date().toISOString().slice(0, 10);
  const lengths = seasons.flatMap((s) => s.episodes).map((e) => (e.local && e.local.duration) || 0).filter((x) => x > 0).sort((a, b) => a - b);
  const typical = lengths.length ? lengths[Math.floor(lengths.length / 2)] : 45 * 60;
  const finished = (r) => { const p = r.local && progressFor(r.local.id); return !!(p && (p.finished || (p.duration > 0 && p.position / p.duration > 0.95))); };
  const rowOf = (e) => {
    const local = e.local && e.local.id ? e.local : null;
    const j = local ? offline.jobFor(local.id) : null;
    const job = j && j.state !== "failed" ? j : null;
    const w = !local && show.imdbId ? wishes.wishFor({ type: "show", imdbId: show.imdbId, season: e.season, episode: e.episode }) : null;
    const r = {
      key: `${e.season}x${e.episode}`, season: e.season, episode: e.episode, local, job,
      title: e.title || (local && local.title) || `Episode ${e.episode}`,
      duration: (local && local.duration) || 0, sizeBytes: (local && local.sizeBytes) || 0,
      aired: !e.released || String(e.released).slice(0, 10) <= today,
    };
    r.st = standing({ here: !!(local && copyHere(local.id) && !leaving(local.id)), job, wish: w && w.state !== "failed", onServer: !!local });
    return r;
  };
  const rows = seasons.flatMap((s) => s.episodes.map(rowOf));
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const start = (from && rows.find((r) => r.season === from.season && r.episode === from.episode)) || rows.find((r) => r.local && !finished(r)) || rows[0];
  let season = start.season;
  const ticked = new Set(rows.slice(rows.indexOf(start)).filter((r) => tickable(r.st) && !finished(r)).slice(0, PRETICK).map((r) => r.key));
  const size = offline.preferredQuality() === "ask" ? "720" : offline.preferredQuality();
  let free = 0;
  let takes = usualTakes(size);
  let touched = false;

  const tabs = el("div", { class: "words", role: "tablist", "aria-label": "Season" });
  const list = el("div", { class: "pick-list", role: "group", "aria-label": "Episodes" });
  const all = el("button", { type: "button", class: "link-btn focusable", "data-ui": "offline.choose.all" });
  const note = el("p", { class: "pick-note", "aria-live": "polite" });
  const go = el("button", { type: "button", class: "btn btn-primary focusable", "data-ui": "offline.choose.save" });
  const inSeason = () => rows.filter((r) => r.season === season && tickable(r.st));
  const whatOf = (r) =>
    r.st === "saved" ? "On this device"
      : r.st === "saving" ? words(r.job.state, r.job.pct, r.job.why)
        : r.st === "wished" || r.st === "later" ? (r.aired ? "Downloads when it's ready" : "Downloads when it's out")
          : [r.duration ? fmtDuration(r.duration) : null, finished(r) ? "Watched" : null].filter(Boolean).join(" · ");
  const rowNode = (r) => {
    const can = tickable(r.st);
    return el(can ? "button" : "div", {
      type: can ? "button" : null, class: `line${can ? " focusable" : " still"}`, "data-key": r.key, "data-st": r.st,
      ...(can ? { role: "checkbox", "aria-checked": String(ticked.has(r.key)), "data-ui": "offline.choose.pick", onclick: (e) => { touched = true; if (!ticked.delete(r.key)) ticked.add(r.key); e.currentTarget.setAttribute("aria-checked", String(ticked.has(r.key))); sum(); } } : {}),
    },
      el("span", { class: "line-words" }, el("b", { dir: "auto" }, `${r.episode}. ${r.title}`), el("small", {}, whatOf(r))),
      can ? el("i", { class: "tick", html: icons.check, "aria-hidden": "true" }) : mark(r.st === "saved" ? "saved" : "waiting"));
  };
  const sum = () => {
    const picked = rows.filter((r) => ticked.has(r.key));
    const bytes = picked.reduce((n, r) => n + bytesAt(r, takes, typical), 0);
    const full = free > 0 && bytes * FITS > free;
    note.textContent = !picked.length ? "" : full ? `About ${fmtBytes(bytes)}. There is room for ${fmtBytes(free)}.` : `About ${fmtBytes(bytes)}`;
    note.classList.toggle("bad", full);
    go.textContent = picked.length ? `Download ${picked.length}` : "Download";
    go.disabled = !picked.length;
    const mine = inSeason();
    all.hidden = mine.length < 2;
    all.textContent = mine.every((r) => ticked.has(r.key)) ? "Take off all" : `All ${mine.length}`;
  };
  const paint = () => {
    tabs.replaceChildren(...seasons.map((s) => el("button", { type: "button", class: "focusable", role: "tab", "aria-selected": String(s.number === season), "data-ui": "offline.choose.season", onclick: () => { season = s.number; paint(); } }, `Season ${s.number}`)));
    list.replaceChildren(...rows.filter((r) => r.season === season).map(rowNode));
    const at = tabs.querySelector('[aria-selected="true"]');
    if (at && at.scrollIntoView) requestAnimationFrame(() => at.scrollIntoView({ block: "nearest", inline: "center" }));
    sum();
  };
  const marks = () => { for (const n of list.querySelectorAll('[role="checkbox"]')) n.setAttribute("aria-checked", String(ticked.has(n.dataset.key))); };
  all.onclick = () => {
    const mine = inSeason();
    const off = mine.every((r) => ticked.has(r.key));
    for (const r of mine) { if (off) ticked.delete(r.key); else ticked.add(r.key); }
    touched = true;
    marks();
    sum();
  };
  const dlg = openDialog({
    title: "Download episodes", sub: show.title, size: "m", cls: "pick-many",
    body: [el("div", { class: "pick-top" }, tabs, all), list],
    actions: [note, go],
    focus: () => list.querySelector('[aria-checked="true"]') || list.querySelector("button.line") || go,
  });
  go.onclick = () => { dlg.close("ok"); run(show, [...ticked].map((k) => byKey.get(k)).filter(Boolean).sort((a, b) => a.season - b.season || a.episode - b.episode)); };
  paint();
  // the room there is, and what one of them really takes here; what does not fit does not stay ticked by itself
  const one = rows.find((r) => ticked.has(r.key) && r.local && r.duration) || rows.find((r) => r.st === "ready" && r.duration);
  Promise.all([offline.storageSummary().catch(() => null), one ? offline.takesHere(one.local.id, size, one.duration).catch(() => null) : null]).then(([s, said]) => {
    if (s && s.quota) free = s.free;
    if (said) takes = said;
    if (free && !touched) {
      let used = 0;
      [...ticked].forEach((k, i) => { used += bytesAt(byKey.get(k), takes, typical); if (i && used * FITS > free) ticked.delete(k); });
      marks();
    }
    sum();
  });
};

// The size is asked with the first one (when it never was); the ones still to come are asked
// for at the same size.
const run = async (show, picked) => {
  const later = picked.filter((r) => r.st === "later").map((r) => ({ type: "show", imdbId: show.imdbId, season: r.season, episode: r.episode, title: r.title, showTitle: show.title, poster: show.poster || undefined }));
  const items = picked.filter((r) => r.st === "ready").map((r) => ({ ...r.local, showTitle: show.title, showId: show.id || r.local.showId || null, season: r.season, episode: r.episode, title: r.title }));
  const wish = async (quality) => { for (const t of later) await wishes.addWish(t, quality).catch(() => {}); };
  if (!items.length) {
    const first = await wishes.askWish(later.shift()).catch(() => null);
    return first && wish(first.quality);
  }
  const of = ` of ${show.title}`;
  return saveSeveral(items, { onSize: wish }).then((k) => sayBatch(k, null, { of }), (e) => sayBatch((e && e.done) || 0, e, { of }));
};
