// Choose together (#/group, #/group/:code). One person opens it and the room is there at once: a
// code, a QR code, and what to look for in one line that can change while people come in. Everybody
// answers the same films on their own phone; what they all like stands on the horizon at the end.
//
// The server decides everything (src/lib/grouppick.js, src/routes/group.js); this page draws the
// room it is handed and sends what the person did. The socket says "it changed" (group_update) and
// the page asks again; a slow poll stands in without one. The rules shared with the TV and the
// phone app are groupwords.js. A big screen can be the room's own: it shows the code, how far
// everybody is and the pick, and plays it when somebody presses Play on a phone.
// "Let Aurora choose": instead of answering films, everybody says what they are in the mood for.
import { el, icons, posterImg, toast, haptic, debounce, openDialog, emptyState, reducedMotion, setBusy } from "../ui.js";
import { api } from "../api.js";
import { state } from "../state.js";
import { navigate, untilLeave, screenTimers } from "../router.js";
import { send, onMessage } from "../ws.js";
import { currentScope } from "../focus.js";
import { land } from "../land.js";
import { qrSvg } from "../qr.js";
import { openMenu } from "../menu.js";
import { hero, playButton, moreButton } from "../hero.js";
import { rise } from "../horizon.js";
import { avatarOf } from "../avatar.js";
import { ls, sess } from "../store.js";
import { voteDeck } from "../votedeck.js";
import * as G from "../groupwords.js";

const device = (() => {
  let id = ls.get("aurora-group-device");
  if (!id || !/^[\w-]{6,40}$/.test(id)) { id = `web${Math.random().toString(36).slice(2, 12)}`; ls.set("aurora-group-device", id); }
  return id;
})();
const ROOM = "aurora-group"; // this tab's room: coming back lands in it
const PLAYED = "aurora-group-played"; // the pick this tab has played: Back from it does not start it again

const button = (label, onclick, { primary = false, ui = null } = {}) => el("button", { type: "button", class: `btn focusable${primary ? " btn-primary" : ""}`, "data-ui": ui, onclick }, label);
const words = (label, onclick, { ui = null } = {}) => el("button", { type: "button", class: "link-btn focusable", "data-ui": ui, onclick }, label);
const names = (list) => (list.length < 2 ? list[0] || "" : list.length > 3 ? `${list.length} people` : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`);

// A code from somebody else's screen: a room to choose in, or a film that is running.
export const askForCode = () => {
  const input = el("input", { class: "in code focusable", type: "text", maxlength: "4", placeholder: "K7MQ", autocapitalize: "characters", autocomplete: "off", "aria-label": "Code" });
  const wrong = el("p", { class: "ask-note", role: "alert" });
  const go = async () => {
    const code = input.value;
    try {
      await api.group.join(state.profile.id, { code, device, role: "voter", app: "web" });
      d.close();
      return navigate(`#/group/${code}`);
    } catch (e) {
      const party = e && e.status === 404 ? await api.party(code).catch(() => null) : null;
      if (party && party.item) { d.close(); return navigate(`#/party/${code}`); }
      wrong.textContent = e && e.status === 404 ? "Nobody has that code now. Look at their screen again." : e.message;
      input.select();
    }
  };
  input.addEventListener("input", () => { wrong.textContent = ""; input.value = G.tidyCode(input.value); if (input.value.length === 4) go(); });
  const d = openDialog({ title: "Type their code", sub: "The four letters on the other screen.", size: "s", body: [input, wrong], focus: input });
};

