// Downloads: what you asked for and what is on this device, on one page.
//   On its way       server downloads of yours, copies onto this device, and what waits for the
//                    server (offlineWish.js): when it is ready, and one track
//   Ready to watch   what the server fetched for you; it leaves when it is watched
//   On this device   the offline copies: a poster plays, its menu removes (with Undo)
// "Fill up for a trip" is offlinePack.js. With no server the same page holds what is here.
import { el, icons, posterImg, fmtBytes, toast, emptyState, openDialog } from "../ui.js";
import { navigate, untilLeave } from "../router.js";
import { api } from "../api.js";
import { state, viewer, downloads, myDownloads, readyToWatch, progressFor } from "../state.js";
import { onMessage } from "../ws.js";
import { ls } from "../store.js";
import { openMenu } from "../menu.js";
import { attachHold } from "../hold.js";
import * as offline from "../offline.js";
import * as wishes from "../offlineWish.js";
import { onDownloads, linesOf } from "../offlineButtons.js";
import { leaving, removeCopies, keepCopies, words, failWords } from "../offlineUi.js";
import { askCancelDownload } from "../dlcancel.js";
import { yourFilesSection } from "../localview.js";
import { sinceWords } from "../settings/lines.js";

const DAY = 86400e3;
const FAILED_FOR = 7 * DAY; // a failed one is forgotten
const FEW = 6; // on their way, before "All 40"
const ENDED = ["error", "declined", "canceled"];
const ms = (iso) => Date.parse(iso) || 0;
const byAt = (a, b) => ms(a.at) - ms(b.at);

// ---------- words ----------
const about = (secs) => {
  if (secs < 50) return "in a moment";
  const m = Math.max(1, Math.round(secs / 60));
  if (m < 10) return `in about ${m} minute${m === 1 ? "" : "s"}`;
  if (m < 60) return `in about ${Math.round(m / 5) * 5} minutes`;
  const h = Math.round(m / 60);
  return h <= 24 ? `in about ${h === 1 ? "an hour" : `${h} hours`}` : "in a day or more";
};
const left = (secs) => (secs < 60 ? "Less than a minute left" : secs < 3600 ? `${Math.round(secs / 60)} min left` : `${Math.floor(secs / 3600)} h ${Math.round((secs % 3600) / 60)} min left`);
const size = (b) => (b >= 1e10 ? `${Math.round(b / 1e9)} GB` : fmtBytes(b));
const nameOfJob = (j) => (j.label || j.title || "").replace(/ — another version$/, "");
const when = (j) => {
  if (j.status === "done") return "Almost ready";
  if (j.status === "pending") return `Waiting for ${state.adminName || "the admin"} to say yes`;
  if (j.status === "approved") return j.retryAt ? "No copy yet. Aurora keeps looking." : "Waiting for its turn";
  if (j.replaceWait) return "Ready. It takes over when nobody is watching the old one.";
  if (j.phase === "copying") return "Almost ready";
  if (j.heldBack) return "Waiting a moment for something being watched";
  if (Number.isFinite(j.etaSec)) return `Ready ${about(j.etaSec)}`;
  return j.progress > 0 ? "Getting it" : "Looking for a good copy";
};
const shareOf = (j) => (j.status !== "downloading" ? 0 : j.phase === "copying" ? 1 : j.progress || 0);
const savingWords = (j) => (j.state === "saving" && j.eta > 0 ? left(j.eta) : j.state === "saving" ? "Coming onto this device" : j.state === "failed" ? failWords(j.error) : words(j.state, j.pct, j.why));

// ---------- pieces ----------
const pic = (src, name, cls, w) => el("span", { class: cls }, src ? posterImg(src, name, "card-poster", "card-fallback", { w }) : el("span", { class: "card-fallback" }, name));
const more = (label, lines) => {
  const b = el("button", { type: "button", class: "icon-btn focusable", "aria-label": `More about ${label}`, "data-ui": "downloads.more", html: icons.more, onclick: () => openMenu(b, lines(), { label, title: label }) });
  return b;
};
const section = (title, cls, side = null) => {
  const body = el("div", { class: cls });
  const node = el("section", { class: "dl", hidden: true }, el("div", { class: "dl-head" }, el("h2", {}, title), side), body);
  return { node, body };
};
// A list kept in step without drawing it again: a node a key, made once, updated in place.
const keep = (host, rows, make, update) => {
  const have = host._kept || (host._kept = new Map());
  const keys = new Set(rows.map((r) => r.key));
  for (const [k, n] of have) if (!keys.has(k)) { n.remove(); have.delete(k); }
  rows.forEach((r, i) => {
    let n = have.get(r.key);
    if (!n) have.set(r.key, (n = make(r)));
    update(n, r);
    if (host.children[i] !== n) host.insertBefore(n, host.children[i] || null);
  });
};

