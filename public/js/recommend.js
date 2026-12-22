// Recommending a title to people of the household, and what the person who
// got one can do with it — the website's half (the TV's is
// tv-native/src/householdRecs.ts + its screens; the server's rules are
// src/media/household.js).
//
//   recommendButton(item)   "Recommend" (title pages, the peek sheet, the end of a film)
//   openRecommend(item)     the sheet: pick people (faces), an optional note, Send
//   recNote(item)           "From Dana", the notes, Not for me (title pages)
//   dismissRec(item)        Not for me (with Undo)
//   muteFrom(item, who)     No more from Dana (with Undo)
//   watchArrivals()         the toast when something new arrives (main.js, once)
import { el, icons, toast, haptic, openDialog } from "./ui.js";
import { api } from "./api.js";
import { state } from "./state.js";
import { navigate } from "./router.js";
import { onMessage } from "./ws.js";
import { track } from "./usage.js";

// ---------- words (the TV prints the same: tv-native/src/householdRecs.ts) ----------
const NOTE_MAX = 140;
// A name or a title written right to left (Hebrew, Arabic) inside an English
// line is isolated with invisible direction marks (FSI … PDI), as the TV does:
// "נועם recommended Dune", "אבי 2 · Mute" keep their order and their own
// direction whatever sits beside them. A left-to-right one is left untouched.
const RTL_ANY = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
export const iso = (v) => {
  const t = String(v == null ? "" : v);
  return RTL_ANY.test(t) ? `\u2068${t}\u2069` : t;
};
export const names = (list) => {
  const n = (list || []).filter(Boolean).map(iso);
  if (n.length === 0) return "";
  if (n.length === 1) return n[0];
  if (n.length === 2) return `${n[0]} and ${n[1]}`;
  return `${n[0]} and ${n.length - 1} others`;
};
export const fromLine = (list) => ((list || []).length ? `From ${names(list)}` : "");
export const ROW_TITLE = "From people you know";
const HIDDEN_LINE = "Hidden from your recommendations";
export const arrivalLine = (unseen) =>
  unseen.length === 1
    ? `${iso(unseen[0].hh.from[0].name)} recommended ${iso(unseen[0].title)}`
    : `${unseen.length} new recommendations for you`;

// ---------- which title ----------
const isEpisode = (item) => !!item && !!item.showId && item.type !== "show";
// The key the server keeps a title under: its IMDb id, else its library id
// (an episode stands for its show).
export const recKeyOf = (item) => {
  if (!item) return null;
  if (/^tt\d{4,12}$/.test(String(item.imdbId || "")) && !isEpisode(item)) return item.imdbId;
  if (isEpisode(item)) return item.showId ? `lib:${item.showId}` : null;
  const id = String(item.id || "");
  if (!id || id.startsWith("torrent|") || id.startsWith("stream|") || item.source === "stream") return null;
  return `lib:${id}`;
};
// What is sent: a library title by id (the server looks it up), a catalogue
// title described (the same shape My List keeps for it).
export const recRefOf = (item) => {
  if (!item) return null;
  if (isEpisode(item)) return item.showId ? { id: item.showId } : null;
  const id = String(item.id || "");
  if (id && item.source !== "stream" && !id.startsWith("torrent|") && !id.startsWith("stream|")) return { id };
  if (!/^tt\d{4,12}$/.test(String(item.imdbId || ""))) return null;
  return {
    imdbId: item.imdbId,
    type: item.type === "show" || item.type === "series" ? "show" : "movie",
    title: item.title || "",
    poster: item.cover || item.poster || null,
    year: item.year || null,
    genres: item.genres || [],
    rating: item.rating || null,
  };
};
const typeOf = (item) => (item && (item.type === "show" || item.type === "series" || isEpisode(item)) ? "show" : "movie");
const titleOf = (item) => (isEpisode(item) ? item.showTitle || item.title : item.title) || "this";
export const canRecommend = (item) => !!state.profile && !!recRefOf(item) && !!recKeyOf(item);

