// Downloads: what is on THIS device. "Download" means that everywhere in Aurora.
//   Getting ready    what Aurora is still fetching for you, on the server: when it is ready, and
//                    one track. One pressed "Download" says that it downloads after that
//                    (offlineWish.js). What has come is on Home ("Ready to watch"), never here:
//                    a poster on this page would say it is on the device. Only one that comes
//                    while you look stays as a line until you leave.
//   On this device   what is coming onto it, and the copies: a poster plays, its menu removes
//                    (with Undo)
// "Fill up for a trip" is offlinePack.js. With no server only the second is here.
import { el, icons, posterImg, backupPosterUrl, fmtBytes, fmtDuration, toast, emptyState, openDialog } from "../ui.js";
import { navigate, untilLeave } from "../router.js";
import { api } from "../api.js";
import { state, viewer, isChild, downloads, myDownloads, progressFor } from "../state.js";
import { lookAgain } from "../arrivals.js";
import { onMessage } from "../ws.js";
import { ls } from "../store.js";
import { openMenu } from "../menu.js";
import { attachHold } from "../hold.js";
import * as offline from "../offline.js";
import * as wishes from "../offlineWish.js";
import { onDownloads, linesOf } from "../offlineButtons.js";
import { leaving, removeCopies, keepCopies, words, failWords, pctOf } from "../offlineUi.js";
import { askCancelDownload } from "../dlcancel.js";
import { whenWords, shareOf } from "../onway.js";
import { yourFilesSection } from "../localview.js";
import { timeLeft } from "../components.js";
import { land } from "../land.js";

const DAY = 86400e3;
const FAILED_FOR = 7 * DAY; // a failed one is forgotten
const FEW = 6; // getting ready, before "All 40"; two above what is on the device
const ENDED = ["error", "declined", "canceled"];
const ms = (iso) => Date.parse(iso) || 0;
const byAt = (a, b) => ms(a.at) - ms(b.at);

// ---------- words ----------
const left = (secs) => (secs < 60 ? "Less than a minute left" : `${fmtDuration(secs)} left`);
const size = (b) => (b >= 1e10 ? `${Math.round(b / 1e9)} GB` : fmtBytes(b));
const nameOfJob = (j) => (j.label || j.title || "").replace(/ — another version$/, "");
const savingWords = (j) => {
  if (j.state === "saving") return j.eta > 0 ? left(j.eta) : "Coming onto this device";
  if (j.state === "failed") return failWords(j.error);
  // (the server makes a copy this device can play: how far that is)
  const made = j.state === "preparing" ? pctOf(j.pct) : 0;
  return words(j.state, j.pct, j.why) + (made ? `, ${made}%` : "");
};

// ---------- pieces ----------
const coverOf = (j) => j.poster || backupPosterUrl(j); // (asked for from a list that had none)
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

// a thing on its way: its picture, when, how far. A press opens its page (or plays it, once it
// has come); hold, or the dots, for the rest.
const makeMoving = (r) => {
  const note = el("small", {});
  const track = el("span", { class: "track", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-label": r.name }, el("i"));
  const go = el("button", { type: "button", class: "dl-go", onclick: () => n._row.open() }, el("b", { dir: "auto" }, r.name));
  const dots = more(r.name, () => n._row.lines());
  dots.addEventListener("pointerdown", (e) => e.stopPropagation());
  const n = el("div", { class: "dl-row", "data-key": r.key }, pic(r.cover, [...r.name][0], "dl-pic", 92),
    el("div", { class: "dl-words" }, go, note, track), dots);
  attachHold(n, (at) => openMenu(go, n._row.lines(), { label: r.name, title: r.name, at, keys: !at }));
  n._go = go;
  n._note = note;
  n._track = track;
  return n;
};
const setMoving = (n, r) => {
  n._row = r;
  if (n._note.textContent !== r.note) n._note.textContent = r.note;
  n._go.disabled = !r.open;
  n._go.dataset.ui = r.ui || "downloads.open";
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
      el("span", { class: "card-more", role: "button", "aria-label": "More", "data-ui": "downloads.more", html: icons.more, onpointerdown: (e) => e.stopPropagation(), onclick: (e) => { e.stopPropagation(); menu(e.currentTarget); } })));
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
    const w = waitingFor(j);
    if (w && w.state === "failed") wishes.addWish(wanted(j), w.quality).catch(() => {});
    forget(j);
  } catch { if (page) navigate(page); else toast("That didn't work. Try again in a moment."); }
};
const wanted = (j) => ({ type: j.type, imdbId: j.imdbId, season: j.season, episode: j.episode, jobId: j.id, title: nameOfJob(j), showTitle: j.type === "show" ? j.title : undefined, poster: j.poster });
const forget = (j) => {
  downloads.delete(j.id);
  dispatchEvent(new Event("aurora-downloads-local"));
  api.downloadDismiss(j.id, state.profile.id).catch(() => {});
  const w = waitingFor(j); // (this device gave up on it with the server)
  if (w && w.state === "failed") wishes.removeWish(w.id);
};
// This device waits for exactly this one ("Download" was pressed before it was on the server)
const waitingFor = (j) => { const w = j.imdbId ? wishes.wishFor(j) : null; return w && w.scope === "title" ? w : null; };
const landed = (j) => j.status === "done" && !!j.libraryId;
const moving = (j) => ["pending", "approved", "downloading"].includes(j.status) || (j.status === "done" && !j.libraryId && Date.now() - ms(j.doneAt) < 3600e3); // (done, and the library has not listed it yet)