// a thing on its way: its picture, when, how far
const makeMoving = (r) => {
  const note = el("small", {});
  const track = el("span", { class: "track", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-label": r.name }, el("i"));
  const n = el("div", { class: "dl-row", "data-key": r.key }, pic(r.cover, r.name, "dl-pic", 92),
    el("div", { class: "dl-words" }, el("b", { dir: "auto" }, r.name), note, track), more(r.name, () => n._row.lines()));
  n._note = note;
  n._track = track;
  return n;
};
const setMoving = (n, r) => {
  n._row = r;
  if (n._note.textContent !== r.note) n._note.textContent = r.note;
  n._track.style.setProperty("--p", r.share.toFixed(4));
  n._track.classList.toggle("idle", !r.share); // (not started: no empty bar, its place kept)
  n._track.setAttribute("aria-valuenow", String(Math.round(r.share * 100)));
};

// a poster that plays
const makeCard = (r) => {
  const track = el("span", { class: "track" }, el("i"));
  const name = el("div", { class: "card-name", dir: "auto" }, r.name);
  const meta = el("div", { class: "card-meta" });
  const n = el("button", { type: "button", class: "card focusable", "data-key": r.key, "data-ui": r.ui, onclick: () => n._row.open() },
    pic(r.cover, r.name, "card-pic", 200),
    el("div", { class: "card-words", "aria-hidden": "true" }, name, meta,
      el("span", { class: "card-more", role: "button", "data-ui": "downloads.more", html: icons.more, onpointerdown: (e) => e.stopPropagation(), onclick: (e) => { e.stopPropagation(); menu(e.currentTarget); } })));
  n.querySelector(".card-pic").append(track);
  const menu = (anchor, extra = {}) => openMenu(anchor, n._row.lines(), { label: r.name, title: r.name, ...extra });
  attachHold(n, (at) => menu(n, { at, keys: !at }));
  Object.assign(n, { _meta: meta, _track: track, _name: name });
  return n;
};
const setCard = (n, r) => {
  n._row = r;
  if (n._meta.textContent !== r.meta) n._meta.textContent = r.meta;
  n._track.hidden = !r.share;
  n.classList.toggle("has-track", !!r.share);
  n._track.style.setProperty("--p", (r.share || 0).toFixed(4));
  n.setAttribute("aria-label", [r.name, r.meta].filter(Boolean).join(", "));
};

// ---------- a failed one: one line, and what to do ----------
const failedLine = (j) => {
  const name = nameOfJob(j);
  if (j.replaces) return `No other version of ${name} yet`;
  if (j.status === "declined") return `${state.adminName || "The admin"} said no to ${name}`;
  if (j.status === "canceled") return `${state.adminName || "The admin"} stopped ${name}`;
  return `Couldn't find ${name}`;
};
const titlePage = (j) => (j.imdbId ? `#/discover/${j.type === "show" ? "series" : "movie"}/${j.imdbId}` : null);
const again = async (j) => {
  const page = titlePage(j);
  if (!j.infoHash) return page && navigate(page);
  try {
    const r = await api.requestDownload({
      infoHash: j.infoHash, fileIdx: j.fileIdx, type: j.type, imdbId: j.imdbId, title: j.title, label: j.label, poster: j.poster, quality: j.quality,
      sizeBytes: j.sizeBytes || 0, season: j.season || null, episode: j.episode || null, provider: j.provider || null, release: j.release || null, profile: state.profile.id,
    });
    if (r.error) throw new Error(r.error);
    forget(j);
  } catch { if (page) navigate(page); else toast("That didn't work. Try again in a moment."); }
};
const wanted = (j) => ({ type: j.type, imdbId: j.imdbId, season: j.season, episode: j.episode, jobId: j.id, title: nameOfJob(j), showTitle: j.type === "show" ? j.title : undefined, poster: j.poster });
const forget = (j) => { downloads.delete(j.id); dispatchEvent(new Event("aurora-downloads-local")); api.downloadDismiss(j.id, state.profile.id).catch(() => {}); };

export const renderDownloads = async (root) => {
  const can = offline.available();
  const screen = el("div", { class: "screen downloads" });
  const online = () => !state.noServer && navigator.onLine !== false;
  const trip = can ? el("button", { type: "button", class: "btn small focusable", "data-ui": "downloads.trip", hidden: true, onclick: () => import("../offlinePack.js").then((m) => m.openTrip()) }, "Fill up for a trip") : null;
  const down = el("p", { class: "dl-note", role: "status", hidden: true }, "No connection. What's on this device still plays. ", el("button", { type: "button", class: "link-btn focusable", onclick: () => location.reload() }, "Try again"));
  const failed = el("div", { class: "dl-failed" });
  const moving = section("On its way", "dl-list");
  let folded = true; // the first few, until all are asked for
  const all = el("button", { type: "button", class: "btn small quiet focusable set-all", hidden: true, "data-ui": "downloads.all", onclick: () => { folded = false; paint(); } });
  moving.body.after(all);
  const ready = section("Ready to watch", "dl-cards");
  const clear = el("button", { type: "button", class: "link-btn focusable", hidden: true, "data-ui": "downloads.clearwatched" });
  const here = section("On this device", "dl-cards", clear);
  const roomWords = el("span", {});
  const roomTrack = el("span", { class: "track", "aria-hidden": "true" }, el("i"));
  const room = el("div", { class: "dl-room", hidden: true }, roomTrack, roomWords);
  const safari = el("p", { class: "dl-note", hidden: true });
  here.body.before(room, safari);
  const nothing = el("div", { hidden: true });
  const files = yourFilesSection();
  // (its parts stand one above the other: they come together, once both lists were read)
  const body = el("div", { class: "dl-page", hidden: true }, down, moving.node, failed, ready.node, here.node, nothing, files);
  root.append(screen);
  screen.append(el("div", { class: "page-head" }, el("h1", { class: "page-title" }, "Downloads"), trip), body);

  // ---------- what the server fetches ----------
  const serverRows = () => myDownloads().filter((j) => !j.smart && (["pending", "approved", "downloading"].includes(j.status) || (j.status === "done" && !j.libraryId))).sort((a, b) => (b.status === "downloading") - (a.status === "downloading") || byAt(a, b)).map((j) => ({
    key: `s:${j.id}`, name: nameOfJob(j), cover: j.poster, note: when(j), share: shareOf(j),
    lines: () => [
      can && j.imdbId && !wishes.wishFor(wanted(j)) && { icon: icons.downloadDevice, label: "Download when it's ready", sub: "Onto this device", do: () => wishes.askWish(wanted(j)).catch(() => toast("That didn't work. Try again.")), ui: "downloads.offline.wish" },
      titlePage(j) && { icon: icons.info, label: "About this title", to: titlePage(j), ui: "downloads.open" },
      j.status !== "done" && { icon: icons.close, label: "Stop getting it", do: () => askCancelDownload(j), ui: "downloads.cancel" }],
  }));
  const copyRows = () => offline.listJobs().map((j) => {
    const it = j.item || {};
    return { key: `d:${j.id}`, name: it.showTitle ? `${it.showTitle} S${it.season} E${it.episode}` : j.title || it.title, cover: it.cover || j.cover, note: savingWords(j), share: j.pct || 0, lines: () => linesOf(it.id ? it : { ...it, id: j.id }) };
  });
  const wishRows = () => wishes.listWishes().filter((w) => !w.parentId && w.state !== "ready").map((w) => ({
    key: `w:${w.id}`, cover: w.poster, share: 0,
    name: w.showTitle ? (w.scope === "title" ? `${w.showTitle} S${w.season} E${w.episode}` : w.showTitle) : w.title || "",
    note: w.state === "failed" ? "It didn't download" : w.scope === "title" ? "Downloads when it's ready" : "New episodes download by themselves",
    lines: () => [{ icon: icons.close, label: "Stop", do: () => wishes.removeWish(w.id), ui: "download.unwish" }],
  }));
  const came = (at) => { const w = sinceWords(ms(at)); return w.charAt(0).toUpperCase() + w.slice(1); };
  const seasonEp = (j) => (j.season != null && j.episode != null ? `S${j.season} E${j.episode}` : "");
  const readyRows = () => {
    const groups = new Map();
    for (const j of readyToWatch()) {
      const k = j.type === "show" ? j.imdbId || j.title : j.id;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(j);
    }
    return [...groups].map(([k, js]) => {
      js.sort((a, b) => (a.season || 0) - (b.season || 0) || (a.episode || 0) - (b.episode || 0));
      const j = js[0];
      const p = progressFor(j.libraryId);
      const play = () => { if (!j.seenAt) api.downloadSeen(j.id, state.profile.id).catch(() => {}); navigate(`#/play/${j.libraryId}`); };
      const ep = seasonEp(j);
      return {
        key: k, at: Math.max(...js.map((x) => ms(x.doneAt))), name: j.type === "show" ? j.title : nameOfJob(j), cover: j.poster, ui: "downloads.play", open: play,
        meta: js.length > 1 ? `${js.length} episodes` : ep || (p && p.position > 10 ? "" : came(j.doneAt)), share: p && p.duration > 0 && p.position > 10 ? p.position / p.duration : 0,
        lines: () => [
          { icon: icons.play, label: js.length > 1 ? `Play ${ep}` : "Play", do: play, ui: "downloads.play" },
          titlePage(j) && { icon: icons.info, label: "About this title", to: titlePage(j), ui: "downloads.open" },
          can && js.length === 1 && { icon: icons.downloadDevice, label: "Download to this device", do: () => bring(j), ui: "downloads.save" }],
      };
    }).sort((a, b) => b.at - a.at);
  };
  const bring = async (j) => {
    try { (await import("../offlineButtons.js")).download(await api.item(j.libraryId)); } catch { toast("That didn't work. Try again."); }
  };

  // ---------- what is on this device ----------
  let copies = []; // the offline copies this person may see, and what is known of each (out: being removed)
  let watched = [];
  const placeOf = (it, queued) => {
    const p = progressFor(it.id);
    const q = queued.get(it.id);
    return q && (!p || (q.at || 0) >= (p.updatedAt || 0)) ? q.position : p && !p.finished ? p.position : 0;
  };
  const facts = (it) => [it.done ? "Watched" : it.pos > 10 && it.duration > it.pos ? `${Math.max(1, Math.round((it.duration - it.pos) / 60))} min left` : null, it.sizeBytes ? fmtBytes(it.sizeBytes) : null].filter(Boolean).join(" · ");
  const play = (it) => navigate(`#/play/${it.id}?offline=1`);
  const copyCards = () => {
    const groups = new Map();
    for (const it of copies.filter((c) => !c.out)) {
      const k = it.showTitle && it.season != null ? it.showId || it.showTitle : it.id;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(it);
    }
    return [...groups].map(([key, eps]) => {
      const it = eps[0];
      const show = !!(it.showTitle && it.season != null);
      eps.sort((a, b) => (a.season || 0) - (b.season || 0) || (a.episode || 0) - (b.episode || 0));
      const going = eps.find((e) => e.pos > 10);
      const lastSeen = eps.map((e) => e.done).lastIndexOf(true);
      const next = going || eps.slice(lastSeen + 1).find((e) => !e.done) || eps.find((e) => !e.done) || eps[0];
      const bytes = eps.reduce((n, e) => n + (e.sizeBytes || 0), 0);
      const name = show ? it.showTitle : it.title;
      const one = eps.length === 1;
      const remove = () => removeCopies(eps.map((e) => e.id), `Removed ${one ? (show ? `${name} S${it.season} E${it.episode}` : name) : `${eps.length} episodes of ${name}`}`);
      return {
        key, name, cover: it.cover, ui: "saved.play", share: next.pos > 10 && next.duration ? next.pos / next.duration : 0,
        rank: going ? 0 : eps.every((e) => e.done) ? 2 : 1, at: Math.min(...eps.map((e) => e.savedAt || 0)),
        meta: one ? [show ? `S${it.season} E${it.episode}` : null, facts(it)].filter(Boolean).join(" · ") : `${eps.length} episodes · ${fmtBytes(bytes)}`,
        open: () => (one ? play(it) : openShow(key)),
        lines: () => [
          { icon: icons.play, label: one ? "Play" : `Play S${next.season} E${next.episode}`, do: () => play(next), ui: "saved.play" },
          !one && { icon: icons.episodes, label: "Episodes", do: () => openShow(key), ui: "saved.episodes" },
          { icon: icons.trash, label: one ? "Remove from this device" : "Remove them all", do: remove, ui: "saved.remove" }],
        eps, next,
      };
    }).sort((a, b) => a.rank - b.rank || b.at - a.at);
  };
  // A show's episodes that are here: a press plays one, the x takes it off (and Undo, in its
  // place, brings it back until the copy is really gone).
  let repaintShow = null;
  const openShow = (key) => {
    const list = el("div", {});
    const make = (r) => {
      const it = r.it;
      const name = `S${it.season} E${it.episode}`;
      const small = el("small", {});
      const x = el("button", { type: "button", class: "icon-btn focusable", "aria-label": `Remove ${name}`, "data-ui": "saved.remove", html: icons.close, onclick: () => { removeCopies([it.id]); undo.focus({ preventScroll: true }); } });
      const undo = el("button", { type: "button", class: "btn small quiet focusable", hidden: true, onclick: () => { keepCopies([it.id]); x.focus({ preventScroll: true }); } }, "Undo");
      const n = el("div", { class: "line pair" }, el("button", { type: "button", class: "line-go-main focusable", "data-ui": "saved.play", onclick: () => { dlg.close("ok"); play(it); } }, el("b", { dir: "auto" }, `${name}${it.title && it.title !== it.showTitle ? ` · ${it.title}` : ""}`), small), undo, x);
      n._set = (now) => { small.textContent = now.out ? "Removed" : facts(now); n.toggleAttribute("data-out", !!now.out); undo.hidden = !now.out; x.hidden = !!now.out; };
      return n;
    };
    const paintShow = () => {
      const eps = copies.filter((c) => (c.showId || c.showTitle) === key).sort((a, b) => (a.season || 0) - (b.season || 0) || (a.episode || 0) - (b.episode || 0));
      if (!eps.length) return dlg.close();
      keep(list, eps.map((it) => ({ key: it.id, it })), make, (n, r) => n._set(r.it));
    };
    const dlg = openDialog({ title: copies.find((c) => (c.showId || c.showTitle) === key).showTitle, sub: "On this device", size: "s", cls: "pick-one", body: list, focus: () => list.querySelector("button"), onClose: () => { repaintShow = null; } });
    repaintShow = paintShow;
    paintShow();
  };

  let gen = 0;
  const readCopies = async () => {
    if (!can) return;
    const mine = ++gen;
    const who = viewer();
    const [all, sum, seen, queued, kept] = await Promise.all([
      offline.listSavedFor(who), offline.storageSummary().catch(() => null), offline.watchedCopies(who).catch(() => ({ copies: [] })),
      offline.queuedProgress().catch(() => []), offline.persistState().catch(() => "unknown")]);
    if (mine !== gen || !screen.isConnected) return;
    const done = new Set((seen.copies || []).map((c) => c.id));
    const q = new Map(queued.map((r) => [r.itemId, r]));
    copies = all.map((it) => ({ ...it, out: leaving(it.id), done: done.has(it.id), pos: done.has(it.id) ? 0 : placeOf(it, q) }));
    const staying = copies.filter((c) => !c.out);
    watched = staying.filter((c) => c.done);
    const bytes = staying.reduce((n, c) => n + (c.sizeBytes || 0), 0);
    room.hidden = !staying.length;
    roomTrack.hidden = !(sum && sum.quota);
    roomTrack.style.setProperty("--p", sum && sum.quota ? (bytes / Math.max(1, bytes + sum.free)).toFixed(4) : 0);
    roomWords.textContent = `${size(bytes)} used${sum && sum.quota ? `, room for ${size(sum.free)}` : ""}`;
    clear.hidden = !watched.length;
    clear.textContent = `Remove ${watched.length} watched`;
    // the browser may clear a site's copies: said once, with what keeps them
    const mayClear = staying.length && ((sum && sum.safariMayClear) || kept === "may-clear") && ls.get("aurora-offline-note-seen") !== "1";
    safari.hidden = !mayClear;
    if (mayClear && !safari.firstChild) safari.append(sum && sum.safariMayClear ? "Safari clears these after a week without a visit. Add Aurora to the Home Screen to keep them. " : "This browser may clear these when the device is full. Install Aurora to keep them. ",
      el("button", { type: "button", class: "link-btn focusable", onclick: () => { ls.set("aurora-offline-note-seen", "1"); safari.hidden = true; } }, "OK"));
    paint();
  };
  clear.onclick = () => removeCopies(watched.map((c) => c.id), watched.length === 1 ? "Removed 1 watched" : `Removed ${watched.length} watched`);

  // ---------- drawing ----------
  let known = !can; // the copies have been read (nothing is called empty before)
  let waited = false; // (a slow server does not keep back what is here)
  setTimeout(() => { waited = true; if (screen.isConnected) paint(); }, 1200);
  const paint = () => {
    const net = online();
    const read = !net || !state.profile || state.downloadsFailed !== null;
    body.hidden = !(known && (read || waited));
    if (trip) trip.hidden = !(net && state.profile);
    down.hidden = net;
    const going = [...(can ? copyRows() : []), ...(state.noServer ? [] : serverRows()), ...(can && !state.noServer ? wishRows() : [])];
    moving.node.hidden = !going.length;
    const few = folded && going.length > FEW + 2 ? going.slice(0, FEW) : going;
    all.hidden = few === going;
    all.textContent = `All ${going.length}`;
    keep(moving.body, few, makeMoving, setMoving);
    const dead = state.noServer ? [] : myDownloads().filter((j) => !j.smart && ENDED.includes(j.status) && !(j.status === "canceled" && j.canceledBy !== "admin") && Date.now() - ms(j.resolvedAt || j.doneAt || j.at) < FAILED_FOR).sort(byAt);
    keep(failed, dead.map((j) => ({ key: j.id, j })), ({ j }) => el("div", { class: "line", role: "status" }, el("span", { class: "line-words", dir: "auto" }, failedLine(j)),
      j.status !== "declined" && el("button", { type: "button", class: "btn small quiet focusable", "data-ui": "downloads.retry", onclick: (e) => { e.currentTarget.disabled = true; again(j); } }, j.replaces ? "Choose another" : "Try again"),
      el("button", { type: "button", class: "icon-btn focusable", "aria-label": "Take this off the page", "data-ui": "downloads.remove", html: icons.close, onclick: () => forget(j) })), () => {});
    const done = state.noServer ? [] : readyRows();
    ready.node.hidden = !done.length;
    keep(ready.body, done, makeCard, setCard);
    const mine = copyCards();
    here.node.hidden = !mine.length;
    keep(here.body, mine, makeCard, setCard);
    if (repaintShow) repaintShow();
    const empty = known && read && !going.length && !dead.length && !done.length && !mine.length;
    nothing.hidden = !empty;
    if (empty) nothing.replaceChildren(state.downloadsFailed && net
      ? emptyState({ title: "Couldn't load your downloads", text: "Aurora didn't answer. It tries again by itself." })
      : emptyState({
        title: "Nothing here yet",
        text: can ? "Download a film or an episode and it plays here, even without internet." : "What you ask Aurora to get shows up here.",
        hint: can ? null : "To keep films on this device, open Aurora at its secure address.",
        action: net ? { label: "Find something", onclick: () => navigate("#/movies"), ui: "downloads.find" } : null,
      }));
  };
  // Progress comes every second or two a download: one paint a frame, however many came.
  let due = 0;
  const soon = () => { if (!due) due = requestAnimationFrame(() => { due = 0; if (screen.isConnected) paint(); }); };
  paint();
  // (looked at: the dot on your face goes out)
  const looked = () => { ls.set("aurora-ready-looked", String(Date.now())); dispatchEvent(new Event("aurora-news")); };
  looked();
  untilLeave(looked);
  await readCopies().catch(() => {});
  known = true;
  if (!screen.isConnected) return;
  paint();

  for (const type of ["download_update", "download_removed", "downloads_read"]) untilLeave(onMessage(type, (m) => {
    if (type === "download_update" && m.job) downloads.set(m.job.id, m.job);
    if (type === "download_removed" && m.id) downloads.delete(m.id);
    soon();
  }));
  addEventListener("aurora-downloads-local", soon);
  untilLeave(() => removeEventListener("aurora-downloads-local", soon));
  untilLeave(wishes.onWishes(soon));
  if (can) {
    let n = offline.listJobs().length;
    untilLeave(onDownloads(() => { const k = offline.listJobs().length; if (k < n) readCopies(); n = k; soon(); }));
    untilLeave((await import("../offlineUi.js")).onLeaving(readCopies));
    untilLeave(offline.onIndex(readCopies));
  }
  for (const e of ["online", "offline"]) { addEventListener(e, soon); untilLeave(() => removeEventListener(e, soon)); }
};