// ---------- the button ----------
export const recommendButton = (item, { ui = "detail.recommend", className = "btn focusable", label = "Recommend", onOpen = null } = {}) => { // data-ui
  if (!canRecommend(item)) return null;
  const b = el("button", {
    "data-ui": ui,
    type: "button",
    class: `${className} btn-recommend`,
    "aria-haspopup": "dialog",
    html: icons.recommend + `<span>${label}</span>`,
    onclick: (e) => {
      e.stopPropagation();
      if (onOpen) onOpen();
      openRecommend(item);
    },
  });
  return b;
};

// ---------- the sheet ----------
// Made for a household of sixty: a search field, then the people this person
// shares with most lately ("You and them"), then everyone by name. A press
// marks; the note and Send stay in view. Between the two: who might love it (the server's guess).
const TOP = 8;
const MIGHT = 5;
const plain = (v) => String(v || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const faceOf = (p) => el("span", { class: "person-face", style: p.color && !p.avatarImage ? { background: p.color } : null, "aria-hidden": "true" }, p.avatarImage ? el("img", { src: p.avatarImage, alt: "", loading: "lazy" }) : p.avatar || (p.name || "?")[0]);
// Who sent something to this person, or got something from them: id -> when, the newest
const lately = async (pid) => {
  const at = new Map();
  const note = (who, when) => { const t = Date.parse(when) || +when || 0; if (who && t > (at.get(who) || 0)) at.set(who, t); };
  const [got, sent] = await Promise.all([api.household(pid).catch(() => null), api.householdSent(pid).catch(() => null)]);
  for (const i of (got && got.items) || []) for (const f of (i.hh && i.hh.from) || []) note(f.id, f.at);
  for (const i of (sent && sent.items) || []) for (const f of (i.hh && i.hh.to) || []) note(f.id, f.at);
  return at;
};
const linkOf = (item) => `${location.origin}${location.pathname}#/${/^tt/.test(item.imdbId || "") ? `discover/${typeOf(item) === "show" ? "series" : "movie"}/${item.imdbId}` : `${typeOf(item)}/${item.showId || item.id}`}`;

// The sheet itself. `load` gives the people ({ id, name, state, line, might? }), `go` is told who was
// picked: it answers with words to show (nothing went out), or with nothing (done, the sheet closes).
let openNow = null;
const peopleSheet = async ({ title, sub, tags, extra = null, foot = [], word, load: ask, go, onOpen }) => {
  const pid = state.profile.id;
  const chosen = new Map(); // id -> person
  let people = null;
  let recent = new Map();
  let query = "";

  const find = el("input", { type: "search", class: "in focusable", placeholder: "Find someone", "aria-label": "Find someone", autocomplete: "off", spellcheck: "false" });
  const search = el("div", { class: "share-find hidden" }, find);
  const list = el("div", { class: "share-people" }, Array.from({ length: 5 }, () => el("div", { class: "line person", "aria-hidden": "true" }, el("span", { class: "person-face skeleton" }), el("span", {}, el("i", { class: "skeleton", style: "display:block;width:130px;height:16px" })))));
  const send = el("button", { type: "button", class: "btn btn-primary focusable", "data-ui": tags.send, disabled: true }, word([]));
  const said = el("p", { class: "share-said hidden", role: "status" });
  const say = (text) => { said.textContent = text || ""; said.classList.toggle("hidden", !text); };

  const paintSend = () => {
    send.textContent = word([...chosen.values()]);
    send.disabled = !chosen.size;
  };
  const lineOf = (p, i, among) => {
    const can = p.state === "ok" || p.state === "sent";
    const row = el("button", { type: "button", class: "line person focusable", "data-ui": tags.person, "data-pid": p.id, "aria-pressed": String(chosen.has(p.id)), disabled: !can, onclick: () => {
      if (chosen.has(p.id)) chosen.delete(p.id); else chosen.set(p.id, p);
      row.setAttribute("aria-pressed", String(chosen.has(p.id)));
      haptic(6);
      say("");
      paintSend();
      // found by name: the field is ready for the next one
      if (query && chosen.has(p.id)) { find.value = query = ""; paint(); if (matchMedia("(hover: hover)").matches) find.focus(); }
    } }, faceOf(p), el("span", {}, el("b", { dir: "auto" }, p.name), p.line || (p.might !== undefined && among !== "might") ? el("small", {}, p.line || "Might love it") : null), el("span", { class: "person-tick", "aria-hidden": "true", html: icons.check }));
    return row;
  };
  const paint = () => {
    const by = (a, b) => a.name.localeCompare(b.name);
    const q = plain(query).trim();
    if (q) {
      const hit = people.filter((p) => plain(p.name).includes(q)).sort((a, b) => (plain(b.name).startsWith(q) - plain(a.name).startsWith(q)) || by(a, b));
      return list.replaceChildren(...(hit.length ? hit.map(lineOf) : [el("p", { class: "modal-text share-none" }, `Nobody called \u201c${query.trim()}\u201d`)]));
    }
    const near = people.filter((p) => recent.has(p.id)).sort((a, b) => recent.get(b.id) - recent.get(a.id)).slice(0, TOP);
    const might = people.length < 9 ? [] : people.filter((p) => p.might !== undefined && !near.includes(p)).sort((a, b) => a.might - b.might).slice(0, MIGHT);
    const rest = people.filter((p) => !near.includes(p) && !might.includes(p)).sort(by);
    const heads = near.length + might.length > 0 && rest.length > 0;
    list.replaceChildren(...[
      extra,
      heads && near.length && el("h3", {}, "You and them"), ...near.map(lineOf),
      might.length && el("h3", {}, "Might love it"), ...might.map((p) => lineOf(p, 0, "might")),
      heads && el("h3", {}, "Everyone"), ...rest.map(lineOf),
      !people.length && el("p", { class: "modal-text share-none" }, "There is nobody else here yet."),
    ].filter(Boolean));
  };
  find.addEventListener("input", () => { query = find.value; paint(); list.parentNode.scrollTop = 0; });
  find.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); list.querySelector(".person:not(:disabled)")?.click(); } });
  send.addEventListener("click", async () => {
    send.disabled = true;
    try {
      const words = await go([...chosen.values()]);
      if (!words) return d.close("sent");
      say(words);
      await load();
      for (const id of [...chosen.keys()]) { const p = people.find((x) => x.id === id); if (!p || (p.state !== "ok" && p.state !== "sent")) chosen.delete(id); }
      paint();
    } catch (err) { say((err && err.message) || "That didn't work. Try again."); }
    paintSend();
  });

  const d = openDialog({
    title, sub, size: "s", cls: "share", closeUi: tags.close,
    body: list, actions: [said, ...foot, send], focus: () => d.head.querySelector(".modal-x"),
    onClose: () => { openNow = null; },
  });
  openNow = d;
  d.body.before(search); // (above what scrolls: always in reach)
  const load = async () => { people = ((await ask()) || {}).people || []; };
  try { [, recent] = await Promise.all([load(), lately(pid)]); } catch (err) { people = []; say((err && err.message) || "That didn't work. Try again."); }
  if (openNow !== d) return;
  if (people.length >= 9) { search.classList.remove("hidden"); d.card.classList.add("many"); }
  if (onOpen) onOpen(people);
  paint();
  if (people.length >= 9 && matchMedia("(hover: hover)").matches) find.focus({ preventScroll: true });
};