export const renderDownloads = async (root) => {
  const can = offline.available();
  const screen = el("div", { class: "screen downloads" });
  const online = () => !state.noServer && navigator.onLine !== false && !document.documentElement.classList.contains("net-off");
  const trip = can ? el("button", { type: "button", class: "btn small focusable", "data-ui": "downloads.trip", hidden: true, onclick: () => import("../offlinePack.js").then((m) => m.openTrip()) }, "Fill up for a trip") : null;
  const downWords = el("span", {});
  const down = el("p", { class: "dl-note", role: "status", hidden: true }, downWords, el("button", { type: "button", class: "link-btn focusable", onclick: () => location.reload() }, "Try again"));
  const failed = el("div", { class: "dl-failed" });
  const getting = section("Getting ready", "dl-list");
  let folded = true; // the first few, until all are asked for
  const all = el("button", { type: "button", class: "btn small quiet focusable set-all", hidden: true, "data-ui": "downloads.all", onclick: () => { folded = false; paint(); } });
  getting.body.after(all);
  const clear = el("button", { type: "button", class: "link-btn focusable", hidden: true, "data-ui": "downloads.clearwatched" });
  const here = section("On this device", "dl-cards", clear);
  const roomWords = el("span", {});
  const roomTrack = el("span", { class: "track", "aria-hidden": "true" }, el("i"));
  const room = el("div", { class: "dl-room", hidden: true }, roomTrack, roomWords);
  const safari = el("p", { class: "dl-note", hidden: true });
  const coming = el("div", { class: "dl-list dl-coming" }); // onto this device, now
  const none = el("p", { class: "dl-note", hidden: true }, "Nothing yet. What you download plays here, even without internet.");
  here.body.before(room, safari, coming, none);
  const nothing = el("div", { hidden: true });
  const files = yourFilesSection();
  // (its parts stand one above the other: they come together, once both lists were read)
  const body = el("div", { class: "dl-page", hidden: true }, down, getting.node, failed, here.node, nothing, files);
  root.append(screen);
  screen.append(el("div", { class: "page-head" }, el("h1", { class: "page-title" }, "Downloads"), trip), body);

  // ---------- what Aurora is still getting ----------
  const watchedMove = new Set(); // seen on its way during this visit
  const bring = async (j) => {
    try { (await import("../offlineButtons.js")).download(await api.item(j.libraryId)); } catch { toast("That didn't work. Try again."); }
  };
  const playIt = (j) => { if (!j.seenAt) api.downloadSeen(j.id, state.profile.id).catch(() => {}); navigate(`#/play/${j.libraryId}`); };
  const serverRows = () => (isChild() ? [] : myDownloads()).filter((j) => !j.smart && (moving(j) || (landed(j) && watchedMove.has(j.id) && !wishes.wishFor(j) && !offline.listJobs().some((d) => d.id === j.libraryId))))
    .sort((a, b) => landed(b) - landed(a) || (b.status === "downloading") - (a.status === "downloading") || byAt(a, b)).map((j) => {
      const page = titlePage(j) && (() => navigate(titlePage(j)));
      if (landed(j)) return {
        key: `s:${j.id}`, name: nameOfJob(j), cover: coverOf(j), share: 0, note: can ? "Ready, plays with internet" : "Ready to play", ui: "downloads.play", open: () => playIt(j),
        lines: () => [
          { icon: icons.play, label: "Play", do: () => playIt(j), ui: "downloads.play" },
          can && { icon: icons.downloadDevice, label: "Download", sub: "To watch without internet", do: () => bring(j), ui: "downloads.save" },
          page && { icon: icons.info, label: "Details", to: titlePage(j), ui: "downloads.open" }],
      };
      watchedMove.add(j.id);
      const w = can ? waitingFor(j) : null;
      const waits = w && w.state !== "failed";
      return {
        key: `s:${j.id}`, name: nameOfJob(j), cover: coverOf(j), share: shareOf(j), open: page,
        note: !waits ? whenWords(j) : /\.$/.test(whenWords(j)) ? `${whenWords(j)} Then it downloads.` : `${whenWords(j)}, then it downloads`,
        lines: () => [
          can && j.imdbId && !wishes.wishFor(wanted(j)) && { icon: icons.downloadDevice, label: "Download when it's ready", sub: "To watch without internet", do: () => wishes.askWish(wanted(j)).catch(() => toast("That didn't work. Try again.")), ui: "downloads.offline.wish" },
          page && { icon: icons.info, label: "Details", to: titlePage(j), ui: "downloads.open" },
          waits && { icon: icons.close, label: "Don't download it after", do: () => wishes.removeWish(w.id), ui: "download.unwish" },
          j.status !== "done" && { icon: icons.close, label: "Stop getting it", do: () => askCancelDownload(j), ui: "downloads.cancel" }],
      };
    });
  // this device waits, and nothing on the server says so any more (or it is a whole show's order)
  const wishRows = (dead) => (isChild() ? [] : wishes.listWishes()).filter((w) => !w.parentId && w.state !== "ready" && !(w.scope === "title" && [...myDownloads().filter(moving), ...dead].some((j) => waitingFor(j) === w))).map((w) => {
    const page = titlePage(w);
    return {
      key: `w:${w.id}`, cover: coverOf(w), share: 0, order: w.scope !== "title", open: page && (() => navigate(page)),
      name: w.showTitle ? (w.scope === "title" ? `${w.showTitle} S${w.season} E${w.episode}` : w.showTitle) : w.title || "",
      note: w.state === "failed" ? "It didn't download" : w.scope === "title" ? "Downloads when it's ready" : "New episodes download by themselves",
      lines: () => [{ icon: icons.close, label: "Stop", do: () => wishes.removeWish(w.id), ui: "download.unwish" }],
    };
  });
  // onto this device, now
  const copyRows = () => offline.listJobsFor(viewer()).map((j) => {
    const it = j.item || {};
    const page = it.showId ? `#/show/${it.showId}` : it.id ? `#/movie/${it.id}` : null;
    return { key: `d:${j.id}`, name: it.showTitle ? `${it.showTitle} S${it.season} E${it.episode}` : j.title || it.title, cover: it.cover || j.cover, note: savingWords(j), share: j.pct || 0, open: page && (() => navigate(page)), lines: () => linesOf(it.id ? it : { ...it, id: j.id }) };
  });

  // ---------- what is on this device ----------
  let copies = []; // the offline copies this person may see, and what is known of each (out: being removed)
  let watched = [];
  const placeOf = (it, queued) => {
    const p = progressFor(it.id);
    const q = queued.get(it.id);
    return q && (!p || (q.at || 0) >= (p.updatedAt || 0)) ? q.position : p && !p.finished ? p.position : 0;
  };
  const facts = (it) => [it.done ? "Watched" : it.pos > 10 && it.duration > it.pos ? timeLeft({ position: it.pos, duration: it.duration }) : null, it.sizeBytes ? fmtBytes(it.sizeBytes) : null].filter(Boolean).join(" · ");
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
        meta: one ? [show ? `S${it.season} E${it.episode}` : null, facts(it)].filter(Boolean).join(" · ") : `${eps.length} episodes`,
        open: () => (one ? play(it) : openShow(key)),
        lines: () => [
          { icon: icons.play, label: one ? "Play" : `Play S${next.season} E${next.episode}`, do: () => play(next), ui: "saved.play" },
          !one && { icon: icons.episodes, label: "Episodes", do: () => openShow(key), ui: "saved.episodes" },
          { icon: icons.trash, label: one ? "Remove from this device" : "Remove them all", sub: one ? null : `${fmtBytes(bytes)} on this device`, do: remove, ui: "saved.remove" }],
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
      const x = el("button", { type: "button", class: "icon-btn focusable", "aria-label": `Remove ${name}`, "data-ui": "saved.remove", html: icons.close, onclick: () => { removeCopies([it.id]); land(undo); } });
      const undo = el("button", { type: "button", class: "btn small quiet focusable", hidden: true, onclick: () => { keepCopies([it.id]); land(x); } }, "Undo");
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
    const dead = !net ? [] : myDownloads().filter((j) => !j.smart && ENDED.includes(j.status) && !(j.status === "canceled" && j.canceledBy !== "admin") && Date.now() - ms(j.resolvedAt || j.doneAt || j.at) < FAILED_FOR).sort(byAt);
    const wished = can && net ? wishRows(dead) : [];
    const going = net ? [...serverRows(), ...wished.filter((w) => !w.order)] : [];
    const coming_ = can ? [...copyRows(), ...wished.filter((w) => w.order)] : [];
    const mine = copyCards();
    // (what is on the device is what this page is for: it is never pushed off the first screen)
    const some = mine.length || coming_.length ? 2 : FEW;
    getting.node.hidden = !going.length;
    const few = folded && going.length > some + 1 ? going.slice(0, some) : going;
    all.hidden = few === going;
    all.textContent = `All ${going.length}`;
    keep(getting.body, few, makeMoving, setMoving);
    keep(failed, dead.map((j) => ({ key: j.id, j })), ({ j }) => el("div", { class: "line", role: "status" }, el("span", { class: "line-words", dir: "auto" }, failedLine(j)),
      j.status !== "declined" && el("button", { type: "button", class: "btn small quiet focusable", "data-ui": "downloads.retry", onclick: (e) => { e.currentTarget.disabled = true; again(j); } }, j.replaces ? "Choose another" : "Try again"),
      el("button", { type: "button", class: "icon-btn focusable", "aria-label": "Take this off the page", "data-ui": "downloads.remove", html: icons.close, onclick: () => forget(j) })), () => {});
    const there = mine.length > 0 || coming_.length > 0;
    here.node.hidden = !can || !(there || going.length || dead.length);
    none.hidden = there;
    keep(coming, coming_, makeMoving, setMoving);
    keep(here.body, mine, makeCard, setCard);
    if (repaintShow) repaintShow();
    downWords.textContent = `${navigator.onLine === false ? "No connection." : "Can't reach Aurora."} ${mine.length ? "What's on this device still plays. " : ""}`;
    const empty = known && read && !going.length && !dead.length && !there;
    nothing.hidden = !empty;
    if (empty) nothing.replaceChildren(state.downloadsFailed && net
      ? emptyState({ title: "Can't reach Aurora", text: "It tries again by itself." })
      : emptyState({
        title: can ? "Nothing on this device yet" : "Nothing here yet",
        text: can ? (net ? "Download a movie or an episode and it plays here, even without internet." : "What you download plays here, even without internet.") : "What you ask Aurora to get shows up here until it's ready.",
        hint: can ? null : "To keep movies on this device, open Aurora at its secure address.",
        action: net ? { label: "Find something", onclick: () => navigate("#/movies"), ui: "downloads.find" } : null,
      }));
  };
  // Progress comes every second or two a download: one paint a frame, however many came.
  let due = 0;
  const soon = () => { if (!due) due = requestAnimationFrame(() => { due = 0; if (screen.isConnected) paint(); }); };
  paint();
  // (the list may be older than what the server holds: a tab from this morning, a phone that slept)
  lookAgain();
  const shown = () => { if (document.visibilityState === "visible") lookAgain(); };
  document.addEventListener("visibilitychange", shown);
  untilLeave(() => document.removeEventListener("visibilitychange", shown));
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
  for (const e of ["online", "offline", "aurora-net-off", "aurora-net-on"]) { addEventListener(e, soon); untilLeave(() => removeEventListener(e, soon)); }
};