// ---------- following a room ----------
const followRoom = (pid, code, onRoom, onLost) => {
  let had = null;
  let at = Date.now();
  let stopped = false;
  let timer = null;
  let asking = false;
  let again = false;
  const take = (s) => {
    if (stopped || !G.newer(had, s)) return;
    had = s;
    at = Date.now();
    onRoom(s);
  };
  const ask = async () => {
    if (stopped) return;
    if (asking) { again = true; return; }
    asking = true;
    try { take((await api.group.get(pid, code, device)).session); }
    catch (e) { if (!stopped && (e.status === 404 || e.status === 403)) onLost(e); }
    asking = false;
    if (again) { again = false; return ask(); }
    clearTimeout(timer);
    const over = had && (had.phase === "ended" || had.phase === "chosen");
    if (!stopped) timer = setTimeout(ask, over ? 30000 : state.ws && state.ws.readyState === WebSocket.OPEN ? 15000 : 4000);
  };
  const watch = () => send({ type: "group_watch", code, device, profileId: pid, token: state.token || undefined });
  const offs = [
    onMessage("group_update", (d) => { if (d.code === code && (!had || d.rev > had.rev)) ask(); }),
    onMessage("welcome", () => { watch(); ask(); }),
  ];
  const seen = () => { if (document.visibilityState === "visible") ask(); };
  document.addEventListener("visibilitychange", seen);
  watch();
  untilLeave(() => {
    stopped = true;
    clearTimeout(timer);
    for (const off of offs) off();
    document.removeEventListener("visibilitychange", seen);
    send({ type: "group_unwatch" });
  });
  return { take, refresh: ask, since: () => Date.now() - at };
};

// ---------- the page ----------
export const renderGroup = async (root, params = {}) => {
  const page = el("div", { class: "screen together" });
  root.append(page);
  const pid = state.profile.id;
  const asked = G.tidyCode(params.code || "");
  const anew = () => { sess.drop(ROOM); navigate("#/group"); };
  const failed = (title, text) => page.replaceChildren(emptyState({ title, text, action: { label: "Start one here", onclick: anew } }));
  let first = null;
  let options = null;
  try {
    const rules = api.group.options(pid);
    rules.catch(() => {});
    const code = asked || sess.get(ROOM);
    if (code) {
      try { first = (await api.group.join(pid, { code, device, role: "voter", app: "web" })).session; }
      catch (e) { if (asked) return failed("That room is closed", "Ask for a new code, or start your own."); }
      if (first && !asked && G.stepOf(first) === "chosen") first = null; // (that evening is decided)
    }
    if (!first) first = (await api.group.create(pid, { settings: { kind: "movie", mood: "any", length: "any", limitSec: 180 }, device, role: "voter", app: "web" })).session;
    options = await rules;
  } catch {
    return failed("Can't reach Aurora", "Check your connection, or give it a moment.");
  }
  if (!page.isConnected) return;
  sess.set(ROOM, first.code);
  if (asked !== first.code) history.replaceState(null, "", `#/group/${first.code}`);
  room({ page, pid, options, first, anew });
};