export const openRecommend = (item) => {
  if (!canRecommend(item) || openNow) return;
  const pid = state.profile.id;
  const note = el("input", { type: "text", class: "in focusable", placeholder: "Add a note", "aria-label": "Add a note", dir: "auto", autocomplete: "off" });
  note.addEventListener("input", () => { const c = Array.from(note.value); if (c.length > NOTE_MAX) note.value = c.slice(0, NOTE_MAX).join(""); });
  note.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); note.parentNode.querySelector(".btn-primary:not(:disabled)")?.click(); } });
  track("feat", { f: "hhrec-open" });
  return peopleSheet({
    title: `Share ${iso(titleOf(item))}`, tags: { person: "recommend.person", send: "recommend.send", close: "recommend.close" }, // data-ui
    extra: el("button", { type: "button", class: "line person focusable", "data-ui": "recommend.link", onclick: async () => {
      const url = linkOf(item);
      try { await navigator.clipboard.writeText(url); toast("Link copied"); } catch { window.prompt("The link", url); }
    } }, el("span", { class: "person-face plain", html: icons.link, "aria-hidden": "true" }), el("span", {}, el("b", {}, "Copy link"))),
    foot: [note],
    word: (who) => (who.length === 1 && iso(who[0].name).length <= 12 ? `Send to ${iso(who[0].name)}` : who.length ? `Send to ${who.length}` : "Send"),
    load: () => api.recommendPeople(pid, recKeyOf(item), typeOf(item)),
    onOpen: (people) => {
      const mine = people.find((p) => p.state === "sent" && p.note);
      if (mine) note.value = mine.note; // what they already have from you, to change
    },
    go: async (who) => {
      const r = await api.recommend(pid, who.map((p) => p.id), recRefOf(item), note.value);
      const refused = (r.refused || []).map((x) => x.line).filter(Boolean);
      if (!(r.sent || []).length) return refused.join(". ") || r.line || "Nothing was sent";
      track("feat", { f: "hhrec-send" });
      toast([`Sent to ${names(r.sent.map((x) => x.name))}`, ...refused].join(". "));
      return null;
    },
  });
};

