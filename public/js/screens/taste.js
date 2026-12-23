// "Pick a few you loved" (#/taste): twelve posters, and a tap says "loved it". Home learns from
// them. Every tap is saved at once (POST …/taste/answer, "love"); a second tap takes it back.
// Somebody new meets it once, before Home (door.js firstStop); later it is under Settings,
// Watching, where what was said before stands under the posters and can be taken back too.
// WHICH posters is the server's choice (src/media/tastedeck.js): well known, varied, bent by the
// answers so far.
import { el, icons, posterImg, toast, haptic, debounce, emptyState } from "../ui.js";
import { api } from "../api.js";
import { state, setPersonPref } from "../state.js";
import { navigate, untilLeave, cameFrom } from "../router.js";

const MANY = 12;
const keyOf = (t) => t.imdbId || t.id;

export const renderTaste = async (root) => {
  const page = el("div", { class: "screen loved" });
  root.append(page);
  const pid = state.profile.id;
  const first = !!state.firstVisit;
  state.firstVisit = false;
  const leave = () => {
    if (!state.profile.prefs?.tasteAsked) setPersonPref("tasteAsked", true);
    if (first) { history.replaceState(history.state, "", "#/"); dispatchEvent(new HashChangeEvent("hashchange")); } // (Back does not come here again)
    else if (cameFrom()) history.back();
    else navigate("#/preferences");
  };

  let deck, had;
  try { [deck, had] = await Promise.all([api.tasteDeck(pid, { n: MANY }), api.taste(pid)]); }
  catch { return page.append(emptyState({ title: "Can't reach Aurora", text: "Check your connection, or give it a moment.", action: { label: "Try again", onclick: () => { page.remove(); renderTaste(root); } } })); }
  if (!page.isConnected) return;

  // ---------- what was said: key -> { t, was } ----------
  const loves = new Map(had.liked.map((t) => [keyOf(t), { t, was: null }]));
  const nopes = new Map(had.disliked.map((t) => [keyOf(t), { t, was: null }]));
  const save = (t, verdict) => (t.imdbId ? api.tasteAnswer(pid, { imdbId: t.imdbId, id: t.id, title: t.title, verdict })
    : api.setTaste(pid, [...loves.values()].map((x) => x.t))); // (an old pick known only by the library's number)

  // a poster that is on or off; `on` is what a press says, `off` what taking it back says
  const tile = (t, said, verdict) => {
    const key = keyOf(t);
    const b = el("button", { type: "button", class: "card love focusable", "data-ui": verdict === "love" ? "taste.love" : "taste.unnope", "aria-label": t.title, "aria-pressed": String(said.has(key)) },
      el("span", { class: "card-pic" }, posterImg(t.poster || t.cover, t.title, "card-poster", "card-fallback", { w: 360, eager: true }), el("i", { class: "love-mark", html: verdict === "love" ? icons.heart : icons.thumbDown })));
    b.onclick = async () => {
      const on = !said.has(key);
      const was = said.get(key)?.was || null;
      if (on) said.set(key, { t, was: null }); else said.delete(key);
      b.setAttribute("aria-pressed", String(on));
      haptic(on ? 10 : 6);
      paint();
      try {
        const r = await save(t, on ? verdict : was);
        if (on && r.was && r.was !== verdict && said.has(key)) said.get(key).was = r.was; // (taking it back puts the older answer back)
      } catch {
        if (on) said.delete(key); else said.set(key, { t, was });
        b.setAttribute("aria-pressed", String(!on));
        paint();
        toast("That wasn't saved. Try again.");
      }
    };
    return b;
  };

  // ---------- the twelve ----------
  const shown = new Set(); // already put in front of them today
  let twelve = [];
  const grid = el("div", { class: "grid" });
  const none = el("p", { class: "loved-none" });
  const empty = () => (twelve.length ? "" : "Aurora has nothing to show you right now. Look for one by its name."); // (a page of two buttons says nothing)
  const deal = (cards) => {
    for (const c of cards) shown.add(c.imdbId);
    const free = twelve.filter((x) => !loves.has(keyOf(x.t)));
    // the loved ones stay where they are, unless they have filled the page
    if (free.length < 6) { twelve = cards.map((t) => ({ t, node: tile(t, loves, "love") })); }
    else twelve = twelve.map((x) => (loves.has(keyOf(x.t)) || !cards.length ? x : ((t) => ({ t, node: tile(t, loves, "love") }))(cards.shift())));
    grid.replaceChildren(...twelve.map((x) => x.node));
  };
  const others = el("button", { type: "button", class: "btn focusable", "data-ui": "taste.more" }, "Show me others");
  others.onclick = async () => {
    others.disabled = true;
    try {
      const r = await api.tasteDeck(pid, { n: MANY, queued: [...shown].slice(-120) });
      if (r.cards.length) { deal(r.cards); none.textContent = ""; } else toast("That was all of them.");
      grid.scrollIntoView({ block: "nearest" });
    } catch { toast("Can't reach Aurora. Try again."); }
    others.disabled = false;
    paint();
  };

  // ---------- or a title they have in mind ----------
  const input = el("input", { class: "in focusable", type: "search", placeholder: "Or look for one", autocomplete: "off", enterkeyhint: "search", "aria-label": "Look for a title", dir: "auto", "data-ui": "taste.search" });
  let turn = 0;
  input.addEventListener("input", debounce(async () => {
    const q = input.value.trim();
    const my = ++turn;
    let hits = null;
    if (q) hits = await api.searchAll(q, { wait: true, profileId: pid }).then((r) => (r.results || []).filter((t) => t.imdbId).slice(0, MANY), () => []);
    if (my !== turn || !page.isConnected) return;
    none.textContent = hits ? (hits.length ? "" : `Nothing called “${q}”.`) : empty();
    grid.replaceChildren(...(hits ? hits.map((t) => tile(t, loves, "love")) : twelve.map((x) => x.node)));
    if (!hits) for (const x of twelve) x.node.setAttribute("aria-pressed", String(loves.has(keyOf(x.t))));
    others.classList.toggle("gone", !!hits);
  }, 240));

  // ---------- the page ----------
  const count = el("span", { class: "sr", "aria-live": "polite" });
  const done = el("button", { type: "button", class: "btn focusable", "data-ui": "taste.done", onclick: leave });
  const before = loves.size;
  function paint() {
    const n = loves.size;
    count.textContent = n ? `${n} loved` : "";
    done.textContent = first && n === before ? "Skip" : "Done";
    done.classList.toggle("btn-primary", !first || n !== before);
  }
  // what was said another time, newest first; a press takes it back, another puts it back
  const row = (title, said, verdict) => (said.size ? el("section", { class: "row" }, el("h2", { class: "row-title" }, title),
    el("div", { class: "row-scroller" }, [...said.values()].reverse().map((x) => tile(x.t, said, verdict)))) : null);
  page.append(
    el("header", { class: "page-head" }, el("div", {}, el("h1", { class: "page-title" }, "Pick a few you loved"), el("p", { class: "page-sub" }, "Home learns from them.")), input),
    el("div", { class: "loved-grid" }, grid, none, el("div", { class: "loved-foot" }, others, done, count)),
    ...[row("You loved", loves, "love"), row("Not for you", nopes, "nope")].filter(Boolean));
  deal(deck.cards);
  none.textContent = empty();
  paint();
  untilLeave(() => { turn++; });
};
