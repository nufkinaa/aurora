// Search: one answer. The person or the title you meant stands first and large,
// the rest lies under it, and what comes later is added below: nothing that is
// on screen moves. On a wide screen you type in the bar (shell.js: aurora-find),
// on a phone in this screen's own field.
import { el, $, icons, debounce, restoreScrollY, emptyState, posterImg, isPhone } from "../ui.js";
import { api } from "../api.js";
import { lite } from "../net.js";
import { track } from "../usage.js";
import { tmStart, tmLap } from "../telemetry.js"; // [analytics]
import { state, loadLibrary, audienceKey } from "../state.js";
import { untilLeave } from "../router.js";
import { onMessage } from "../ws.js";
import { card } from "../components.js";
import { titleGrid, placeholders } from "../grid.js";
import { warmMyList } from "../cardmenu.js";
import { wideField } from "../shell.js";
import { openPerson } from "../personSheet.js";
import { attachRowArrows } from "../rowArrows.js";
import { attachVoice } from "../voice.js";
import { runSearch, noResultsText } from "../searchflow.js";
import { viewOf, added, isSure, isSentence, wantsShows, lineOf } from "../finds.js";
import { leadOf, leadGhost } from "../lead.js";
import { recents } from "../recents.js";
import { land } from "../land.js";

// Coming back to Search: the words, the results and the place.
let searchMemory = null;
addEventListener("aurora-profile", (e) => { if (e.detail && e.detail.relist) searchMemory = null; answers.clear(); });
// #/search/<words>: a name to search for, from a person's sheet or the player
let given = "";
export const presetSearch = (q) => { given = String(q || "").trim(); };