// Watching together: who to ask in. `here`: the ids of those who are in already; `link`: start
// with nobody asked, for somebody who gets the link another way.
export const askTogether = (item, { here = [], go, link = null }) => {
  if (openNow) return;
  return peopleSheet({
    title: "Watch together", sub: here.length ? null : "They see it at once, on their Home or on their phone.",
    tags: { person: "party.ask.person", send: "party.ask.send", close: "party.ask.close" }, // data-ui
    extra: link && el("button", { type: "button", class: "line person focusable", "data-ui": "party.ask.link", onclick: () => { openNow.close(); link(); } },
      el("span", { class: "person-face plain", html: icons.link, "aria-hidden": "true" }), el("span", {}, el("b", {}, "Start with a link"), el("small", {}, "Send it to anyone who has Aurora"))),
    word: (who) => (who.length === 1 && iso(who[0].name).length <= 12 ? `Ask ${iso(who[0].name)} in` : who.length ? `Ask ${who.length} in` : "Ask them in"),
    load: async () => ({ people: ((await api.recommendPeople(state.profile.id, recKeyOf(item) || "", typeOf(item), true)) || {}).people.filter((p) => !here.includes(p.id)) }),
    go: async (who) => { await go(who); track("feat", { f: "party_ask" }); return null; },
  });
};

// ---------- receiving ----------
// Not for me: the title leaves this person's recommendations (from every
// sender; nobody is told). `onUndo` is called if they take it back.
export const dismissRec = async (item, { onDone = null, onUndo = null } = {}) => {
  const key = (item.hh && item.hh.key) || recKeyOf(item);
  if (!state.profile || !key) return false;
  const pid = state.profile.id;
  try {
    await api.householdDismiss(pid, key);
  } catch {
    toast("Couldn't hide that — try again", "⚠️");
    return false;
  }
  track("feat", { f: "hhrec-dismiss" });
  if (onDone) onDone();
  toast(HIDDEN_LINE, "🙈", {
    label: "Undo",
    onClick: async () => {
      try {
        await api.householdDismiss(pid, key, true);
        if (onUndo) onUndo();
      } catch { toast("Couldn't undo that", "⚠️"); }
    },
  });
  return true;
};

// No more from Dana: her recommendations stop reaching this person (she isn't told). Taken back
// here, or later in Settings, Watching, "People you muted".
export const muteFrom = async (item, who) => {
  const pid = state.profile && state.profile.id;
  if (!pid || !who.id) return;
  const keep = async (on) => {
    const now = ((await api.householdSettings(pid)).people || []).filter((x) => x.muted && x.id !== who.id).map((x) => x.id);
    await api.setHouseholdSettings(pid, { muted: on ? [...now, who.id] : now });
  };
  try { await keep(true); } catch { toast("Couldn't do that. Try again."); return; }
  const alone = (item.hh.from || []).length < 2;
  if (alone && item._onDismissed) item._onDismissed();
  toast(`No more from ${who.name}`, null, {
    label: "Undo",
    onClick: () => keep(false).then(() => { if (alone && item._onUndismissed) item._onUndismissed(); }, () => toast("Couldn't undo that. Try again.")),
  });
};

