// Search: one answer. The person or the title you meant stands first and large,
// the rest lies under it, and what comes later is added below: nothing that is
// on screen moves. On a wide screen you type in the bar (shell.js: aurora-find),
// on a phone in this screen's own field.
import { el, $, icons, debounce, restoreScrollY, emptyState, posterImg, backupPosterUrl, viewWidth } from "../ui.js";
import { api } from "../api.js";
import { track } from "../usage.js";
import { tmStart, tmLap } from "../telemetry.js"; // [analytics]
import { state, loadLibrary, audienceKey, refreshProgress } from "../state.js";
import { navigate, untilLeave } from "../router.js";
import { onMessage } from "../ws.js";
import { card, landscapeOf } from "../components.js";
import { titleGrid, placeholders } from "../grid.js";
import { openCardMenu, warmMyList } from "../cardmenu.js";
import { inMyList, setInMyList, canList } from "../mylist.js";
import { wideField } from "../shell.js";
import { openPerson } from "../personSheet.js";
import { attachRowArrows } from "../rowArrows.js";
import { attachVoice } from "../voice.js";
import { playButton, moreButton } from "../hero.js";
import { runSearch, SEARCH_TEXT, noResultsText } from "../searchflow.js";
import { viewOf, added, isSure, isSentence, lineOf, playHref, pageHref, nextEpisode } from "../finds.js";
import { recents } from "../recents.js";

// Coming back to Search: the words, the results and the place.
let searchMemory = null;
addEventListener("aurora-profile", (e) => { if (e.detail && e.detail.relist) searchMemory = null; });
// #/search/<words> (a cast card in the player links there)
export const presetSearch = (q) => {
  if (q && q.trim()) searchMemory = { q: q.trim().slice(0, 80), scrollY: 0, owner: audienceKey() };
};

const pid = () => (state.profile && state.profile.id) || "";
const TYPING = 150; // ms after the last letter
const HOLD = 900; // a weak first answer waits this long for the catalogue's
const HOLD_SENTENCE = 3000; // …and a sentence longer: it may be a title's whole name
const THINK = 1100; // a sentence left standing this long is a question
const CATALOG_MIN = 3; // letters, while typing: the server asks the catalogue from here
const EXAMPLES = ["Something funny for the whole family", "A crime show like Breaking Bad", "A sad film set in space"];
const touch = () => matchMedia("(hover: none)").matches;
let ai = null; // whether this server can answer a sentence
const askable = () => (ai ||= api.aiStatus().then((s) => !!s.enabled).catch(() => false));
const answers = new Map(); // question -> { items } (this visit)