const room = ({ page, pid, options, first, anew }) => {
  const { code } = first;
  const { later } = screenTimers();
  let s = first;
  let step = null;
  let drawn = "";
  let vote = null; // the cards, while they are answered
  let pressedPlay = false;
  let playing = false;
  let sayAgain = null; // the round this person is saying their mood again for

  const act = async (what, extra = {}, btn = null) => {
    setBusy(btn, true);
    try {
      const r = await api.group.act(pid, code, what, { device, ...extra });
      if (r && r.session) follow.take(r.session); else follow.refresh();
      return r;
    } catch (e) {
      toast(e.message || "That didn't work. Try again.");
      follow.refresh();
      return null;
    } finally { setBusy(btn, false); }
  };
  const follow = followRoom(pid, code, (next) => { s = next; paint(); }, (e) => {
    s = { ...s, phase: "ended", ended: { reason: e.status === 404 ? "" : e.message } };
    paint();
  });

  const host = () => !!(s.you && s.you.host);
  const isScreen = () => !!(s.you && s.you.role === "screen");
  const voters = () => G.peopleOf(s).filter((m) => m.role === "voter");
  const bigScreen = () => innerWidth >= 1200 && matchMedia("(hover: hover)").matches;
  const closeRoom = async (what) => { sess.drop(ROOM); navigate("#/"); await api.group.act(pid, code, what, { device }).catch(() => {}); };

  // ---------- the people: one node each, kept, so a ring glides instead of jumping ----------
  const seats = new Map();
  const row = el("div", { class: "seats", role: "list" });
  const seatOf = (m) => {
    const face = el("span", { class: "seat-face", html: '<svg class="ring" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="16.5" pathLength="100"/><circle cx="18" cy="18" r="16.5" pathLength="100"/></svg>' });
    face.append(avatarOf({ ...m, color: m.color || (state.profiles || []).find((p) => p.id === m.profileId)?.color }, { px: 58 }));
    return el("div", { class: "seat", role: "listitem" }, face, el("span", { class: "seat-name", dir: "auto" }, m.name), el("small", {}));
  };
  const paintSeats = () => {
    const now = step === "swipe" ? voters() : G.peopleOf(s);
    for (const [id, n] of seats) if (!now.some((m) => m.id === id)) { n.remove(); seats.delete(id); }
    for (const m of now) {
      let n = seats.get(m.id);
      if (!n) seats.set(m.id, (n = seatOf(m)));
      if (n.parentNode !== row) row.append(n);
      const done = s.phase === "vibe" || s.phase === "thinking" ? (m.vibed ? 1 : 0) : s.phase !== "swiping" ? 0 : m.done ? 1 : (m.answered || 0) / Math.max(1, s.deck.length);
      n.style.setProperty("--done", done.toFixed(3));
      n.classList.toggle("none", !done);
      n.classList.toggle("away", !!m.away);
      const note = m.away ? "Away" : m.role === "screen" ? "Screen" : m.on || "";
      if (n.lastChild.textContent !== note) n.lastChild.textContent = note;
    }
  };

  // ---------- small parts ----------
  const time = el("span", { class: "room-time" });
  const paintTime = () => {
    const t = G.timeLeft(s, follow.since());
    if (time.textContent !== t) time.textContent = t;
    time.classList.toggle("hurry", !!t && G.secondsLeft(s, follow.since()) <= 20);
  };
  const tick = setInterval(paintTime, 1000);
  untilLeave(() => clearInterval(tick));

  const more = (lines) => moreButton((e) => openMenu(e.currentTarget, [
    ...lines, "-",
    { icon: icons.out, label: "Leave", do: () => closeRoom("leave"), ui: "group.leave" },
    host() && s.members.length > 1 && { icon: icons.close, label: "Close the room for everybody", do: () => closeRoom("end"), ui: "group.end", danger: true },
  ], { label: "More" }));
  const add = () => ({ icon: icons.plus, label: "Add a title", do: openSearch, ui: "group.add" });
  const films = () => ({ icon: icons.film, label: "Answer movies instead", do: () => act("again"), ui: "group.swipe" });

  // What to look for, as words in a line; pressing one changes it for the room.
  const wish = () => {
    const parts = [["kind", options.kinds], ["mood", options.moods], ["length", options.lengths]];
    const say = (key, o) => (key === "mood" && o.id === "any" ? "Any mood" : o.label);
    return el("p", { class: "wish" }, parts.map(([key, list]) => {
      const now = list.find((o) => o.id === s.settings[key]) || list[0];
      if (!host()) return el("span", {}, say(key, now));
      const b = el("button", { type: "button", class: "focusable", "data-ui": "group.option", "data-fk": key, "aria-haspopup": "menu" }, say(key, now), el("i", { html: icons.chevronDown }));
      b.onclick = () => openMenu(b, list.map((o) => ({ label: say(key, o), on: o === now, icon: o === now ? icons.check : "<svg></svg>", do: () => act("settings", { settings: { [key]: o.id } }) })), { label: say(key, now) });
      return b;
    }));
  };

  // ---------- the steps ----------
  const lobby = () => {
    const leads = host();
    const shows = leads || isScreen();
    const alone = s.members.length < 2;
    const go = leads && button("Start", () => act("start", {}, go), { primary: true, ui: "group.deal" });
    if (go) go.disabled = !s.voters;
    return el("div", { class: `lobby${shows ? "" : " guest"}` },
      el("div", { class: "lobby-say" },
        el("h1", {}, leads ? "Choose together" : "You're in"),
        el("p", {}, leads ? "Everybody says yes or no to the same movies, each on their own phone. What you all like wins."
          : `${(s.host && s.host.name) || "Whoever opened it"} starts when everybody is here.`),
        wish(), row,
        leads ? el("p", { class: "lobby-who", "aria-live": "polite" }, alone ? "Waiting for the others" : G.joinedLine(s)) : null,
        s.added.length ? el("p", { class: "lobby-added", dir: "auto" }, `Added: ${s.added.map((a) => a.title).join(", ")}`) : null,
        el("div", { class: "room-do" }, go,
          leads && options.ai && s.voters ? button("Let Aurora choose", (e) => act("ai", {}, e.currentTarget), { ui: "group.ai" }) : null,
          !leads && isScreen() ? button("Answer here too", (e) => act("role", { role: "voter" }, e.currentTarget), { ui: "group.votehere" }) : null,
          more([add(), leads && bigScreen() && { icon: icons.tv, label: isScreen() ? "Answer here too" : "Only show the pick here", do: () => act("role", { role: isScreen() ? "voter" : "screen" }), ui: "group.screen" }])),
        leads ? words("Did somebody else start? Type their code", askForCode, { ui: "group.join" }) : null),
      el("div", { class: "lobby-code" },
        shows ? el("div", { class: "qr", html: qrSvg(G.joinUrl(location.origin, code), { label: `Join ${code}` }) }) : null,
        el("strong", { "aria-label": `Code ${[...code].join(" ")}` }, code),
        el("p", {}, shows ? "Scan it with a phone, or type it there under Choose together." : "The code, if somebody is still coming.")));
  };

  const waitingFor = (done) => {
    const left = voters().filter((m) => !m[done] && !m.away && (isScreen() || m.id !== s.you?.id)).map((m) => m.name);
    return left.length ? `Waiting for ${names(left)}` : "Almost there";
  };
  const waiting = () => el("div", { class: "room-wait" },
    el("h1", { dir: "auto" }, waitingFor("done")), el("p", {}, time), row,
    el("div", { class: "room-do" }, host() ? button("Show it now", (e) => act("finish", {}, e.currentTarget), { primary: true, ui: "group.finish" }) : null,
      host() ? button("One more minute", (e) => act("extend", {}, e.currentTarget), { ui: "group.extend" }) : null, more([!isScreen() && add()])));

  const said = (pick) => (pick.everyone && pick.of > 1 ? (pick.of === 2 ? "You both said yes" : `All ${pick.of} of you said yes`) : pick.why);
  // the first two got the very same answers, and it was not a clean yes
  const tie = ({ index, picks: [a, b] }) => index === 0 && !!b && !a.everyone && ["yes", "maybe", "no", "missing"].every((k) => (a[k] || 0) === (b[k] || 0));
  let shown = null; // the picture, kept while the room looks at another pick
  const result = (arriving) => {
    const pick = G.currentPick(s);
    if (!pick) {
      shown = null;
      return el("div", { class: "room-wait" }, el("h1", {}, "No match this time"), el("p", {}, "Nobody said yes to the same one."),
        el("div", { class: "room-do" }, button("More movies", (e) => act("again", {}, e.currentTarget), { primary: true, ui: "group.again" }),
          options.ai ? button("Let Aurora choose", (e) => act("ai", {}, e.currentTarget), { ui: "group.ai" }) : null, more([])));
    }
    const c = pick.card;
    const r = s.result;
    const seen = c.seenBy && c.seenBy.length ? `${G.seenLine(c.seenBy)}.` : "";
    const spec = {
      item: c, p: 1, sun: false, small: "Tonight", big: said(pick), story: c.line || null,
      facts: [G.cardMeta(c), c.lib && "Ready to play"].filter(Boolean).map((t) => el("span", {}, t)),
      actions: [
        playButton(G.playLabel(s), (e) => { pressedPlay = true; act("choose", { key: pick.key }, e.currentTarget); }, { "data-ui": "group.play" }),
        G.hasNextPick(s) ? button("Something else", (e) => act("pick", { index: r.index + 1 }, e.currentTarget), { ui: "group.next" })
          : button("More movies", (e) => act("again", {}, e.currentTarget), { ui: "group.again" }),
        more([G.hasNextPick(s) && { icon: icons.replay, label: "Answer more movies", do: () => act("again"), ui: "group.again" }, options.ai && { icon: icons.new, label: "Let Aurora choose", do: () => act("ai"), ui: "group.ai" }]),
      ],
      after: tie(r) || seen ? el("p", { class: "hero-note" }, tie(r) ? "It was a tie. The stars decided." : seen) : null,
    };
    if (shown && !arriving) shown.set(spec); else shown = hero(spec, { cls: `tonight${arriving ? " arriving" : ""}` });
    if (arriving) {
      const { node } = shown;
      const light = rise();
      node.append(light);
      haptic(14);
      later(() => { node.classList.remove("arriving"); light.remove(); }, 2600);
    }
    const rest = r.picks.map((p, i) => [p, i]).filter(([, i]) => i !== r.index).slice(0, 8);
    return el("div", {}, shown.node, rest.length ? el("section", { class: "row under-hero" }, el("h2", { class: "row-title" }, "You also liked"),
      el("div", { class: "row-scroller" }, rest.map(([p, i]) => poster(p.card, () => { scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" }); act("pick", { index: i }); })))) : null);
  };
  const picture = (c, w) => el("span", { class: "card-pic" }, posterImg(c.poster, c.title, "card-poster", "card-fallback", { w, eager: true }));
  const poster = (c, onclick) => el("button", { type: "button", class: "card focusable", "aria-label": c.title, onclick }, picture(c, 360));

  // Let Aurora choose: what is this person in the mood for
  const mood = () => {
    const had = (s.ai && s.ai.mine) || { moods: [], text: "" };
    let picked = [...(had.moods || [])];
    const chips = el("div", { class: "moods", role: "group", "aria-label": "Up to three" });
    const mark = () => { for (const b of chips.children) b.setAttribute("aria-pressed", String(picked.includes(b.dataset.id))); };
    chips.append(...(options.vibes || []).map((v) => el("button", { type: "button", class: "focusable", "data-id": v.id, "data-ui": "group.vibe", onclick: () => { picked = G.toggleVibe(picked, v.id); mark(); haptic(6); } }, v.label)));
    mark();
    const input = el("input", { class: "in focusable", type: "text", maxlength: "80", placeholder: "Something else? “Not too long”, say", autocomplete: "off", enterkeyhint: "done", "aria-label": "Something else", dir: "auto", value: had.text || "" });
    const say = async (moods, text, btn) => { if (await act("vibe", { moods, text }, btn)) { sayAgain = null; paint(); } };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); say(picked, input.value); } });
    return el("div", { class: "room-wait" },
      el("h1", {}, "What are you in the mood for?"), el("p", {}, "Up to three. ", time), chips, input,
      el("div", { class: "room-do" }, button("Done", (e) => say(picked, input.value, e.currentTarget), { primary: true, ui: "group.vibe.done" }),
        button("Anything is fine", (e) => say([], "", e.currentTarget), { ui: "group.vibe.any" }), more([films()])), row);
  };
  const moodsIn = () => el("div", { class: "room-wait" },
    el("h1", { dir: "auto" }, waitingFor("vibed")), el("p", {}, time), row,
    el("div", { class: "room-do" }, host() ? button("Don't wait", (e) => act("ask", {}, e.currentTarget), { primary: true, ui: "group.ask" }) : null,
      !isScreen() ? button("Change my mood", () => { sayAgain = s.ai ? s.ai.round : null; paint(); }, { ui: "group.vibe.change" }) : null, more([films()])));
  const thinking = () => el("div", { class: "room-wait thinking" }, rise(), el("h1", {}, "Aurora is choosing"), el("p", {}, "From what each of you likes, and the mood you are in."), row);
  const found = () => {
    const a = s.ai || {};
    const picks = a.picks || [];
    const other = () => button("Another mood", (e) => act("ai", {}, e.currentTarget), { primary: !picks.length, ui: "group.ai" });
    if (!picks.length) return el("div", { class: "room-wait" }, el("h1", {}, "Nothing this time"), el("p", {}, a.note || ""),
      el("div", { class: "room-do" }, other(), button("Answer movies instead", (e) => act("again", {}, e.currentTarget), { ui: "group.swipe" }), more([])));
    return el("div", { class: "found" },
      el("h1", {}, "For tonight"), a.note ? el("p", { class: "found-note" }, a.note) : null,
      el("div", { class: "found-list" }, picks.map((p, i) => el("article", {}, picture(p.card, 480),
        el("div", {}, el("h2", { dir: "auto" }, p.card.title), el("p", { class: "found-meta" }, G.cardMeta(p.card)), p.why ? el("p", { dir: "auto" }, p.why) : null,
          p.for && p.for.length && p.for.length < voters().length ? el("p", { class: "found-meta", dir: "auto" }, G.forLine(p.for)) : null,
          el("button", { type: "button", class: `btn small focusable${i ? "" : " btn-primary"}`, "data-ui": "group.play", html: `${icons.play}<span>${G.playLabel(s)}</span>`, onclick: (e) => { pressedPlay = true; act("choose", { key: p.key }, e.currentTarget); } }))))),
      el("div", { class: "room-do" }, button("Something else", (e) => act("ask", {}, e.currentTarget), { ui: "group.ask" }), other(), more([films()])));
  };

  const chosen = () => {
    const c = s.chosen && s.chosen.card;
    const there = G.screenOf(s);
    sess.drop(ROOM);
    const here = !!c && G.playsHere(s, pressedPlay);
    const pick = `${code}|${(c && (c.key || c.id || c.imdbId)) || ""}`;
    if (here && (playing || sess.get(PLAYED) !== pick)) {
      if (!playing) { playing = true; later(() => { sess.set(PLAYED, pick); play(c); }, 700); }
      return el("div", { class: "room-wait thinking" }, rise(), el("h1", { dir: "auto" }, c.title), el("p", {}, "Starting"));
    }
    return el("div", { class: "room-wait" }, el("h1", { dir: "auto" }, c ? c.title : "Enjoy"),
      el("p", {}, `${s.chosen ? `${s.chosen.by} pressed Play. ` : ""}${there && !here ? (there.app === "tv" ? "Look at the TV." : "Look at the big screen.") : "Enjoy."}`),
      el("div", { class: "room-do" }, button("Done", () => navigate("#/"), { primary: true }), here ? button("Play it again", () => play(c), { ui: "group.play" }) : null));
  };
  const play = (c) => {
    if (c.id) return navigate(c.type === "movie" ? `#/play/${encodeURIComponent(c.id)}` : `#/show/${encodeURIComponent(c.id)}`);
    if (c.imdbId) navigate(`#/discover/${c.type === "show" ? "series" : "movie"}/${encodeURIComponent(c.imdbId)}`);
  };
  const ended = () => {
    sess.drop(ROOM);
    return emptyState({ title: "This room is closed", text: (s.ended && s.ended.reason) || "", action: { label: "Start a new one", onclick: anew } });
  };

  // ---------- drawing ----------
  const stepNow = () => {
    const at = G.stepOf(vote ? { ...s, mine: vote.mine(s) } : s);
    return at === "vibed" && sayAgain != null && s.ai && sayAgain === s.ai.round && !isScreen() ? "vibe" : at;
  };
  const DRAW = { lobby, waiting, result, vibe: mood, vibed: moodsIn, thinking, ai: found, chosen, ended };
  // what each step shows besides the people and the clock: the same again draws nothing
  const people = () => voters().map((m) => [m.name, m.done, m.vibed, m.away]);
  const SHOWS = {
    lobby: () => [s.voters, s.members.length, s.you && s.you.role, s.settings, s.added], waiting: people, vibed: people,
    result: () => [s.result && [s.result.index, s.result.at], G.playLabel(s)], ai: () => [s.ai, G.playLabel(s)], chosen: () => s.chosen, ended: () => s.ended,
  };
  function paint() {
    const now = stepNow();
    const fresh = now !== step;
    const sig = now + JSON.stringify([host(), SHOWS[now] ? SHOWS[now]() : 0]);
    document.documentElement.classList.toggle("stage", now === "swipe");
    if (now === "swipe") {
      if (fresh) {
        vote = voteDeck({
          top: [el("button", { type: "button", class: "icon-btn focusable", "aria-label": "Leave", "data-ui": "group.leave", html: icons.close, onclick: () => closeRoom("leave") }), row, time],
          onAdd: openSearch, done: () => later(paint, 380),
          send: (key, verdict) => api.group.act(pid, code, "vote", { device, key, verdict }), sent: () => follow.refresh(),
        });
        page.replaceChildren(vote.node);
        scrollTo(0, 0);
        if (s.notice) toast(s.notice);
      }
      step = now;
      drawn = "";
      vote.update(s);
    } else if (sig !== drawn) {
      const arriving = now === "result" && (step === "swipe" || step === "waiting") && !reducedMotion();
      const fk = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.fk : null;
      if (now !== "result") shown = null;
      const node = DRAW[now](arriving);
      if (fresh) { node.classList.add("fresh"); scrollTo(0, 0); vote = null; }
      page.replaceChildren(node);
      step = now;
      drawn = sig;
      if (fk) land(page.querySelector(`[data-fk="${fk}"]`));
      else if (fresh && matchMedia("(hover: hover)").matches && currentScope() === document.body) land(page.querySelector(".btn-primary"));
    }
    paintSeats();
    paintTime();
  }
  untilLeave(() => document.documentElement.classList.remove("stage"));

  // ---------- a title somebody wants in ----------
  const openSearch = () => {
    const input = el("input", { class: "in focusable", type: "search", placeholder: "A movie or a show", autocomplete: "off", "aria-label": "A movie or a show", enterkeyhint: "search", dir: "auto" });
    const list = el("div", { class: "add-list" });
    let turn = 0;
    const hit = (h) => {
      const end = el("span", { class: "val" }, h.inDeck ? "In" : "Add");
      const b = el("button", { type: "button", class: "line focusable", disabled: !!h.inDeck, onclick: async () => {
        b.disabled = true;
        try {
          await api.group.act(pid, code, "add", { device, title: { id: h.id, imdbId: h.imdbId, type: h.type, title: h.title, year: h.year, poster: h.poster } });
          end.textContent = "In";
          follow.refresh();
        } catch (e) { b.disabled = false; toast(e.message || "That didn't work. Try again."); }
      } }, el("span", {}, el("b", { dir: "auto" }, h.title), el("small", {}, [h.year, h.type === "show" ? "Show" : "Movie"].filter(Boolean).join(", "))), end);
      b.prepend(el("span", { class: "add-pic" }, posterImg(h.poster, "", "card-poster", "card-fallback", { w: 92 })));
      return b;
    };
    input.addEventListener("input", debounce(async () => {
      const q = input.value.trim();
      const my = ++turn;
      if (!q) return list.replaceChildren();
      const r = await api.group.search(pid, code, q, device).catch(() => ({ results: [] }));
      if (my === turn) list.replaceChildren(...(r.results.length ? r.results.map(hit) : [el("p", { class: "add-none" }, `Nothing called “${q}”.`)]));
    }, 220));
    const d = openDialog({ title: "Add a title", sub: "It counts as your yes.", body: [input, list], focus: input, cls: "add-sheet" });
    untilLeave(d.close);
  };

  follow.take(first);
  follow.refresh();
};