const pid = () => (state.profile && state.profile.id) || "";
const TYPING = 150; // ms after the last letter
const HOLD = 900; // a weak first answer waits this long for the catalogue's
const HOLD_SENTENCE = 3000; // …and a sentence longer: it may be a title's whole name
const THINK = 1100; // a sentence left standing this long is a question
const CATALOG_MIN = 3; // letters, while typing: the server asks the catalogue from here
const EXAMPLES = ["Something funny for the whole family", "A crime show like Breaking Bad", "A sad movie set in space"];
const touch = () => matchMedia("(hover: none)").matches;
// whether this server can answer a sentence, for whoever is here (api.js keeps a yes and a no, but not a silence)
const askable = () => api.aiStatus().then((s) => !!s.enabled);
const answers = new Map(); // question -> { items } (this visit)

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
  const own = el("input", { type: "search", class: "focusable", id: "find-own", inputmode: "search", enterkeyhint: "search", autocomplete: "off", autocorrect: "off", autocapitalize: "off", spellcheck: "false", placeholder: "Movies, shows, people", dir: "auto", "aria-label": "Search" });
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
  const tidy = () => { if (parts) { parts.grid.stop(); if (parts.asked) parts.asked.stop(); } parts = null; };
  // (Down goes to the answer at once, also to the old one: a new one drawn in its place takes the focus over)
  const best = () => body.querySelector(".find-best .btn-primary") || body.querySelector(".focusable");
  let held = false;
  const holding = () => { held = body.contains(document.activeElement) || (held && document.activeElement === document.body); return held; };
  const paintFirst = (r, sentence) => {
    const v = viewOf(r, { sentence });
    const on = holding();
    tidy();
    const grid = titleGrid({ make: (it, i) => card(it, { words, eager: i < 12 }) });
    parts = { lead: null, person: null, theirs: null, grid, tail: el("div"), films: el("div", { class: "find-films" }), note: el("div", { class: "find-note" }) };
    if (v.lead) parts.lead = leadOf(v.lead, { episode: v.episode, onLeave: open });
    if (v.person) {
      parts.person = personHead(v.person, true);
      parts.theirs = rowOf(parts.person.head, v.theirs, { words });
    }
    body.replaceChildren(...[parts.lead, parts.theirs && parts.theirs.node, grid.node, parts.tail, parts.films, parts.note].filter(Boolean));
    grid.set(v.list);
    shown = { ...v, q };
    body.classList.remove("stale");
    if (on) land(best());
    held = false;
  };
  const paintMore = (r, sentence) => {
    const v = viewOf(r, { sentence });
    const a = added(shown, v);
    if (a.lead) {
      const node = leadOf(a.lead, { episode: v.episode, onLeave: open });
      const on = parts.lead && parts.lead.contains(document.activeElement);
      if (parts.lead) parts.lead.replaceWith(node); else body.prepend(node);
      parts.lead = node;
      shown.lead = a.lead;
      if (on) land(best());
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
    if (p) rows.push(rowOf(personHead(p.person, false).head, p.items, { words }).node);
    if ((r.related || []).length && r.relatedKind !== "person") rows.push(rowOf(el("h2", { class: "row-title", dir: "auto" }, r.relatedLabel), r.related, {}).node);
    parts.tail.replaceChildren(...rows);
  };

  // ---------- a sentence: films like that ----------
  let thinkTimer = 0;
  const askFilms = async (text, live, again = false) => {
    if (kidsOff || !(await askable()) || !live() || !parts) return false;
    const host = parts.films;
    if (host.childElementCount && !again) return true; // (asked already)
    const known = answers.get(text);
    if (parts.asked) parts.asked.stop();
    const grid = (parts.asked = titleGrid({ make: (it, i) => card(it, { words, eager: i < 8 }) }));
    host.replaceChildren(el("h2", { class: "find-heading" }, wantsShows(text) ? "Shows like that" : "Movies like that"), grid.node);
    if (!known) grid.wait(isPhone() ? 6 : 7);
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
      if (parts.lead) { host.replaceChildren(); return true; } // (something stands there already)
      grid.wait(0);
      grid.say(el("div", { class: "grid-note" }, /minute/.test(err.message || "") ? "That was a lot of questions. Try again in a minute." : "No answer to that this time.",
        el("button", { type: "button", class: "btn small focusable", "data-ui": "search.retry", onclick: () => askFilms(text, live, true) }, "Try again")));
      return true;
    }
  };

  // ---------- one search ----------
  let seq = 0;
  let ctrl = null;
  // Asked as the letter is typed, shown when the typing stops: the round trip passes inside that
  // pause. (Not on a slow line: every letter would be an answer nobody reads.)
  let ahead = null; // { text, ctrl, answer }
  const forget = () => { if (ahead) ahead.ctrl.abort(); ahead = null; };
  const askAhead = () => {
    forget();
    if (!q || lite()) return;
    const c = new AbortController();
    ahead = { text: q, ctrl: c, answer: api.searchAll(q, { ahead: true, profileId: pid(), signal: c.signal }) };
    ahead.answer.catch(() => {});
  };
  let saveTimer = 0;
  const saveSoon = (text, now) => {
    clearTimeout(saveTimer);
    if (now) recents.add(text); else saveTimer = setTimeout(() => { if (q === text) recents.add(text); }, 2500);
  };
  const remember = () => { if (shown && shown.q) recents.add(shown.q); };
  const search = async (text, { committed = false, voice = false } = {}) => {
    const my = ++seq;
    const live = () => my === seq && screen.isConnected;
    if (ctrl) ctrl.abort();
    const early = !committed && ahead && ahead.text === text ? ahead : null;
    if (early) ahead = null; else forget();
    ctrl = early ? early.ctrl : new AbortController();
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
      if (committed && (shown.lead || shown.theirs.length || shown.list.length)) recents.add(q); // (they may be gone again before it settles)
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
      holding();
      tidy();
      shown = null;
      body.classList.remove("stale");
      body.replaceChildren(leadGhost(), el("div", { class: "grid" }, ...placeholders(isPhone() ? 6 : 7)));
    };
    const ghost = setTimeout(() => { if (!shown) outline(); }, 220);
    const done = await runSearch({
      ask: ({ wait, pin }) => early && !wait ? early.answer : api.searchAll(text, { wait, commit: committed, voice, pin, profileId: pid(), signal }),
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
    const again = el("button", { type: "button", class: "btn small focusable", "data-ui": "search.retry", onclick: () => search(text, { committed: true, voice }) }, "Try again");
    if (!done.answer) { // the server itself did not answer
      tidy();
      shown = null;
      body.classList.remove("stale");
      body.replaceChildren(emptyState({ title: "Can't reach Aurora", text: "Check your connection, or give it a moment.", action: { label: "Try again", ui: "search.retry", onclick: () => search(text, { committed: true, voice }) } }));
      return;
    }
    if (!painted) { first = done.answer; show(); }
    paintTail(done.answer);
    const some = !!(shown.lead || shown.theirs.length || shown.list.length || parts.tail.childElementCount);
    if (some) saveSoon(q, committed);
    const settle = (asked) => {
      if (!live() || !parts) return;
      const empty = !some && !asked;
      parts.note.replaceChildren(...(done.failed && some ? ["There may be more: the catalogue didn't answer. ", again]
        : !empty ? []
        : [done.failed ? emptyState({ title: "The catalogue didn't answer", text: "Nothing on this server is called that.", action: { label: "Try again", ui: "search.retry", onclick: () => search(text, { committed: true, voice }) } })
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
    askAhead();
    run();
  };
  own.addEventListener("input", () => type(own.value));
  own.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); type(own.value, { go: true }); if (touch()) own.blur(); }
    else if (e.key === "Escape" && own.value) { e.preventDefault(); e.stopPropagation(); own.value = ""; type(""); }
  });
  const onFind = (e) => type(e.detail.q);
  const onGo = (e) => type(e.detail.q, { go: true });
  // Down from the field: what was meant, wherever on the screen the field is
  const onDown = (e) => {
    if (e.detail !== "down" || (document.activeElement !== own && document.activeElement !== bar)) return;
    const first = best();
    if (first) { e.preventDefault(); first.focus(); }
  };
  document.addEventListener("nav-move", onDown);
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
    const looked = el("section", { class: "find-list find-looked" });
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
        el("span", { class: "find-choose" }, // (side by side, also where they need a line of their own)
          el("a", { class: "focusable", href: "#/choose", "data-ui": "search.choose" }, "Help me choose", el("span", { html: icons.chevronRight, "aria-hidden": "true" })),
          kidsOff ? null : el("a", { class: "focusable", href: "#/group", "data-ui": "search.together" }, "Choose together", el("span", { html: icons.chevronRight, "aria-hidden": "true" })))),
      el("div", { class: "find-start" }, looked, ask), house);
    recents.load().then(() => { if (start === mine) paintLooked(); }).catch(() => {});
    if (!kidsOff) askable().then((on) => { if (start === mine) ask.hidden = !on; });
    api.popular(pid()).then(({ items }) => {
      if (start === mine && items && items.length) house.replaceChildren(rowOf(el("h2", { class: "row-title" }, "Popular in this house"), items, {}).node);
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
  if (given) { type(given, { go: true }); if (wide) wide.value = q; given = ""; } // (over the words still in the bar)
  else if (typed) type(typed);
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
    forget();
    if (ctrl) ctrl.abort();
    if (voice) { voice.stop(); voice.mic.remove(); }
    tidy();
    stopRestore();
    document.removeEventListener("nav-move", onDown);
    removeEventListener("aurora-find", onFind);
    removeEventListener("aurora-find-go", onGo);
    removeEventListener("aurora-mylist", onList);
  };
};