// ---------- the title that was meant ----------
const LEAD_W = 640;
const leadOf = (item, episode, { onLeave }) => {
  const phone = viewWidth() <= 760;
  const show = item.type === "show";
  const page = pageHref(item, episode);
  const open = () => { onLeave(item); navigate(page); };
  const art = phone ? item.cover || item.poster || backupPosterUrl(item) : landscapeOf(item) || item.cover || item.poster;
  const play = playButton("Play", async () => {
    onLeave(item);
    const href = playHref(item, episode);
    if (href) return navigate(href);
    play.classList.add("busy");
    try {
      const [whole] = await Promise.all([api.item(item.inLibrary), refreshProgress().catch(() => {})]);
      const next = nextEpisode(whole.item || whole, state.progress);
      navigate(next ? `#/play/${encodeURIComponent(next.id)}` : page);
    } catch { navigate(page); }
  }, { "data-ui": "search.best.play" });
  const list = canList(item) && el("button", { type: "button", class: "btn btn-icon focusable", "data-ui": "search.best.mylist", onclick: () => setInMyList(item, !inMyList(item)) });
  const paintList = () => {
    if (!list) return;
    const on = inMyList(item);
    list.innerHTML = on ? icons.check : icons.plus;
    list.classList.toggle("on", on);
    list.setAttribute("aria-label", on ? "Remove from My List" : "Add to My List");
    list.title = list.getAttribute("aria-label");
  };
  paintList();
  const more = moreButton(null, { "data-ui": "search.best.more" });
  more.onclick = (e) => openCardMenu(more, item, {}, { keys: e.detail === 0 });
  const facts = [
    item.rating ? el("span", { class: "score", html: `${icons.star}<span>${item.rating}</span>` }) : null,
    el("span", {}, show ? "Show" : "Film"),
    item.year ? el("span", {}, String(item.year)) : null,
    ...(phone ? [] : (item.genres || []).slice(0, 2).map((g) => el("span", {}, g))),
  ].filter(Boolean);
  const story = item.synopsis || item.overview;
  const node = el("section", { class: `find-best${phone ? " slim" : ""}`, "aria-label": "Best match" },
    el("a", { class: "find-art focusable", href: page, "data-ui": "search.best.open", "aria-label": item.title, onclick: () => onLeave(item) },
      art ? posterImg(art, item.title, "card-poster", "card-fallback", { w: phone ? 240 : LEAD_W, eager: true, backup: item.cover || backupPosterUrl(item) }) : el("div", { class: "card-fallback" }, item.title)),
    el("div", { class: "find-say" },
      el("h2", { class: "find-title", dir: "auto", onclick: open }, item.title),
      episode
        ? el("div", { class: "find-episode" }, [`Season ${episode.season}`, episode.episode ? `Episode ${episode.episode}` : null].filter(Boolean).join(", "), episode.title ? el("span", { dir: "auto" }, episode.title) : null)
        : el("div", { class: "facts" }, ...facts),
      story && !episode ? el("p", { class: "find-story", dir: "auto" }, story) : null,
      el("div", { class: "find-acts" }, play, list, more)));
  node._item = item;
  node._paintList = paintList;
  return node;
};
const leadGhost = () => el("section", { class: `find-best${viewWidth() <= 760 ? " slim" : ""}`, "aria-hidden": "true" },
  el("div", { class: "find-art skeleton" }),
  el("div", { class: "find-say" }, el("div", { class: "skeleton", style: "width:min(300px,90%);height:34px" }), el("div", { class: "skeleton", style: "width:min(190px,60%);height:18px;margin-top:16px" }), el("div", { class: "skeleton", style: "width:122px;height:54px;margin-top:26px" })));

// ---------- a row, and a person over theirs ----------
const rowOf = (title, items, opts) => {
  const scroller = el("div", { class: "row-scroller" }, ...items.map((it, i) => card(it, { ...opts, eager: i < 8 })));
  const node = el("section", { class: "row" }, title, scroller);
  attachRowArrows(node, scroller);
  return { node, scroller, add: (more) => scroller.append(...more.map((it) => card(it, opts))) };
};
const JOB = { Acting: "Actor", Directing: "Director", Writing: "Writer", Production: "Producer" };
const personHead = (person, large) => {
  const head = el("button", { type: "button", class: `find-person focusable${large ? " large" : ""}`, "data-ui": "search.person.open" });
  const paint = (p) => {
    const letter = String(p.name).trim().charAt(0);
    const face = p.photo ? posterImg(p.photo, letter, "card-poster", "find-letter", { w: 92, eager: true }) : el("span", { class: "find-letter" }, letter);
    if ("alt" in face) face.alt = "";
    head.replaceChildren(
      el("span", { class: "find-face", "aria-hidden": "true" }, face),
      el("span", { class: "find-who" }, el("span", { class: "find-name", dir: "auto" }, p.name), JOB[p.dept] ? el("span", { class: "card-meta" }, JOB[p.dept]) : null));
    head.onclick = () => openPerson({ id: p.id || `name:${p.name}`, name: p.name, photo: p.photo || null });
  };
  paint(person);
  return { head, paint };
};