// “note” — Dana, as one line in the page's direction with the note and the
// name each kept whole in their own (a Hebrew note between English quotes
// otherwise has its quote marks and dash shuffled to the wrong ends); the
// dash never wraps away from the name.
// A note written in Hebrew (its first letter right-to-left) is a right-to-left
// line: right-aligned, the name at its end, the marks curling round it the
// way they do round an English one.
const RTL_FIRST = /^[^A-Za-z\u00C0-\u024F\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]*[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
export const noteLine = (note, name, cls) => {
  const rtl = RTL_FIRST.test(String(note || ""));
  return el("div", { class: cls, ...(rtl ? { dir: "rtl" } : {}) }, rtl ? "”" : "“", el("bdi", {}, note), rtl ? "“" : "”", name ? " " : "",
    name ? el("span", { style: { whiteSpace: "nowrap" } }, "— ", el("bdi", {}, name)) : "");
};

// The title page's lines: who recommended it, what they wrote, and Not for me.
// (The title counts as seen.) -> the node, or null when nobody did.
export const recNote = async (item) => {
  const key = state.profile && recKeyOf(item);
  if (!key) return null;
  const r = await api.householdFor(state.profile.id, key);
  const from = (r && r.from) || [];
  if (!from.length || r.dismissed) return null;
  const node = el("div", { class: "note from-them" },
    el("span", { class: "note-icon", "aria-hidden": "true", html: icons.recommend }),
    el("div", { class: "note-body" }, el("b", { dir: "auto" }, `From ${names([...new Set(from.map((f) => f.name))])}`), ...from.filter((f) => f.note).map((f) => noteLine(f.note, from.length > 1 ? f.name : null, "from-words"))),
    el("button", { type: "button", class: "btn small quiet focusable", "data-ui": "detail.hh.dismiss", onclick: () => dismissRec({ hh: { key } }, { onDone: () => node.classList.add("hidden"), onUndo: () => node.classList.remove("hidden") }) }, "Not for me"));
  return node;
};

// Something new arrived for the person on this device: the server's ping
// names no title (it rides a socket), so the list is asked for here, and
// each arrival is told once per tab.
const told = new Set();
// Somebody loved what you sent: one quiet line, once.
const toldLoved = async () => {
  const p = state.profile;
  const r = p && (await api.householdLoved(p.id).catch(() => null));
  const items = (r && r.items) || [];
  if (!items.length) return;
  toast(items.length === 1 ? items[0].line : `${items[0].line}, and ${items.length - 1} more`, null, { label: "Show", onClick: () => navigate("#/household/sent") });
};
export const watchArrivals = () => {
  // asked in to watch together
  onMessage("party_invite", ({ party: p, by }) => {
    if (!state.profile || !p || location.hash.includes(p.code)) return;
    toast(`${by} is watching ${p.title}. Come along?`, null, { label: "Join", onClick: () => navigate(`#/party/${p.code}`) });
  });
  onMessage("household_loved", (msg) => { if (state.profile && (!msg.profile || msg.profile === state.profile.id)) toldLoved(); });
  onMessage("household_recs", async (msg) => {
    const p = state.profile;
    if (!p || (msg && msg.profile && msg.profile !== p.id)) return;
    let r = null;
    try { r = await api.household(p.id); } catch { return; }
    if (!state.profile || state.profile.id !== p.id) return;
    const fresh = ((r && r.items) || []).filter((i) => i.hh && i.hh.unseen && !told.has(`${p.id}|${i.hh.key}|${i.hh.at}`));
    if (!fresh.length) return;
    for (const i of fresh) told.add(`${p.id}|${i.hh.key}|${i.hh.at}`);
    track("feat", { f: "hhrec-toast" });
    toast(arrivalLine(fresh), null, {
      label: "Show",
      onClick: () => {
        if (fresh.length === 1) {
          // the title itself (a card knows how to open)
          import("./components.js").then((m) => m.openItem(fresh[0]));
        } else navigate("#/household");
      },
    });
  });
};
