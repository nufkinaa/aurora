// A title's page, one for everything: a film or a show, here or not yet. The
// picture with its name, the light lit as far as you are, one button, five
// tools; under it the episodes, who is in it and what is like it. What it
// knows and does is in js/title/*.
import { el, icons, keysAt, toast, emptyState, fmtDuration, endsAt, scoreMark, restoreScrollY, resolveAirStates } from "../ui.js";
import { state, downloads } from "../state.js";
import { hero, playButton } from "../hero.js";
import { rise } from "../horizon.js";
import { navigate, cameFrom, untilLeave } from "../router.js";
import { onMessage } from "../ws.js";
import { forgetWarm } from "../api.js";
import { warmPlay } from "../prefetch.js";
import { titleShown, titleArt } from "../telemetry.js";
import { openChooser } from "../offlineChoose.js";
import { askCancelDownload } from "../dlcancel.js";
import { openTitle, readLib, fill, placeIn, playWord, isCopy } from "../title/data.js";
import { onIndex } from "../offline.js";
import { onLeaving } from "../offlineUi.js";
import { getIt, look, jobOf, isLive, sameThing, upTo } from "../title/get.js";
import { hereMark, tagsOf, HERE, NOT_HERE } from "../formats.js";
import { whenWords, shareOf } from "../onway.js";
import { toolRow } from "../title/tools.js";
import { episodeList } from "../title/episodes.js";
import { openVersions, copiesOf } from "../title/versions.js";
import { land } from "../land.js";
import { openMore, openTrailer, tvLine } from "../title/more.js";
import { seriesNote, fromThem, castRow, similarRow } from "../title/below.js";

const leftAt = new Map(); // address -> { y, to }: a title opened from this page and closed again
const within = (p, ms) => Promise.race([p.catch(() => null), new Promise((r) => setTimeout(r, ms, undefined))]);
// What is still on its way, drawn as quiet lines exactly as tall as the words.
const bone = (w) => el("span", { class: "bone", "aria-hidden": "true", style: `width:${w}` });
const twoLines = () => el("span", { class: "bones" }, bone("96%"), bone("62%"));

