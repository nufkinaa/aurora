// The seasons as words, the episodes as rows. Opens at the season and the
// episode this person is at; a press plays; hold a row, or its three dots, for
// the rest. Watched ones at the start are folded into one line.
import { el, icons, keysAt, resolveAirStates, fmtAirDate, fmtDuration } from "../ui.js";
import { state, isChild } from "../state.js";
import { openMenu } from "../menu.js";
import { attachHold } from "../hold.js";
import { land } from "../land.js";
import * as offline from "../offline.js";
import { showDownloadPicker, hereWord } from "../downloadPicker.js";
import { canOfferReplace, openReplaceSheet, COPY_PROBLEM } from "../replaceCopy.js";
import { progressOf, isWatched, asEpisode, nameOf, lengthOf, airedOf, placeIn, stillOf, isCopy } from "./data.js";
import { jobOf } from "./get.js";
import { HERE } from "../formats.js";
import { whenWords, shareOf } from "../onway.js";
import { markWatched } from "./watched.js";
import { downloadLine, linesOf, lookOf, onDownloads } from "../offlineButtons.js";
import { words as saveWords } from "../offlineUi.js";
import { wishFor, removeWish, onWishes } from "../offlineWish.js";
import { saveLater } from "./tools.js";
import { openVersions, copiesOf } from "./versions.js";

const seasonName = (n) => (n ? `Season ${n}` : "Specials");
// "5. Memory"; one without a name is only "Episode 5"
const nameIn = (ep) => (ep.title ? `${ep.episode}. ${ep.title}` : `Episode ${ep.episode}`);
const keyOf = (ep) => `${ep.season}x${ep.episode}`;