export const renderSearch = async (root) => {
  const owner = audienceKey(); // whoever this page was opened for
  askable();
  warmMyList().then(() => { const b = body.querySelector(".find-best"); if (b && b._paintList) b._paintList(); });

  // ---------- the field ----------
  const own = el("input", { type: "search", class: "focusable", id: "find-own", inputmode: "search", enterkeyhint: "search", autocomplete: "off", autocorrect: "off", autocapitalize: "off", spellcheck: "false", placeholder: "Films, shows, people", dir: "auto", "aria-label": "Search" });
  const wipe = el("button", { type: "button", class: "icon-btn focusable", "data-ui": "search.clear", "aria-label": "Clear search", html: icons.close, onclick: () => { type(""); own.focus({ preventScroll: true }); } });
  const box = el("div", { class: "find-field", html: icons.search });
  box.append(own, wipe);
  const bar = $("#find");
  let q = "";
  // the words, in whichever field is not being typed in
  const mirror = () => {
    for (const f of [own, bar]) if (f && f.value !== q && (f !== document.activeElement || !q)) f.value = q;
    wipe.hidden = !q;
  };

  const body = el("div", { class: "find-body" });
  const screen = el("div", { class: "screen finding" }, el("h1", { class: "sr" }, "Search"), box, body);

  // ---------- an answer on the page ----------
  let shown = null; // { q, lead, person, theirs, list } as painted
  let parts = null;
  const words = (it) => lineOf(it);
  const open = () => remember();
  const kidsOff = !!(state.profile && state.profile.kids);
  const tidy = () => { if (parts) parts.grid.stop(); parts = null; };
  const paintFirst = (r, sentence) => {
    const v = viewOf(r, { sentence });
    tidy();
    const grid = titleGrid({ make: (it, i) => card(it, { tick: true, words, eager: i < 12 }) });
    parts = { lead: null, person: null, theirs: null, grid, tail: el("div"), films: el("div", { class: "find-films" }), note: el("div", { class: "find-note" }) };
    if (v.lead) parts.lead = leadOf(v.lead, v.episode, { onLeave: open });
    if (v.person) {
      parts.person = personHead(v.person, true);
      parts.theirs = rowOf(parts.person.head, v.theirs, { tick: true, words });
    }
    body.replaceChildren(...[parts.lead, parts.theirs && parts.theirs.node, grid.node, parts.tail, parts.films, parts.note].filter(Boolean));
    grid.set(v.list);
    shown = { ...v, q };
    body.classList.remove("stale");
  };
  const paintMore = (r, sentence) => {
    const v = viewOf(r, { sentence });
    const a = added(shown, v);
    if (a.lead) {
      const node = leadOf(a.lead, v.episode, { onLeave: open });
      if (parts.lead) parts.lead.replaceWith(node); else body.prepend(node);
      parts.lead = node;
      shown.lead = a.lead;
    }
    if (parts.person && v.person && v.person.name === shown.person.name) { if (v.person.photo && !shown.person.photo) { shown.person = v.person; parts.person.paint(v.person); } }
    if (a.theirs.length) { parts.theirs.add(a.theirs); shown.theirs.push(...a.theirs); }
    if (a.list.length) { parts.grid.add(a.list); shown.list.push(...a.list); }
    if (a.row) lateRow = a.row;
  };
  let lateRow = null; // somebody the first answer did not know
  // settled: what goes with it, under everything
  const paintTail = (r) => {
    const p = lateRow || (r.person && !r.person.first && r.person.items && r.person.items.length ? { person: r.person, items: r.person.items } : null);
    const rows = [];
    if (p) rows.push(rowOf(personHead(p.person, false).head, p.items, { tick: true, words }).node);
    if ((r.related || []).length && r.relatedKind !== "person") rows.push(rowOf(el("h2", { class: "row-title", dir: "auto" }, r.relatedLabel), r.related, { tick: true }).node);
    parts.tail.replaceChildren(...rows);
  };

  // ---------- a sentence: films like that ----------
  let thinkTimer = 0;
  const askFilms = async (text, live) => {
    if (kidsOff || !(await askable()) || !live() || !parts) return false;
    const host = parts.films;
    if (host.childElementCount) return true; // (asked already)
    const known = answers.get(text);
    const grid = titleGrid({ make: (it, i) => card(it, { tick: true, words, eager: i < 8 }) });
    host.replaceChildren(el("h2", { class: "find-heading" }, /\b(show|shows|series|tv)\b/i.test(text) ? "Shows like that" : "Films like that"), grid.node);
    if (!known) grid.wait(viewWidth() <= 760 ? 6 : 7);
    try {
      const got = known || (await api.aiRecommend(text, 50, "any", "any", pid() || null));
      answers.set(text, got);
      if (!live()) return true;
      if (!host.isConnected) return true;
      const items = (got.items || []).map((it) => ({ ...it, key: it.inLibrary ? `lib:${it.inLibrary}` : it.imdbId }));
      if (items.length) grid.set(items);
      else host.replaceChildren();
      return items.length > 0;
    } catch (err) {
      if (!live()) return true;
      grid.wait(0);
      grid.say(el("div", { class: "grid-note" }, /minute/.test(err.message || "") ? "That was a lot of questions. Try again in a minute." : "No answer to that this time.",
        el("button", { type: "button", class: "btn small focusable", "data-ui": "search.retry", onclick: () => askFilms(text, live) }, "Try again")));
      return true;
    }
  };

  // ---------- one search ----------
  let seq = 0;
  let ctrl = null;
  let saveTimer = 0;
  const saveSoon = (text, now) => {
    clearTimeout(saveTimer);
    if (now) recents.add(text); else saveTimer = setTimeout(() => { if (q === text) recents.add(text); }, 1200);
  };
  const remember = () => { if (shown && shown.q) recents.add(shown.q); };
  const search = async (text, { committed = false, voice = false } = {}) => {
    const my = ++seq;
    const live = () => my === seq && screen.isConnected;
    if (ctrl) ctrl.abort();
    ctrl = new AbortController();
    const { signal } = ctrl;
    clearTimeout(thinkTimer);
    lateRow = null;
    if (!text) return paintStart();
    leaveStart();
    tmStart("search"); // [analytics] asked → shown (the time only; never the text)
    let hold = 0;
    let first = null;
    let painted = false;
    let films = null; // the recommender's answer to a sentence, on its way
    const show = () => {
      if (painted || !first || !live()) return;
      painted = true;
      clearTimeout(hold);
      paintFirst(first, isSentence(text, first));
      if (films) films();
    };
    // (asked while the catalogue looks for a title that is really called that)
    const think = () => {
      if (!live() || kidsOff) return;
      const wait = () => { if (painted) askFilms(text, live); else films = () => askFilms(text, live); };
      if (committed || answers.has(text)) wait(); else thinkTimer = setTimeout(wait, THINK);
    };
    // the shape of an answer, when the first one takes its time or is empty
    const outline = () => {
      if (!live() || painted) return;
      tidy();
      shown = null;
      body.classList.remove("stale");
      body.replaceChildren(leadGhost(), el("div", { class: "grid" }, ...placeholders(viewWidth() <= 760 ? 6 : 7)));
    };
    const ghost = setTimeout(() => { if (!shown) outline(); }, 220);
    const done = await runSearch({
      ask: ({ wait, pin }) => api.searchAll(text, { wait, commit: committed, voice, pin, profileId: pid(), signal }),
      paint: (r, step) => {
        if (voice && typeof r.q === "string" && r.q && r.q !== q) { q = r.q; mirror(); }
        if (step === "local") {
          first = r;
          const some = (r.results || []).length > 0;
          if (isSure(r) || !r.pending) show();
          else hold = setTimeout(isSentence(text, r) || some ? show : outline, isSentence(text, r) ? HOLD_SENTENCE : some ? HOLD : HOLD / 3);
          if (isSentence(text, r)) think();
          tmLap("search_results", "search", "library"); // [analytics]
          track("feat", { f: "search", hits: (r.results || []).filter((x) => x.source !== "stream").length });
          return;
        }
        if (painted) paintMore(r, isSentence(text, r)); else { first = r; show(); }
        tmLap("search_results", "search", "catalogue"); // [analytics]
      },
      busy: () => {},
      live, committed, q: text, minLen: CATALOG_MIN,
    });
    clearTimeout(ghost);
    if (!done || !live()) return;
    clearTimeout(hold);
    const again = el("button", { type: "button", class: "btn small focusable", "data-ui": "search.retry", onclick: () => search(text, { committed: true, voice }) }, SEARCH_TEXT.retry);
    if (!done.answer) { // the server itself did not answer
      tidy();
      shown = null;
      body.classList.remove("stale");
      body.replaceChildren(emptyState({ title: "Aurora is out of reach", text: "The server may be starting again. Give it a moment.", action: { label: "Try again", ui: "search.retry", onclick: () => search(text, { committed: true, voice }) } }));
      return;
    }
    if (!painted) { first = done.answer; show(); }
    paintTail(done.answer);
    const some = !!(shown.lead || shown.theirs.length || shown.list.length || parts.tail.childElementCount);
    if (some) saveSoon(q, committed);
    const settle = (asked) => {
      if (!live() || !parts) return;
      const empty = !some && !asked;
      parts.note.replaceChildren(...(done.failed && some ? [`${SEARCH_TEXT.partial} `, again]
        : !empty ? []
        : [done.failed ? emptyState({ title: "The catalogue did not answer", text: "Nothing on this server is called that.", action: { label: "Try again", ui: "search.retry", onclick: () => search(text, { committed: true, voice }) } })
          : done.note === "short" ? emptyState({ compact: true, text: "Keep typing, or press Enter to look further." })
          : emptyState({ title: noResultsText(q), text: "Check the spelling, or try fewer words.", action: { label: "Help me choose", href: "#/choose", ui: "search.choose", primary: false } })]));
    };
    const question = isSentence(text, done.answer) || (!some && committed && text.length >= 3);
    if (!question) return settle(false);
    clearTimeout(thinkTimer);
    settle(await askFilms(text, live));
  };
  const run = debounce(() => search(q), TYPING);
  const type = (text, { go = false, voice = false } = {}) => {
    const next = String(text).slice(0, 80);
    const same = next.trim() === q.trim();
    q = next.trim();
    mirror();
    if (go || !q) { run.cancel(); if (go && same && shown && shown.q === q && !body.classList.contains("stale") && !isSentence(q, { results: shown.lead ? [shown.lead] : [] })) return; return search(q, { committed: go, voice }); }
    if (same) return;
    body.classList.add("stale"); // what is on screen is no longer the answer
    run();
  };
  own.addEventListener("input", () => type(own.value));
  own.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); type(own.value, { go: true }); if (touch()) own.blur(); }
    else if (e.key === "Escape" && own.value) { e.preventDefault(); e.stopPropagation(); own.value = ""; type(""); }
  });
  const onFind = (e) => type(e.detail.q);
  const onGo = (e) => type(e.detail.q, { go: true });
  addEventListener("aurora-find", onFind);
  addEventListener("aurora-find-go", onGo);

  // ---------- before you type ----------
  let start = null;
  const leaveStart = () => { if (start) { start = null; body.replaceChildren(); } };
  const line = (text, { icon, ui, onRemove = null }) => el("div", { class: "find-line" },
    el("button", { type: "button", class: "focusable", "data-ui": ui, onclick: () => type(text, { go: true }) }, el("span", { html: icon, "aria-hidden": "true" }), el("span", { dir: "auto" }, text)),
    onRemove && el("button", { type: "button", class: "icon-btn focusable", "aria-label": `Forget ${text}`, "data-ui": "search.recent.forget", html: icons.close, onclick: onRemove }));
  const paintStart = () => {
    tidy();
    shown = null;
    body.classList.remove("stale");
    const mine = (start = {});
    const looked = el("section", { class: "find-list" });
    const paintLooked = () => {
      const list = recents.get().slice(0, 6);
      looked.hidden = !list.length;
      looked.replaceChildren(el("h2", {}, "You looked for"),
        ...list.map((t) => line(t, { icon: icons.clock, ui: "search.recent.pick", onRemove: () => { recents.remove(t); paintLooked(); } })));
    };
    paintLooked();
    const ask = el("section", { class: "find-list", hidden: true }, el("h2", {}, "Or say what you feel like"), ...EXAMPLES.map((t) => line(t, { icon: icons.new, ui: "search.example" })));
    const house = el("div");
    body.replaceChildren(
      el("nav", { class: "find-places", "aria-label": "Browse" },
        el("a", { class: "focusable only-phone", href: "#/movies", "data-ui": "nav.movies" }, "Movies"),
        el("a", { class: "focusable only-phone", href: "#/shows", "data-ui": "nav.shows" }, "Shows"),
        el("a", { class: "focusable", href: "#/choose", "data-ui": "search.choose" }, "Help me choose", el("span", { html: icons.chevronRight, "aria-hidden": "true" }))),
      el("div", { class: "find-start" }, looked, ask), house);
    recents.load().then(() => { if (start === mine) paintLooked(); }).catch(() => {});
    if (!kidsOff) askable().then((on) => { if (start === mine) ask.hidden = !on; });
    api.popular(pid()).then(({ items }) => {
      if (start === mine && items && items.length) house.replaceChildren(rowOf(el("h2", { class: "row-title" }, "Popular in this house"), items, { tick: true }).node);
    }).catch(() => {});
  };

  // ---------- the microphone ----------
  const wide = wideField();
  const spot = wide ? wide.closest(".find") : box;
  const voice = attachVoice(spot, wide || own, {
    onInterim: (t) => { run.cancel(); q = t.trim(); mirror(); body.classList.add("stale"); },
    onHeard: (t) => type(t, { go: true, voice: true }),
    onCancel: (before) => { q = before.trim(); mirror(); body.classList.remove("stale"); },
  });
  if (voice) { spot.append(voice.mic); body.before(voice.panel); }

  root.append(screen);
  const unsubLib = untilLeave(onMessage("library_updated", async () => {
    if (!screen.isConnected) return unsubLib();
    try { await loadLibrary(true); } catch { return; }
    if (q && screen.isConnected && scrollY < 40 && !document.querySelector(".ui-overlay")) search(q, { committed: true });
  }));
  const onList = () => { if (parts && parts.lead && parts.lead._paintList) parts.lead._paintList(); };
  addEventListener("aurora-mylist", onList);

  let stopRestore = () => {};
  if (searchMemory && searchMemory.owner !== audienceKey()) searchMemory = null; // somebody else's
  const typed = wide && wide.value.trim(); // (the first letter, typed in the bar on another page)
  if (typed) type(typed);
  else if (searchMemory && searchMemory.q) {
    const y = searchMemory.scrollY;
    type(searchMemory.q, { go: true });
    stopRestore = restoreScrollY(y);
  } else {
    mirror();
    paintStart();
    if (wide && !touch() && (!document.activeElement || document.activeElement === document.body)) wide.focus({ preventScroll: true });
  }
  return () => {
    searchMemory = { q, scrollY: scrollY || 0, owner };
    seq++;
    clearTimeout(saveTimer);
    clearTimeout(thinkTimer);
    run.cancel();
    if (ctrl) ctrl.abort();
    if (voice) { voice.stop(); voice.mic.remove(); }
    tidy();
    stopRestore();
    removeEventListener("aurora-find", onFind);
    removeEventListener("aurora-find-go", onGo);
    removeEventListener("aurora-mylist", onList);
  };
};