// The address: a title's id, and maybe the episode to open at (?s=2&e=5); with
// it a press made somewhere else, carried over: Play (?save=1) or Versions (?versions=1).
// ?here=1: opened from Downloads, so Play means the copy on this device.
export const renderTitle = async (root, { source, type, address }) => {
  const [id, query = ""] = String(address).split("?");
  const asked = new URLSearchParams(query);
  const want = +asked.get("e") > 0 ? { season: +asked.get("s"), episode: +asked.get("e") } : null;
  const press = asked.get("versions") === "1" ? "versions" : asked.get("save") === "1" ? "play" : null;
  const here = location.hash;
  const screen = el("div", { class: `screen title-page${type === "movie" ? "" : " of-show"}` });
  root.append(screen);
  let t = null;
  let list = null; // the episodes
  let waiting = null; // { ep, job }: something is on its way and this page waits for it
  let asking = false; // Play was pressed and the search is running
  let line = null; // one line about when it comes out
  const place = () => placeIn(t, want);

  // ----- playing, or getting it first -----
  const fromHere = (file) => t.away || (t.device && isCopy(file.id));
  const play = (ep, { restart = false } = {}) => {
    const file = t.isShow ? ep && ep.local : t.lib;
    if (!file) return get(ep);
    const how = [fromHere(file) && "offline=1", restart && "restart=1"].filter(Boolean).join("&");
    return navigate(`#/play/${encodeURIComponent(file.id)}${how ? `?${how}` : ""}`);
  };
  const versionsOf = (ep, all, onPick) => openVersions(t, ep, { all, onPick, onChange: changed, onGet: got });
  const get = async (ep, { quiet = false } = {}) => {
    if (!t.canGet) return toast(`${t.isShow ? "That episode" : t.title} isn't on this ${t.away ? "device" : "server"}`);
    if (asking) return;
    asking = !quiet;
    if (!quiet) paintTop();
    const job = await getIt(t, ep, { choose: () => versionsOf(ep, true) });
    asking = false;
    if (!screen.isConnected) return;
    if (job && !quiet) return waitFor(ep, job);
    changed();
  };
  // chosen by hand in Versions: the page waits only when there is nothing to play meanwhile
  const got = (job) => {
    const ep = t.isShow ? t.seasons.flatMap((s) => s.episodes).find((e) => e.season === job.season && e.episode === job.episode) : null;
    if (ep ? !ep.local : !t.lib) return waitFor(ep, job);
    toast(`Another one is on its way. ${whenWords(job)}.`);
  };
  const waitFor = (ep, job) => {
    waiting = { ep, job };
    if (!screen.isConnected) return;
    paintTop();
    if (list) list.refresh();
    if (scrollY > innerHeight * 0.3) scrollTo({ top: 0, behavior: "smooth" });
  };
  const stopWaiting = () => { waiting = null; state.waitingFor = null; top.node.querySelector(".waiting-sky")?.remove(); screen.classList.remove("waiting"); };
  const landed = async (job) => {
    const mine = waiting && waiting.job.id === job.id ? waiting : null;
    forgetWarm("/api/item/");
    await readLib(t);
    if (!screen.isConnected) return;
    if (mine) {
      stopWaiting();
      const ep = mine.ep && t.seasons.flatMap((s) => s.episodes).find((e) => e.season === mine.ep.season && e.episode === mine.ep.episode);
      const file = mine.ep ? ep && ep.local : t.lib;
      // It starts by itself, for who is still looking at it
      if (file && document.visibilityState === "visible" && !document.querySelector(".ui-overlay:not(.leaving)")) return navigate(`#/play/${encodeURIComponent(file.id)}`);
    }
    changed();
  };

  // ----- the first screen -----
  const ctx = {
    get t() { return t; },
    place, play, get, got,
    changed: () => changed(),
    onTv: tvLine,
    chooseEpisodes: (s) => openChooser({ title: t.title, id: t.lib && t.lib.id, imdbId: t.imdbId, poster: t.poster, seasons: t.seasons }, { from: { season: s.number, episode: s.episodes[0].episode } }),
  };
  let arrived;
  const ready = new Promise((r) => { arrived = r; });
  const tools = toolRow({ t: () => t, ready, place, get, changed: () => changed(), openMore: (anchor, keys) => openMore(anchor, ctx, keys) });
  untilLeave(tools.stop);

  const facts = () => {
    const seasons = t.seasons.filter((s) => s.number > 0).length;
    const list = [
      scoreMark(t.score),
      t.year ? el("span", {}, String(t.year)) : null,
      t.isShow ? (seasons ? el("span", {}, `${seasons} season${seasons === 1 ? "" : "s"}`) : null) : t.length ? el("span", {}, fmtDuration(t.length)) : null,
      ...t.genres.slice(0, 2).map((g) => el("span", {}, g)),
    ].filter(Boolean);
    return list.length > 1 || !t.late ? list : [bone("240px")];
  };
  // Is it on the server, and what is it: sharpness, picture, sound. A film's line opens its versions.
  let most = null; // (one that is not here: the most there is to get)
  const copyLine = (now) => {
    if (t.away || (t.lib && t.lib.unavailable) || (t.late && !t.lib)) return null;
    const file = t.isShow ? now.ep && now.ep.local : t.lib;
    const all = t.isShow ? t.seasons.filter((s) => s.number > 0).flatMap((s) => { const air = resolveAirStates(s.episodes); return s.episodes.filter((e, i) => air[i] === "aired"); }) : [];
    const have = all.filter((e) => e.local).length;
    if (t.isShow && !all.length) return null;
    const here = t.isShow ? have > 0 : !!t.lib;
    const words = !here ? el("span", {}, NOT_HERE) : t.isShow && have < all.length ? hereMark(`${have} of ${all.length} episodes ${HERE.toLowerCase()}`) : hereMark();
    const tags = file ? tagsOf(file) : !t.isShow && !here && most ? tagsOf(most) : [];
    const opens = !t.isShow && ((t.canGet && !(state.profile && state.profile.kids)) || copiesOf(t).length > 1);
    const go = opens ? el("i", { class: "copy-go", "aria-hidden": "true", html: icons.chevronRight }) : null;
    const inside = [words, tags.length ? el("span", { class: "tags" }, here ? null : el("span", { class: "up-to" }, "up to"), tags, go) : go];
    return opens
      ? el("button", { type: "button", class: "copy-line focusable", title: "Versions", "aria-haspopup": "dialog", "data-ui": "detail.sources", onclick: () => versionsOf(null) }, ...inside)
      : el("div", { class: "copy-line" }, ...inside);
  };
  const mainButton = (now) => {
    const { ep } = now;
    const file = t.isShow ? ep && ep.local : t.lib;
    if (!file && !t.canGet) return el("button", { type: "button", class: "btn", disabled: true }, `Not on this ${t.away ? "device" : "server"}`);
    if (t.isShow && !ep) return el("button", { type: "button", class: "btn", disabled: true }, t.late ? "Play" : "No episodes yet");
    const b = playButton(playWord(now, want), () => play(ep), { "data-ui": "detail.play" });
    if (asking) { b.classList.add("busy"); b.setAttribute("aria-busy", "true"); b.firstElementChild.outerHTML = '<span class="mini-spinner"></span>'; }
    if (file && !fromHere(file)) for (const kind of ["pointerenter", "focus", "touchstart"]) b.addEventListener(kind, () => warmPlay(file), { passive: true });
    return b;
  };
  const spec = () => {
    const item = { imdbId: t.imdbId, title: t.title, id: t.imdbId || (t.lib && t.lib.id), backdrop: t.backdrop, cover: t.poster };
    if (waiting) {
      const { ep, job } = waiting;
      return {
        item, ...(ep ? { small: `S${ep.season} E${ep.episode}${ep.title ? ` \u00b7 ${ep.title}` : ""}` } : { facts: facts() }), big: whenWords(job), p: shareOf(job), sun: true,
        actions: [
          el("button", { type: "button", class: "btn focusable", "data-ui": "detail.save", onclick: () => { state.waitingFor = null; toast("You'll hear when it's ready"); if (cameFrom()) history.back(); else navigate("#/"); } }, "Keep browsing"),
          job.mine !== false && el("button", { type: "button", class: "btn quiet focusable", "data-ui": "detail.download.cancel", onclick: () => askCancelDownload(waiting.job) }, "Stop"),
        ].filter(Boolean),
      };
    }
    const now = place();
    const left = now.resume ? now.minutes * 60 : 0;
    const small = (t.lib && t.lib.unavailable && t.lib.unavailable.message) || line || (left && t.isShow ? [`${fmtDuration(left)} left, `, endsAt(left)] : null);
    const said = facts();
    if (!t.isShow && t.length && !now.done && !line) {
      if (left) said.splice(-Math.min(2, t.genres.length) - 1, 1, el("span", {}, `${fmtDuration(left)} left`));
      // (a film that has to come first ends nobody knows when)
      if (left || t.lib) said.splice(said.length - Math.min(2, t.genres.length), 0, endsAt(left || t.length));
    }
    return {
      item, facts: said, copy: copyLine(now), small, p: now.p, dim: now.done, sun: now.resume,
      story: t.story || (t.late ? twoLines() : null),
      actions: [mainButton(now), tools.node],
      after: t.away ? el("p", { class: "hero-note" }, `${t.away === "gone" ? "The server doesn't have it any more." : navigator.onLine === false ? "No connection." : "Can't reach Aurora."} What's on this device still plays.`) : null,
    };
  };
  // what the page knows before its first answer: the library's own list, or the card that was pressed
  const card = state.pressed;
  state.pressed = null;
  const known = (source === "library" && state.library ? [...(state.library.movies || []), ...(state.library.shows || [])].find((x) => x.id === id) : null)
    || (card && !card.showId && (source === "library" ? card.id : card.imdbId) === id ? card : null);
  const top = hero({
    item: known ? { imdbId: known.imdbId, title: known.title || "", id: known.imdbId || known.id, cover: known.cover } : { imdbId: source === "library" ? null : id, title: "" , id },
    facts: [bone("240px")], story: twoLines(),
    actions: [el("span", { class: "btn-bone", "aria-hidden": "true" }), tools.node],
  });
  screen.append(top.node);
  const paintTop = () => {
    const held = keysAt() ? document.activeElement : null; // (the keyboard's place is kept)
    const s = spec();
    top.set(s);
    screen.classList.toggle("waiting", !!waiting);
    state.waitingFor = waiting ? waiting.job.id : null; // (arrivals.js: this page starts it, no line about it)
    if (waiting && !top.node.querySelector(".waiting-sky")) top.node.querySelector(".hero-art").after(el("div", { class: "waiting-sky over-horizon", "aria-hidden": "true" }, rise()));
    if (held !== document.activeElement && held && held.isConnected && top.node.contains(held)) land(held);
    tools.paint();
    storyMore(top.node.querySelector(".hero-story"));
    under.querySelector(".title-story").textContent = t.story || "";
    storyMore(under.querySelector(".title-story"));
    const mark = !waiting && !place().begun && t.meta && (t.meta.trailers || []).length > 0;
    if (mark && !trailer.isConnected) top.node.append(trailer); else if (!mark) trailer.remove();
  };
  const trailer = el("button", { type: "button", class: "trailer-mark focusable", "data-ui": "detail.trailer", onclick: () => openTrailer(t) }, el("span", { class: "trailer-play", "aria-hidden": "true", html: icons.play }), "Trailer");
  // two lines of story, and a press for the rest
  const storyMore = (p) => {
    if (!p || p.classList.contains("whole") || p.scrollHeight <= p.clientHeight + 2) return;
    p.tabIndex = 0;
    p.classList.add("more", "focusable");
    p.setAttribute("role", "button");
    p.setAttribute("aria-expanded", "false");
    const open = () => { const on = p.classList.toggle("whole"); p.setAttribute("aria-expanded", String(on)); };
    p.onclick = open;
    p.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } };
  };

  const under = el("div", { class: "under-hero" }, el("p", { class: "title-story", dir: "auto" }));
  screen.append(under);
  const changed = () => {
    if (!t || !screen.isConnected) return;
    paintTop();
    if (list) list.refresh();
  };

  top.node.addEventListener("load", (e) => { if (e.target.matches(".hero-img")) titleArt(); }, true);
  t = await openTitle({ source, type, id, device: asked.get("here") === "1", ...(known && known.imdbId ? { imdbId: known.imdbId } : {}) });
  if (!screen.isConnected) return;
  if ("gone" in t) {
    const err = t.gone;
    t = null;
    const kids = err && (err.kids || /kids profile|Children mode/i.test(err.message || ""));
    const rest = err && !kids && err.status !== 404 ? await import("../offlineRest.js").catch(() => null) : null;
    const instead = err && !kids && err.status === 404 ? (await import("../gone.js")).titleInstead(err) : null;
    if (!screen.isConnected) return;
    if (instead) return location.replace(instead); // (its page, where Play gets it again)
    screen.replaceChildren();
    if (rest && rest.unreachable(err)) return rest.restTitle(screen, { id, source });
    // (only a "not found" means gone; anything else may work in a minute)
    const later = !kids && err && err.status !== 404;
    screen.append(emptyState({
      title: kids ? "This one is for grown-ups" : later ? "This one didn't open" : `${(err && err.was && err.was.title) || "It"} isn't here any more`,
      text: kids ? err.message : later ? "Try again in a minute." : "Somebody took it off the server, or the address is wrong.",
      action: later
        ? { label: "Try again", ui: "detail.retry", onclick: () => dispatchEvent(new HashChangeEvent("hashchange")) } // data-ui
        : { label: "Go to Home", ui: "home.retry", onclick: () => navigate("#/") }, // data-ui
    }));
    return;
  }
  document.title = `${t.title} \u00b7 Aurora`;
  untilLeave(() => { document.title = "Aurora"; });
  titleShown();

  const lines = (t.away ? [] : [fromThem(t), seriesNote(t)]).map((p) => p.catch(() => null));
  const mine = jobOf(t, place().ep);
  if (mine && !(t.isShow ? place().ep.local : t.lib)) waiting = { ep: place().ep, job: mine };
  paintTop();
  arrived();
  // A copy came or went. With no server the page goes with the last one.
  const moved = async () => {
    if (t.away) {
      const page = await import("../offlinePage.js").then((m) => m.pageHere(id));
      if (!screen.isConnected) return;
      if (!page) return /^#\/downloads/.test(cameFrom() || "") ? history.back() : location.replace("#/downloads");
      t.lib = page.lib;
    }
    fill(t);
    changed();
  };
  if (t.device) { untilLeave(onIndex(moved)); untilLeave(onLeaving(moved)); }
  if (t.away === true) { // (the server is back: so is the whole page)
    const again = () => dispatchEvent(new HashChangeEvent("hashchange"));
    addEventListener("aurora-net-on", again);
    untilLeave(() => removeEventListener("aurora-net-on", again));
  }
  addEventListener("aurora-history", changed);
  untilLeave(() => removeEventListener("aurora-history", changed));
  // Two lines that may be there wait a moment for their answer, so that they
  // push nothing down; later than that they go under the rest.
  const notes = el("div", { class: "notes" });
  const inTime = await within(Promise.all(lines), 450);
  if (!screen.isConnected) return;
  if (inTime) notes.append(...inTime.filter(Boolean));
  under.append(notes);
  if (t.isShow) { list = episodeList(ctx); untilLeave(list.stop); under.append(list.node); }
  const cast = castRow(t);
  if (cast) under.append(cast);
  if (!inTime) {
    const late = el("div", { class: "notes" });
    under.append(late);
    Promise.all(lines).then((n) => late.append(...n.filter(Boolean)));
  }
  if (!t.away) under.append(similarRow(t));

  // The press that came with the address, done once: on the very episode it named,
  // never on another in its place (one nobody knows only opens the page).
  const carry = () => {
    if (!press || (history.state && history.state.asked)) return;
    const ep = t.isShow ? (want ? wanted() : place().ep) : null;
    if (t.isShow && t.late && !(want && ep && ep.local)) return; // (the catalogue may know better: asked again when it is in)
    history.replaceState({ ...(history.state || {}), asked: true }, "");
    if (t.isShow && !ep) return;
    if (press === "versions") { if (t.canGet || copiesOf(t, ep).length > 1) versionsOf(ep, false, play); } else if (!waiting) play(ep);
  };
  const wanted = () => want && t.seasons.flatMap((s) => s.episodes).find((e) => e.season === want.season && e.episode === want.episode);
  const back = leftAt.get(here);
  if (back && back.to === cameFrom()) untilLeave(restoreScrollY(back.y));
  else if (wanted()) list.reveal(wanted());

  if (t.late) t.late.then((meta) => {
    t.late = null;
    if (!screen.isConnected) return;
    const missed = want && !wanted();
    fill(t, meta);
    changed();
    if (missed && wanted() && list) list.reveal(wanted());
    carry();
  });
  // A film that is not here: whether it is out at all is known before Play is pressed.
  if (!t.isShow && !t.lib && t.canGet && !waiting) look(t).then(({ streams, release }) => {
    if (!screen.isConnected || t.lib) return;
    most = upTo(streams); // (and what it comes in)
    if (most && !waiting) paintTop();
    if (!release || release.state === "good" || !release.line || !screen.isConnected || waiting) return;
    line = release.line;
    paintTop();
  });
  const soon = window.requestIdleCallback || ((fn) => setTimeout(fn, 900));
  soon(() => { const file = t.isShow ? place().ep && place().ep.local : t.lib; if (file && screen.isConnected && !fromHere(file)) warmPlay(file, { soft: true }); }, { timeout: 3000 });
  carry();

  untilLeave(onMessage("download_update", ({ job }) => {
    if (!job || job.replaces || !t.imdbId || job.imdbId !== t.imdbId) return;
    if (isLive(job)) {
      const own = waiting && (waiting.job.id === job.id || sameThing(t, job, waiting.ep));
      if (own) {
        const words = whenWords(waiting.job);
        const share = shareOf(waiting.job);
        waiting.job = { ...waiting.job, ...job };
        if (words !== whenWords(job) || Math.abs(share - shareOf(job)) > 0.004) paintTop();
      }
      if (list) list.tick(job);
      return;
    }
    if (job.status === "done") return void landed(job);
    if (waiting && waiting.job.id === job.id) {
      const { ep } = waiting;
      stopWaiting();
      if (job.status === "error") toast("That one didn't come through", null, { label: "Pick another", onClick: () => versionsOf(ep, false) });
      if (job.status === "declined") toast(`${state.adminName} said no to this one`);
    }
    changed();
  }));
  untilLeave(onMessage("download_removed", ({ id: gone }) => { downloads.delete(gone); if (waiting && waiting.job.id === gone) { stopWaiting(); changed(); } }));
  untilLeave(() => { leftAt.set(here, { y: scrollY || 0, to: location.hash }); state.waitingFor = null; });
};