// ctx: { t, place(), play(ep, { restart }), get(ep, { quiet }), onTv: line | null, changed(), got(job) }
export const episodeList = (ctx) => {
  const { t } = ctx;
  const words = el("div", { class: "words", role: "tablist", "aria-label": "Seasons" });
  const dots = el("button", { type: "button", class: "icon-btn focusable", "aria-label": "This season", "aria-haspopup": "menu", "data-ui": "detail.season.open", html: icons.more });
  const list = el("div", { class: "eps", role: "tabpanel" });
  const node = el("section", { class: "episodes" }, el("div", { class: "seasons" }, words, t.away ? null : dots), list);
  let at = null; // the season shown
  let unfolded = false;

  const season = () => t.seasons.find((s) => s.number === at) || t.seasons[0];

  const epMenu = (anchor, ep, where, keys) => {
    const p = progressOf(t, ep);
    const seen = isWatched(t, ep);
    const here = !!ep.local;
    const aired = airedOf(season()).filter((e) => e.episode <= ep.episode);
    const earlier = t.seasons.filter((s) => s.number > 0 && s.number < ep.season).flatMap(airedOf);
    const mark = (eps, on, line) => markWatched(t, eps, on, ctx.changed, line);
    const wish = !here && wishFor({ type: "show", imdbId: t.imdbId, season: ep.season, episode: ep.episode });
    const head = el("div", { class: "ep-head" }, el("b", { dir: "auto" }, nameIn(ep)), ep.overview ? el("p", { dir: "auto" }, ep.overview) : null);
    openMenu(anchor, [
      p && !seen && p.position > 10 && { icon: icons.replay, label: "Start from the beginning", do: () => ctx.play(ep, { restart: true }), ui: "detail.restart" }, // data-ui
      state.profile && !t.away && { icon: icons.eye, label: seen ? "Mark as not watched" : "Mark as watched", do: () => mark([ep], !seen), ui: "detail.episode.watched" }, // data-ui
      state.profile && !t.away && ep.season > 0 && ep.episode > 1 && { icon: icons.check, label: "Watched up to here", do: () => mark([...earlier, ...aired], true, `Watched up to S${ep.season} E${ep.episode}`), ui: "detail.season.watched" }, // data-ui
      "-",
      here ? (t.device && isCopy(ep.local.id) ? linesOf(asEpisode(t, ep)).at(-1) : downloadLine(asEpisode(t, ep), anchor))
        : wish ? wish.scope === "title" && { icon: icons.close, label: "Don't download it", sub: "It comes when it's ready", do: () => removeWish(wish.id), ui: "detail.episode.wish" } // data-ui
        : offline.available() && t.canGet && { icon: icons.downloadDevice, label: "Download", sub: "To watch without internet", do: async () => { if (await saveLater(t, ep)) ctx.get(ep, { quiet: true }); }, ui: "detail.episode.offline" }, // data-ui
      here && !t.away && ctx.onTv(asEpisode(t, ep), p && !seen ? p.position : 0),
      (t.canGet || copiesOf(t, ep).length > 1) && { icon: icons.versions, label: "Versions", note: ep.files.length > 1 ? String(ep.files.length) : null, do: () => openVersions(t, ep, { onChange: ctx.changed, onGet: ctx.got }), ui: "detail.episode.download" }, // data-ui
      here && !t.away && canOfferReplace() && { icon: icons.warn, label: COPY_PROBLEM, do: () => openReplaceSheet({ libraryId: ep.local.id, title: nameOf(t, ep), onAll: () => openVersions(t, ep, { all: true, onChange: ctx.changed, onGet: ctx.got }) }), ui: "detail.episode.replace" }, // data-ui
    ], { label: ep.title || `Episode ${ep.episode}`, head, at: where, keys });
  };
  dots.onclick = (e) => {
    const s = season();
    const aired = airedOf(s);
    const all = aired.length > 0 && aired.every((ep) => isWatched(t, ep));
    const files = s.episodes.filter((ep) => ep.local && ep.local.downloadUrl).map((ep) => ep.local);
    openMenu(dots, [
      state.profile && aired.length && { icon: icons.eye, label: all ? "Mark the season as not watched" : "Mark the season as watched", do: () => markWatched(t, aired, !all, ctx.changed, `${seasonName(s.number)}: ${all ? "not watched" : "watched"}`), ui: "detail.watched" }, // data-ui
      offline.available() && !isChild() && { icon: icons.downloadDevice, label: "Download episodes", sub: "To watch without internet", do: () => ctx.chooseEpisodes(s), ui: "detail.offline.choose" }, // data-ui
      files.length > 0 && !offline.savesHere() && !isChild() && { icon: icons.computer, label: `Save the files to this ${hereWord()}`, do: () => showDownloadPicker({ title: `${t.title}, ${seasonName(s.number)}`, files: files.map((f) => ({ videoUrl: f.downloadUrl, sizeBytes: f.sizeBytes, subtitles: f.subtitles || [] })) }), ui: "detail.download.device" }, // data-ui
    ], { label: seasonName(s.number), title: seasonName(s.number), keys: e.detail === 0 });
  };

  const partly = () => !!t.lib && t.canGet;
  // coming onto this device, or here already: its row says so
  const onDevice = (ep) => {
    if (!offline.available()) return null;
    if (!ep.local) {
      const w = wishFor({ type: "show", imdbId: t.imdbId, season: ep.season, episode: ep.episode });
      return w && w.scope === "title" ? { text: saveWords("waiting"), coming: true } : null;
    }
    const L = lookOf(ep.local.id);
    if (L.st === "saved") return { also: saveWords("saved").replace(/^O/, "o") };
    return L.st ? { text: `${L.st === "saving" ? "Downloading, " : ""}${saveWords(L.st, L.pct, L.why)}`, coming: true } : null;
  };
  const lineFor = (ep, air) => {
    if (air === "upcoming") return { text: fmtAirDate(ep.released) };
    if (air === "tba") return { text: "No date yet" };
    const job = jobOf(t, ep);
    if (job) return { text: whenWords(job), job, coming: true };
    const own = onDevice(ep);
    if (own && own.text) return own;
    if (!ep.local && (partly() || !t.canGet)) return { text: t.away ? "Not on this device" : "Not here yet", away: true };
    const p = progressOf(t, ep);
    const long = p && !p.finished && p.position > 10 && p.duration ? `${fmtDuration(p.duration - p.position)} left` : lengthOf(ep) || (t.runtime ? fmtDuration(t.runtime) : "");
    return { text: [long, own && own.also].filter(Boolean).join(" \u00b7 ") };
  };
  // `mine`: they are at this one ("Up next": it has not begun)
  const rowOf = (ep, air, i, mine) => {
    const waits = air !== "aired";
    const p = progressOf(t, ep);
    const seen = !!(p && p.finished);
    const line = lineFor(ep, air);
    const share = line.job ? shareOf(line.job) : p && !seen && p.position > 10 && p.duration ? Math.min(1, p.position / p.duration) : 0;
    const still = stillOf(ep);
    const pic = el("span", { class: "ep-pic", "aria-hidden": "true" });
    if (still && !waits) pic.append(el("img", { src: still, alt: "", decoding: "async", loading: i < 6 ? "eager" : "lazy", class: "img-fade", onload: (e) => e.target.classList.add("img-in"), onerror: (e) => e.target.remove() }));
    if (share) pic.append(el("span", { class: "track", style: `--p:${share.toFixed(3)}` }, el("i")));
    const go = el("button", {
      type: "button", class: "ep-go focusable", "data-ui": "detail.episode.play", disabled: waits,
      "aria-label": [mine, nameIn(ep), line.text, seen && "watched", ep.local && !waits && HERE.toLowerCase()].filter(Boolean).join(", "),
      onclick: () => ctx.play(ep),
    }, waits ? null : pic,
    mine ? el("span", { class: "ep-mine" }, mine) : null,
    el("b", { class: "ep-name", dir: "auto" }, nameIn(ep)),
    ep.overview && !waits ? el("span", { class: "ep-story", dir: "auto" }, ep.overview) : null,
    el("span", { class: `ep-line${line.coming ? " coming" : ""}` }, seen ? el("span", { class: "ep-seen", html: icons.check }) : null,
      ep.local && !waits ? el("span", { class: "ep-here", title: HERE, html: icons.play }) : null, el("span", { class: "ep-says" }, line.text)));
    const more = waits || (t.away && !ep.local) ? null : el("button", { type: "button", class: "icon-btn focusable", "aria-label": `More about episode ${ep.episode}`, "aria-haspopup": "menu", "data-ui": "detail.episode.wish", html: icons.more, onclick: (e) => epMenu(more, ep, null, e.detail === 0) });
    const row = el("div", { class: `ep${mine ? " mine" : ""}${seen ? " seen" : ""}${waits ? " waits" : ""}${line.away ? " away" : ""}`, "data-ep": keyOf(ep) }, go, more);
    row._ep = waits ? null : ep;
    if (more) attachHold(go, (where) => epMenu(more, ep, where, !where));
    return row;
  };

  const paint = () => {
    const s = season();
    if (!s) return node.classList.add("hidden");
    node.classList.remove("hidden");
    const held = list.contains(document.activeElement) && keysAt() ? document.activeElement.closest("[data-ep]") : null;
    const foldHeld = keysAt() && !!document.activeElement.closest(".ep-fold");
    const heldDots = held && document.activeElement.classList.contains("icon-btn");
    const air = resolveAirStates(s.episodes);
    // what comes before the episode you are at, or was watched, is one line; none when all of it is watched
    const now = ctx.place();
    const own = placeIn(t); // (theirs: not the one the address named)
    const mineIs = (ep) => (own.begun && !own.done && own.ep === ep ? (own.resume ? "You're here" : "Up next") : null);
    const mine = now.ep && !now.done && now.begun && now.ep.season === s.number ? s.episodes.findIndex((ep) => ep.episode === now.ep.episode) : -1;
    const unseen = s.episodes.findIndex((ep) => !isWatched(t, ep));
    // (an address may name a later one: theirs is not folded away)
    const theirs = s.episodes.findIndex((ep) => mineIs(ep));
    const first = mine < 0 ? unseen : theirs < 0 ? mine : Math.min(mine, theirs);
    const fold = first >= 2 ? first : 0;
    const rows = s.episodes.map((ep, i) => (i < fold && !unfolded ? null : rowOf(ep, air[i], unfolded ? i : i - fold, mineIs(ep))));
    const said = fold ? el("button", { type: "button", class: "ep-fold focusable", "aria-expanded": String(unfolded), "data-ui": "detail.sources.fold", onclick: () => { unfolded = !unfolded; paint(); } },
      el("span", { class: "ep-fold-mark", html: icons.chevronDown }), `Episodes ${s.episodes[0].episode} to ${s.episodes[fold - 1].episode}${unseen < 0 || unseen >= fold ? ", watched" : ""}`) : null;
    list.replaceChildren(...[said, ...rows].filter(Boolean));
    list.setAttribute("aria-label", seasonName(s.number));
    if (foldHeld) land(said);
    else if (held) land(list.querySelector(`[data-ep="${held.dataset.ep}"] ${heldDots ? ".icon-btn" : ".ep-go"}`) || said);
  };
  const paintWords = () => {
    words.replaceChildren(...t.seasons.map((s) => el("button", { type: "button", class: "focusable", role: "tab", "aria-selected": String(s.number === at), "data-season": s.number, "data-ui": "detail.season.pick", onclick: () => openSeason(s.number) }, seasonName(s.number))));
    centre();
  };
  const centre = () => { const on = words.querySelector("[aria-selected=true]"); if (on) words.scrollLeft = Math.max(0, on.offsetLeft - words.offsetLeft - words.clientWidth / 2 + on.offsetWidth / 2); };
  const openSeason = (n) => {
    if (n === at) return;
    at = n;
    unfolded = false;
    for (const b of words.children) b.setAttribute("aria-selected", String(+b.dataset.season === n));
    centre();
    // the list keeps its height until the new one is in, so nothing below jumps up and back
    list.style.minHeight = `${list.offsetHeight}px`;
    paint();
    requestAnimationFrame(() => { list.style.minHeight = ""; });
  };
  words.addEventListener("keydown", (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    const next = step && document.activeElement[step > 0 ? "nextElementSibling" : "previousElementSibling"];
    if (next) { e.preventDefault(); e.stopPropagation(); next.focus(); }
  });

  // the show's data changed (a late catalogue, a new file): the same season stays
  const refresh = () => {
    if (!t.seasons.some((s) => s.number === at)) at = (ctx.place().ep || (t.seasons[0] && t.seasons[0].episodes[0]) || {}).season ?? null;
    if (words.children.length !== t.seasons.length) paintWords();
    paint();
  };
  refresh();
  requestAnimationFrame(centre);
  // a save on this device moves on many times a minute: only the words of its row
  const tell = () => {
    for (const row of list.children) {
      const line = row._ep && row.querySelector(".ep-line");
      const now = line && lineFor(row._ep, "aired");
      const says = line && line.querySelector(".ep-says");
      if (!now || says.textContent === now.text) continue;
      says.textContent = now.text;
      line.classList.toggle("coming", !!now.coming);
    }
  };
  const stops = offline.available() ? [onDownloads(tell), onWishes(tell)] : [];
  return {
    node, refresh,
    stop: () => stops.forEach((f) => f()),
    // one episode in view: where the address pointed
    reveal: (ep) => {
      if (at !== ep.season) openSeason(ep.season);
      if (!list.querySelector(`[data-ep="${keyOf(ep)}"]`)) { unfolded = true; paint(); }
      list.querySelector(`[data-ep="${keyOf(ep)}"]`)?.scrollIntoView({ block: "center", behavior: "instant" });
    },
    // a download moved on: only its own row's words and track
    tick: (job) => {
      const row = list.querySelector(`[data-ep="${job.season}x${job.episode}"]`);
      if (!row) return;
      const line = row.querySelector(".ep-line");
      const says = line.querySelector(".ep-says");
      const text = whenWords(job);
      if (!line.classList.contains("coming") || !row.querySelector(".track")) return paint();
      if (says.textContent !== text) says.textContent = text;
      row.querySelector(".track").style.setProperty("--p", shareOf(job).toFixed(3));
    },
  };
};
