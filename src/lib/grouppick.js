// "What do we watch tonight?": the sessions. A few people in a room join one with a
// four-letter code, swipe yes / maybe / no through the same deck, and Aurora shows
// the overlap on the big screen.
//
// Like the watch party (lib/party.js), a dropped connection is "away" and not gone,
// the host's leaving hands the session on, and nothing is kept on disk. It is
// reached over HTTP (routes/group.js); the socket only says "something changed"
// (`group_update`), so what a member may see is decided in one place.
//
// THE PHASES
//   lobby     the code is up; people join; the starter sets mood, length and films /
//             series; anyone can add titles
//   swiping   everyone answers the deck (media/groupdeck.js) on their own device; ends
//             when every voter who is here is done, or at a SOFT time limit
//   result    the best pick, with the next ones behind "Something else"
//   vibe      ("Let Aurora pick") instead of swiping, every voting seat says its vibe
//   thinking  ONE model call is out (media/groupai.js); it answers through aiResult
//   ai        about three picks, each with its why
//   chosen    someone pressed Play; the session is gone a little later
//   ended     the host ended it, or it expired
//
// WHO VOTES. A member is a person on a device, a "voter" or a "screen" (the TV that
// started it, unless told "Vote here with the remote"). The ballot is the SEAT's:
// two devices signed in to one profile are two voters, which a household sharing one
// profile needs. The deck is still built for the PEOPLE (votersOf: one taste per
// profile).
//
// TIMEOUTS (opts)
//   lobbyMs   a code nobody started swiping with expires (20 min)
//   idleMs    a session nobody has looked at for this long ends (30 min)
//   maxMs     no session outlives an evening (4 h)
//   awayMs    no live socket and no request for this long is "away", and does not hold
//             up "everyone is done" (75 s)
//   keepMs    an ended / chosen session still answers "ended" this long (3 min)
//   limitSec  the default swipe time limit (3 min)
//
// Pure over a clock, a notify function and timers, so tests need no server.
"use strict";

const deck = require("../media/groupdeck");

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no I/O/0/1 look-alikes
const CODE_LEN = 4;
const LIMITS = [120, 180, 300]; // the swipe limits a starter can choose (seconds)
const THINK_LATE = "The AI didn't answer in time. Ask again, or swipe instead.";
const opts = {
  lobbyMs: 20 * 60 * 1000,
  idleMs: 30 * 60 * 1000,
  maxMs: 4 * 3600 * 1000,
  awayMs: 75 * 1000,
  keepMs: 3 * 60 * 1000,
  limitSec: 180,
  extendSec: 60,
  maxLimitSec: 10 * 60,
  maxMembers: 12,
  maxAddsEach: 5,
  deckMax: 40,
  vibeSec: 90, // how long the room waits for everyone's vibe (typing with a TV remote is slow)
  thinkMs: 40 * 1000, // a model call that never came back: the room is not left waiting
  wrongCodes: 12, // wrong codes one person may type …
  wrongWindowMs: 5 * 60 * 1000, // … in this long
};

let clock = () => Date.now();
let notify = () => {};
let onAsk = () => {}; // (code, askId): the route's model call (routes/group.js)
const sessions = new Map(); // code -> session
const wrong = new Map(); // profileId -> [times]

const now = () => clock();
const err = (status, error) => ({ status, error });

const newCode = () => {
  for (let tries = 0; tries < 80; tries++) {
    let code = "";
    for (let i = 0; i < CODE_LEN; i++) code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    if (!sessions.has(code)) return code;
  }
  return null;
};
const tidyCode = (code) => String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, CODE_LEN);
const tidyDevice = (d) => String(d || "").replace(/[^\w-]/g, "").slice(0, 40) || "default";
const memberKey = (profileId, device) => `${profileId}|${tidyDevice(device)}`;
const roleOf = (r) => (r === "screen" ? "screen" : "voter");
const appOf = (a) => (a === "tv" || a === "phone" ? a : "web");
const limitOf = (v) => {
  const n = Number(v);
  return LIMITS.includes(n) ? n : opts.limitSec;
};

// ---------- reading a session ----------
// the voting seats (member keys): one ballot each
const voters = (s) => {
  const out = [];
  for (const m of s.members.values()) if (m.role === "voter") out.push(m.key);
  return out;
};
// the people behind them (one taste per profile, for the deck)
const voterPeople = (s) => {
  const out = [];
  for (const m of s.members.values()) if (m.role === "voter" && !out.includes(m.profileId)) out.push(m.profileId);
  return out;
};
// "Dana (TV)" / "Dana (phone)" when one profile has more than one voting seat
// (`label`); `on` is the device word alone.
const APP_WORD = { tv: "TV", phone: "phone", web: "browser" };
const labelsOf = (s) => {
  const seats = new Map(); // profileId -> [member]
  for (const m of s.members.values()) {
    if (m.role !== "voter") continue;
    if (!seats.has(m.profileId)) seats.set(m.profileId, []);
    seats.get(m.profileId).push(m);
  }
  const out = new Map();
  for (const list of seats.values()) {
    if (list.length < 2) continue;
    const per = new Map();
    for (const m of list) {
      const word = APP_WORD[m.app] || "browser";
      const n = (per.get(word) || 0) + 1;
      per.set(word, n);
      out.set(m.key, { label: `${m.name} (${word}${n > 1 ? ` ${n}` : ""})`, on: `${word}${n > 1 ? ` ${n}` : ""}` });
    }
  }
  return out;
};
const isAway = (m, t = now()) => m.live <= 0 && t - m.seenAt > opts.awayMs;
const answeredBy = (s, seat) => {
  const b = s.ballots.get(seat);
  if (!b) return 0;
  let n = 0;
  for (const c of s.deck) if (b.has(c.key)) n++;
  return n;
};
// every voter who is here has answered every card
const everyoneDone = (s, t = now()) => {
  if (!s.deck.length) return false;
  const here = new Set();
  for (const m of s.members.values()) if (m.role === "voter" && !isAway(m, t)) here.add(m.key);
  if (!here.size) return false;
  for (const seat of here) if (answeredBy(s, seat) < s.deck.length) return false;
  return true;
};
// this seat has said its vibe this round
const vibedBy = (s, seat) => {
  const v = s.ai && s.ai.vibes.get(seat);
  return !!(v && v.round === s.ai.round);
};
// every voter who is here has said their vibe
const everyoneVibed = (s, t = now()) => {
  if (!s.ai) return false;
  const here = [];
  for (const m of s.members.values()) if (m.role === "voter" && !isAway(m, t)) here.push(m.key);
  return here.length > 0 && here.every((k) => vibedBy(s, k));
};
const nameOf = (s, pid) => {
  for (const m of s.members.values()) if (m.profileId === pid) return m.name;
  return null;
};

const publicCard = (s, c) => {
  const { seenBy, addedBy, certificate, ...rest } = c;
  const seen = (seenBy || []).map((pid) => nameOf(s, pid)).filter(Boolean);
  return {
    ...rest,
    ...(seen.length ? { seenBy: seen } : {}),
    ...(addedBy ? { addedBy: addedBy.name } : {}),
  };
};

// What one member sees. Ballots are private: their own answers and how far everyone
// else has got; the result is counted, never named.
const view = (s, key) => {
  const t = now();
  const me = s.members.get(key) || null;
  const ballot = me ? s.ballots.get(me.key) : null;
  const labels = labelsOf(s);
  const members = [...s.members.values()].map((m) => ({
    id: m.key,
    profileId: m.profileId,
    name: m.name,
    ...(labels.has(m.key) ? labels.get(m.key) : {}), // { label: "Dana (TV)", on: "TV" }
    avatar: m.avatar,
    avatarImage: m.avatarImage,
    color: m.color,
    role: m.role,
    app: m.app,
    host: m.key === s.hostKey,
    away: isAway(m, t),
    answered: m.role === "voter" ? answeredBy(s, m.key) : 0,
    done: m.role === "voter" && s.deck.length > 0 && answeredBy(s, m.key) >= s.deck.length,
    ...(s.ai && (s.phase === "vibe" || s.phase === "thinking") && m.role === "voter" ? { vibed: vibedBy(s, m.key) } : {}),
  }));
  const host = s.members.get(s.hostKey);
  const out = {
    code: s.code,
    rev: s.rev,
    phase: s.phase,
    round: s.round,
    now: t,
    createdAt: s.createdAt,
    expiresAt: expiresAt(s),
    settings: { ...s.settings },
    host: host ? { id: host.key, name: host.name, profileId: host.profileId } : null,
    you: me ? { id: me.key, profileId: me.profileId, role: me.role, host: me.key === s.hostKey } : null,
    members,
    voters: voters(s).length,
    added: s.adds.map((a) => ({ key: a.card.key, title: a.card.title, by: a.by.name, poster: a.card.poster || null })),
    deck: s.phase === "lobby" ? [] : s.deck.map((c) => publicCard(s, c)),
    mine: ballot ? Object.fromEntries([...ballot.entries()].filter(([k]) => s.deck.some((c) => c.key === k))) : {},
    deadline: s.phase === "swiping" || s.phase === "vibe" ? s.deadline : null,
    limitSec: s.phase === "vibe" ? opts.vibeSec : s.settings.limitSec, // (what the countdown counts down from)
    // the deal's plain word, when there is one (the unseen titles ran short)
    ...(s.notice && s.phase === "swiping" ? { notice: s.notice } : {}),
  };
  if (s.result) {
    out.result = {
      method: s.result.method,
      index: s.result.index,
      at: s.result.at,
      why: s.result.reason,
      picks: s.result.picks.map((p) => ({
        key: p.key, why: p.why, yes: p.yes, maybe: p.maybe, no: p.no, missing: p.missing, of: p.of, everyone: p.everyone,
        card: publicCard(s, p.card),
      })),
    };
  }
  if (s.ai && (s.phase === "vibe" || s.phase === "thinking" || s.phase === "ai")) {
    const mineV = me ? s.ai.vibes.get(me.key) : null;
    // (the seats that are here: an away one does not hold the ask up, so it is not counted either)
    const here = [...s.members.values()].filter((m) => m.role === "voter" && !isAway(m, t)).map((m) => m.key);
    out.ai = {
      round: s.ai.round,
      // this seat's vibe (this round's, or its last one to start from)
      mine: mineV ? { moods: [...mineV.moods], text: mineV.text, given: mineV.round === s.ai.round } : null,
      vibed: here.filter((k) => vibedBy(s, k)).length,
      of: here.length,
      asking: s.phase === "thinking",
      ...(s.phase === "ai" ? {
        source: s.ai.source || "ai",
        ...(s.ai.note ? { note: s.ai.note } : {}),
        picks: s.ai.picks.map((p) => ({ key: p.key, why: p.why, for: p.for || [], card: publicCard(s, p.card) })),
      } : {}),
    };
  }
  if (s.phase === "chosen") out.chosen = s.chosen ? { key: s.chosen.key, by: s.chosen.by, card: publicCard(s, s.chosen.card) } : null;
  if (s.phase === "ended") out.ended = { reason: s.endReason || "The session ended" };
  return out;
};

const expiresAt = (s) => {
  if (s.phase === "lobby") return Math.min(s.createdAt + opts.lobbyMs, s.touchedAt + opts.idleMs, s.createdAt + opts.maxMs);
  if (s.phase === "ended" || s.phase === "chosen") return (s.endedAt || now()) + opts.keepMs;
  return Math.min(s.touchedAt + opts.idleMs, s.createdAt + opts.maxMs);
};

// ---------- changing a session ----------
const bump = (s) => {
  s.rev++;
  try { notify(s.code, s.rev); } catch {}
};
const schedule = (s) => {
  clearTimeout(s.timer);
  s.timer = null;
  if ((s.phase === "swiping" || s.phase === "vibe") && s.deadline) {
    const wait = Math.max(0, s.deadline - now()) + 20;
    s.timer = setTimeout(() => sweep(), Math.min(wait, 2147483000));
    if (s.timer.unref) s.timer.unref();
  }
};

const toResult = (s, reason) => {
  const r = deck.results({ deck: s.deck, voters: voters(s), ballots: s.ballots });
  s.result = { ...r, index: 0, at: now(), reason };
  s.phase = "result";
  s.deadline = null;
  schedule(s);
  bump(s);
};

// The vibes are in (or the time is up, or the host asked now): the model is asked.
const toThinking = (s, reason) => {
  s.ai.askId = (s.ai.askId || 0) + 1;
  s.ai.askedAt = now();
  s.ai.reason = reason;
  s.ai.picks = [];
  s.ai.note = null;
  s.ai.source = null;
  s.phase = "thinking";
  s.deadline = null;
  schedule(s);
  bump(s);
  const id = s.ai.askId;
  try { onAsk(s.code, id); } catch {}
};
// The answer is in: the picks (already checked by the route), shown to the room.
const toAi = (s, { picks = [], source = "ai", note = null } = {}) => {
  s.ai.picks = picks.slice(0, 5);
  s.ai.source = source;
  s.ai.note = note || null;
  for (const p of s.ai.picks) { s.ai.shown.add(p.key); s.shown.add(p.key); }
  s.phase = "ai";
  s.deadline = null;
  schedule(s);
  bump(s);
};
// what moves a session on by itself after someone changed something
const settle = (s, t = now()) => {
  if (s.phase === "swiping" && everyoneDone(s, t)) toResult(s, "done");
  else if (s.phase === "vibe" && everyoneVibed(s, t)) toThinking(s, "done");
  else bump(s);
};

const endSession = (s, reason) => {
  if (s.phase === "ended") return;
  s.phase = "ended";
  s.endReason = reason;
  s.endedAt = now();
  s.deadline = null;
  clearTimeout(s.timer);
  bump(s);
};

// The clock moved on: deadlines, expiry. Called by the timers, and by every
// request (so a stopped timer never leaves a session stuck).
const sweep = () => {
  const t = now();
  for (const s of [...sessions.values()]) {
    if (s.phase === "ended" || s.phase === "chosen") {
      if (t - (s.endedAt || t) >= opts.keepMs) { clearTimeout(s.timer); sessions.delete(s.code); }
      continue;
    }
    if (t >= expiresAt(s)) {
      endSession(s, s.phase === "lobby" ? "The code expired" : "The session ended — nobody was using it");
      continue;
    }
    if (s.phase === "swiping") {
      if (s.deadline && t >= s.deadline) toResult(s, "time");
      else if (everyoneDone(s, t)) toResult(s, "done");
    } else if (s.phase === "vibe") {
      if (s.deadline && t >= s.deadline) toThinking(s, "time");
      else if (everyoneVibed(s, t)) toThinking(s, "done");
    } else if (s.phase === "thinking" && t - (s.ai.askedAt || t) >= opts.thinkMs) {
      // the answer never came: the plain word, and the ways on (ask again, swipe)
      toAi(s, { picks: [], source: "none", note: THINK_LATE });
    }
  }
};

const find = (code) => {
  sweep();
  return sessions.get(tidyCode(code)) || null;
};
// The member asking, or an error. Every request is a sign of life.
const memberAt = (code, actor, device) => {
  const s = find(code);
  if (!s) return { e: err(404, "That code has expired or is not right") };
  const m = s.members.get(memberKey(actor.profileId, device));
  if (!m) return { e: err(403, "You are not in this session") };
  m.seenAt = now();
  s.touchedAt = now();
  if (actor.name) m.name = actor.name;
  m.maxAge = actor.maxAge;
  hostBack(s, m);
  return { s, m };
};
// Only the host can start. One who is away (a phone that went dark, a closed tab) does
// not keep the room waiting: somebody who is here leads until they are back.
const nextHost = (s, t) => {
  const here = [...s.members.values()].filter((m) => m.key !== s.hostKey && !isAway(m, t));
  return here.find((m) => m.role === "voter") || here[0] || null;
};
const hostAway = (s, t) => {
  const next = isAway(s.members.get(s.hostKey), t) && nextHost(s, t);
  if (!next) return false;
  s.hostWas = s.hostWas || s.hostKey;
  s.hostKey = next.key;
  return true;
};
const hostBack = (s, m) => {
  if (s.hostWas !== m.key) return;
  s.hostWas = null;
  s.hostKey = m.key;
  bump(s);
};
const hostAt = (code, actor, device) => {
  const r = memberAt(code, actor, device);
  if (r.e) return r;
  if (r.m.key !== r.s.hostKey) return { e: err(403, "Only the person who started it can do that") };
  return r;
};

const memberOf = (actor, device, role, app) => ({
  key: memberKey(actor.profileId, device),
  profileId: actor.profileId,
  name: actor.name || "Someone",
  avatar: actor.avatar || null,
  avatarImage: actor.avatarImage || null,
  color: actor.color || null,
  maxAge: actor.maxAge, // a child's request (Children mode): the limit it came with
  device: tidyDevice(device),
  role: roleOf(role),
  app: appOf(app),
  joinedAt: now(),
  seenAt: now(),
  live: 0,
});

// actor: { profileId, name, avatar?, avatarImage?, maxAge? }
const create = (actor, settings = {}, { device, role, app } = {}) => {
  sweep();
  if (!actor || !actor.profileId) return err(400, "who is starting it?");
  // one session at a time per person and device: starting again ends the old one
  for (const s of sessions.values()) {
    if ((s.hostWas || s.hostKey) === memberKey(actor.profileId, device) && s.phase !== "ended" && s.phase !== "chosen") endSession(s, "A new session was started");
  }
  const code = newCode();
  if (!code) return err(503, "No free codes right now — try again in a minute");
  const m = memberOf(actor, device, role, app);
  const t = now();
  const s = {
    code,
    rev: 1,
    phase: "lobby",
    round: 1,
    createdAt: t,
    touchedAt: t,
    hostKey: m.key,
    hostWas: null, // who opened it, while they are away and somebody else leads
    settings: { ...deck.cleanSettings(settings), limitSec: limitOf(settings.limitSec) },
    members: new Map([[m.key, m]]),
    deck: [],
    adds: [],
    ballots: new Map(),
    shown: new Set(),
    gone: new Set(), // the keys of the cards keepTo took out
    ai: null, // "Let Aurora pick": { round, vibes: Map seat -> { moods, text, round }, picks, shown, askId, … }
    result: null,
    deadline: null,
    timer: null,
  };
  sessions.set(code, s);
  return { session: view(s, m.key) };
};

const join = (actor, code, { device, role, app } = {}) => {
  if (!actor || !actor.profileId) return err(400, "who is joining?");
  const clean = tidyCode(code);
  const s = clean.length === CODE_LEN ? find(clean) : null;
  if (!s || s.phase === "ended") {
    const t = now();
    const list = (wrong.get(actor.profileId) || []).filter((at) => t - at < opts.wrongWindowMs);
    if (list.length >= opts.wrongCodes) return err(429, "Too many wrong codes — wait a few minutes, then try again");
    list.push(t);
    wrong.set(actor.profileId, list);
    return err(404, s ? "That session has ended" : "No session with that code — check it against the screen");
  }
  const key = memberKey(actor.profileId, device);
  const known = s.members.get(key);
  // someone already in the room (a reload, a phone unlocked) comes back even after
  // Play was pressed and sees "Enjoy"; only a newcomer is told it is decided
  if (s.phase === "chosen" && !known) return err(409, "They have already picked — enjoy the movie");
  if (known) {
    // the same person on the same device: back from a reload or a lost connection
    known.seenAt = now();
    if (actor.name) known.name = actor.name;
    if (actor.avatar) known.avatar = actor.avatar;
    if (actor.avatarImage) known.avatarImage = actor.avatarImage;
    if (actor.color) known.color = actor.color;
    known.maxAge = actor.maxAge;
    s.touchedAt = now();
    hostBack(s, known);
    bump(s);
    return { session: view(s, key), rejoined: true };
  }
  if (s.members.size >= opts.maxMembers) return err(409, "This session is full");
  const m = memberOf(actor, device, role, app);
  s.members.set(key, m);
  s.touchedAt = now();
  bump(s);
  return { session: view(s, key) };
};

const get = (code, actor, device) => {
  const r = memberAt(code, actor, device);
  if (r.e) return r.e;
  return { session: view(r.s, r.m.key) };
};

// Somebody the titles must be right for came in (a child): what `allow(card)` refuses goes,
// from the titles added, the deck and the picks.
const keepTo = (code, allow) => {
  const s = sessions.get(tidyCode(code));
  if (!s || s.phase === "ended" || s.phase === "chosen") return;
  let out = 0;
  const kept = (list) => list.filter((x) => {
    const card = x.card || x;
    if (allow(card)) return true;
    s.gone.add(card.key);
    out++;
    return false;
  });
  s.adds = kept(s.adds);
  s.deck = kept(s.deck);
  if (s.ai) s.ai.picks = kept(s.ai.picks);
  if (s.result) {
    const { picks, index } = s.result;
    const current = picks[index];
    s.result.picks = kept(picks);
    s.result.index = Math.max(0, s.result.picks.indexOf(current));
    s.result.method = deck.methodOf(s.result.picks);
    if (s.result.picks.length < picks.length) s.result.at = now(); // (another result: the website draws it again by this)
  }
  if (!out) return;
  if (s.phase === "swiping" && !s.deck.length) toResult(s, "done");
  else settle(s);
};

// Someone leaves on purpose. The host leaving hands it on to the next voter
// who is here (else anyone); with nobody left, it ends.
const leave = (code, actor, device) => {
  const r = memberAt(code, actor, device);
  if (r.e) return r.e;
  const { s, m } = r;
  s.members.delete(m.key);
  // their ballot goes with them
  s.ballots.delete(m.key);
  if (!s.members.size) {
    endSession(s, `${m.name} left`);
    return { ok: true };
  }
  if (m.key === s.hostKey) s.hostKey = (nextHost(s, now()) || s.members.values().next().value).key;
  settle(s);
  return { ok: true };
};

const end = (code, actor, device) => {
  const r = hostAt(code, actor, device);
  if (r.e) return r.e;
  endSession(r.s, `${r.m.name} ended it`);
  return { ok: true };
};

const setSettings = (code, actor, device, raw = {}) => {
  const r = hostAt(code, actor, device);
  if (r.e) return r.e;
  const { s } = r;
  if (s.phase !== "lobby") return err(409, "The deck is already dealt");
  s.settings = { ...deck.cleanSettings({ ...s.settings, ...raw }), limitSec: limitOf(raw.limitSec != null ? raw.limitSec : s.settings.limitSec) };
  bump(s);
  return { session: view(s, r.m.key) };
};

// A member's own role: the TV's "Swipe on the TV too" (and back).
const setRole = (code, actor, device, role) => {
  const r = memberAt(code, actor, device);
  if (r.e) return r.e;
  r.m.role = roleOf(role);
  settle(r.s);
  return { session: view(r.s, r.m.key) };
};

// Who the deck is for (the route builds the deck for these people).
const votersOf = (code) => {
  const s = sessions.get(tidyCode(code));
  return s ? voterPeople(s) : [];
};
// Everyone in the room, screens too (whose evening the deck is: the
// household's memory of what was dealt, lib/groupdealt.js).
const peopleOf = (code) => {
  const s = sessions.get(tidyCode(code));
  return s ? [...new Set([...s.members.values()].map((m) => m.profileId))] : [];
};
// The age limits this room's children came with.
const agesOf = (code) => {
  const s = sessions.get(tidyCode(code));
  return s ? [...s.members.values()].map((m) => m.maxAge) : [];
};
const settingsOf = (code) => {
  const s = sessions.get(tidyCode(code));
  return s ? { ...s.settings } : null;
};
const shownOf = (code) => {
  const s = sessions.get(tidyCode(code));
  return s ? new Set([...s.shown, ...s.deck.map((c) => c.key)]) : new Set();
};

// The titles people added go in early (every other card from the second),
// so they are not left to the end of a deck nobody finishes.
const mergeAdds = (adds, cards, max) => {
  const out = [];
  const seen = new Set();
  const push = (c) => {
    if (!c || seen.has(c.key) || (c.imdbId && seen.has(c.imdbId)) || out.length >= max) return;
    seen.add(c.key);
    if (c.imdbId) seen.add(c.imdbId);
    out.push(c);
  };
  const a = [...adds];
  const b = [...cards];
  while (a.length || b.length) {
    if (b.length && (out.length % 2 === 0 || !a.length)) push(b.shift());
    else push(a.shift());
  }
  return out;
};

// Adding a title is a yes from every seat that added it (while it still votes).
const addsAreYes = (s) => {
  for (const a of s.adds) {
    for (const seat of [a.by.seat, ...a.also]) {
      const by = s.members.get(seat);
      if (by && by.role === "voter") ballotOf(s, seat).set(a.card.key, "yes");
    }
  }
  s.adds = [];
};

// The host deals the deck. `cards`: groupdeck.buildDeck for votersOf(code).
const start = (code, actor, device, cards = [], { empty = null, notice = null } = {}) => {
  const r = hostAt(code, actor, device);
  if (r.e) return r.e;
  const { s } = r;
  if (s.phase !== "lobby") return err(409, "The deck is already dealt");
  if (!voters(s).length) return err(409, "Nobody is swiping yet — join on a phone first");
  const added = s.adds.map((a) => ({ ...a.card, addedBy: a.by }));
  s.deck = mergeAdds(added, cards, opts.deckMax);
  if (!s.deck.length) return err(409, empty || "Nothing fits those choices — try another mood or length");
  addsAreYes(s);
  s.notice = notice || null;
  s.phase = "swiping";
  s.startedAt = now();
  s.deadline = now() + s.settings.limitSec * 1000;
  schedule(s);
  bump(s);
  return { session: view(s, r.m.key) };
};

// From the result (or a "nothing matched"): a fresh deck for another round; also
// "Swipe instead" from the AI's phases. Anyone in the room may ask: the host may be
// a TV, or away.
const AGAIN_FROM = ["result", "vibe", "thinking", "ai"];
const again = (code, actor, device, cards = [], { empty = null, notice = null } = {}) => {
  const r = memberAt(code, actor, device);
  if (r.e) return r.e;
  const { s } = r;
  if (!AGAIN_FROM.includes(s.phase)) return err(409, "Not now");
  const added = s.adds.map((a) => ({ ...a.card, addedBy: a.by }));
  if (!cards.length && !added.length) return err(409, empty || "Nothing new fits those choices — try another mood or length");
  if (!voters(s).length) return err(409, "Nobody is swiping yet — join on a phone first");
  for (const c of s.deck) s.shown.add(c.key);
  s.deck = mergeAdds(added, cards, opts.deckMax);
  s.ballots = new Map();
  addsAreYes(s);
  s.notice = notice || null;
  s.result = null;
  s.round++;
  s.phase = "swiping";
  s.startedAt = now();
  s.deadline = now() + s.settings.limitSec * 1000;
  schedule(s);
  bump(s);
  return { session: view(s, r.m.key) };
};

const ballotOf = (s, pid) => {
  let b = s.ballots.get(pid);
  if (!b) s.ballots.set(pid, (b = new Map()));
  return b;
};

// verdict: "yes" | "maybe" | "no" | null (take it back)
const vote = (code, actor, device, key, verdict) => {
  const r = memberAt(code, actor, device);
  if (r.e) return r.e;
  const { s, m } = r;
  if (s.phase !== "swiping") return err(409, s.phase === "result" ? "The result is in" : "The deck is not dealt yet");
  if (m.role !== "voter") return err(409, "This screen is not swiping");
  if (!s.deck.some((c) => c.key === key)) {
    // (a card taken out meanwhile, still in somebody's hand: answered, and on to the next)
    if (s.gone.has(key)) return { ok: true, answered: answeredBy(s, m.key), of: s.deck.length };
    return err(400, "That card is not in the deck");
  }
  if (verdict != null && !deck.VERDICTS.includes(verdict)) return err(400, "yes, maybe or no");
  const b = ballotOf(s, m.key);
  if (verdict == null) b.delete(key);
  else b.set(key, verdict);
  if (everyoneDone(s)) toResult(s, "done");
  else bump(s);
  return { ok: true, answered: answeredBy(s, m.key), of: s.deck.length };
};

// A title someone added (search inside the session). `card` is made by the
// route (routes/group.js titleCard) — never what the client sent as is.
const add = (code, actor, device, card) => {
  const r = memberAt(code, actor, device);
  if (r.e) return r.e;
  const { s, m } = r;
  if (s.phase !== "lobby" && s.phase !== "swiping") return err(409, "Adding is over for this round");
  if (!card || !card.key || !card.title) return err(400, "Which title?");
  const inDeck = s.deck.find((c) => c.key === card.key || (card.imdbId && c.imdbId === card.imdbId));
  const inAdds = s.adds.find((a) => a.card.key === card.key || (card.imdbId && a.card.imdbId === card.imdbId));
  if (inDeck || inAdds) {
    // already there: it is still this person's yes
    if (s.phase === "swiping" && m.role === "voter" && inDeck) {
      ballotOf(s, m.key).set(inDeck.key, "yes");
      bump(s);
    } else if (inAdds) inAdds.also.push(m.key);
    return { ok: true, already: true, key: (inDeck || inAdds.card).key };
  }
  const mine = s.adds.filter((a) => a.by.profileId === m.profileId).length +
    s.deck.filter((c) => c.addedBy && c.addedBy.profileId === m.profileId).length;
  if (mine >= opts.maxAddsEach) return err(409, `You can add ${opts.maxAddsEach} titles a round`);
  const by = { profileId: m.profileId, name: m.name, seat: m.key };
  if (s.phase === "lobby") {
    s.adds.push({ card: { ...card, seenBy: card.seenBy || [] }, by, also: [] });
  } else {
    if (s.deck.length >= opts.deckMax) return err(409, "The deck is full");
    s.deck.push({ ...card, seenBy: card.seenBy || [], addedBy: by });
    if (m.role === "voter") ballotOf(s, m.key).set(card.key, "yes");
  }
  bump(s);
  return { ok: true, key: card.key };
};

// The host: "Show the result now" — or "One more minute".
const finish = (code, actor, device) => {
  const r = hostAt(code, actor, device);
  if (r.e) return r.e;
  if (r.s.phase !== "swiping") return err(409, "Not now");
  toResult(r.s, "host");
  return { session: view(r.s, r.m.key) };
};
const extend = (code, actor, device) => {
  const r = hostAt(code, actor, device);
  if (r.e) return r.e;
  const { s } = r;
  if (s.phase !== "swiping") return err(409, "Not now");
  const cap = s.startedAt + opts.maxLimitSec * 1000; // (of this round)
  s.deadline = Math.min(Math.max(s.deadline, now()) + opts.extendSec * 1000, Math.max(cap, s.deadline));
  schedule(s);
  bump(s);
  return { session: view(s, r.m.key) };
};

// Anyone in the room: "Something else" (the next pick) / back to the first.
const pickAt = (code, actor, device, index) => {
  const r = memberAt(code, actor, device);
  if (r.e) return r.e;
  const { s } = r;
  if (s.phase !== "result" || !s.result) return err(409, "Not now");
  const n = s.result.picks.length;
  const i = Number(index);
  if (!Number.isInteger(i) || i < 0 || i >= n) return err(409, n ? "That was the last one that anybody said yes to" : "Nothing got a yes");
  s.result.index = i;
  bump(s);
  return { session: view(s, r.m.key) };
};

// Someone pressed Play: the evening is decided.
const choose = (code, actor, device, key) => {
  const r = memberAt(code, actor, device);
  if (r.e) return r.e;
  const { s, m } = r;
  if (s.phase === "chosen") return { session: view(s, m.key) };
  const fromAi = s.phase === "ai" && s.ai;
  if (!fromAi && (s.phase !== "result" || !s.result)) return err(409, "Not now");
  const pick = fromAi
    ? s.ai.picks.find((p) => p.key === key) || null
    : s.result.picks.find((p) => p.key === key) || (s.result.picks[s.result.index] && !key ? s.result.picks[s.result.index] : null);
  if (!pick) return err(400, "That is not one of the picks");
  s.chosen = { key: pick.key, card: pick.card, by: m.name };
  s.phase = "chosen";
  s.endedAt = now();
  clearTimeout(s.timer);
  bump(s);
  return { session: view(s, m.key) };
};

// ---------- "Let Aurora pick" ----------
// From the lobby the host starts it; from a result, a "no match" or the AI's own
// picks, anyone. Every voting seat then says its vibe; its last one is kept to start
// from.
const AI_FROM = ["lobby", "result", "ai"];
const aiStart = (code, actor, device) => {
  const r = memberAt(code, actor, device);
  if (r.e) return r.e;
  const { s, m } = r;
  if (s.phase === "vibe") return { session: view(s, m.key) }; // (a second press, another device: already there)
  if (!AI_FROM.includes(s.phase)) return err(409, "Not now");
  if (s.phase === "lobby" && m.key !== s.hostKey) return err(403, "Only the person who started it can do that");
  if (!voters(s).length) return err(409, "Nobody is in yet — join on a phone first");
  const had = s.ai;
  s.ai = {
    round: (had ? had.round : 0) + 1,
    vibes: had ? had.vibes : new Map(),
    picks: [],
    shown: had ? had.shown : new Set(),
    askId: had ? had.askId : 0,
    askedAt: 0,
    source: null,
    note: null,
  };
  s.result = null;
  s.phase = "vibe";
  s.deadline = now() + opts.vibeSec * 1000;
  schedule(s);
  bump(s);
  return { session: view(s, m.key) };
};

// A seat's vibe (already cleaned by the route: media/groupai.cleanVibe).
// Saying it again before the ask changes it.
const aiVibe = (code, actor, device, vibe) => {
  const r = memberAt(code, actor, device);
  if (r.e) return r.e;
  const { s, m } = r;
  if (s.phase !== "vibe" || !s.ai) return err(409, s.phase === "thinking" ? "Aurora is already picking" : "Not now");
  if (m.role !== "voter") return err(409, "This screen is not voting");
  const v = vibe && typeof vibe === "object" ? vibe : {};
  s.ai.vibes.set(m.key, { moods: Array.isArray(v.moods) ? v.moods.slice(0, 3) : [], text: typeof v.text === "string" ? v.text : "", round: s.ai.round, at: now() });
  settle(s);
  return { session: view(s, m.key) };
};

// "Ask Aurora now" (the host, before everyone has said it) — or, from the
// picks, "Something else" (anyone): the same vibes, new picks.
const aiAsk = (code, actor, device) => {
  const r = memberAt(code, actor, device);
  if (r.e) return r.e;
  const { s, m } = r;
  if (!s.ai || (s.phase !== "vibe" && s.phase !== "ai")) return err(409, s.phase === "thinking" ? "Aurora is already picking" : "Not now");
  if (s.phase === "vibe" && m.key !== s.hostKey) return err(403, "Only the person who started it can do that");
  const fromPicks = s.phase === "ai";
  if (fromPicks) {
    // the vibes said for these picks stand for the new ask
    s.ai.round++;
    for (const v of s.ai.vibes.values()) if (v.round === s.ai.round - 1) v.round = s.ai.round;
  }
  toThinking(s, fromPicks ? "else" : "host");
  return { session: view(s, m.key) };
};

// What the ask needs to know (routes/group.js): the seats in order, each
// with its person and the vibe it said; which ask this is.
const aiRoom = (code) => {
  const s = sessions.get(tidyCode(code));
  if (!s || !s.ai) return null;
  const labels = labelsOf(s);
  const seats = [];
  for (const m of s.members.values()) {
    if (m.role !== "voter") continue;
    const v = s.ai.vibes.get(m.key);
    seats.push({
      seat: m.key, profileId: m.profileId, name: labels.has(m.key) ? labels.get(m.key).label : m.name,
      vibe: v && v.round === s.ai.round ? { moods: [...v.moods], text: v.text } : { moods: [], text: "" },
    });
  }
  return { phase: s.phase, askId: s.ai.askId, round: s.ai.round, seats, settings: { ...s.settings }, shown: new Set([...s.shown, ...s.ai.shown]) };
};
// The model's answer for ask `askId`; dropped when the room has moved on from that ask.
// picks: [{ key, card, why, for: [name] }], already checked by the route.
const aiResult = (code, askId, { picks = [], source = "ai", note = null } = {}) => {
  const s = sessions.get(tidyCode(code));
  if (!s || !s.ai || s.phase !== "thinking" || s.ai.askId !== askId) return { stale: true };
  toAi(s, { picks, source, note });
  return { ok: true };
};

// The live socket of a member: watching (+1) or gone (-1). Presence only.
const watch = (code, profileId, device, delta) => {
  const s = sessions.get(tidyCode(code));
  if (!s) return false;
  const m = s.members.get(memberKey(profileId, device));
  if (!m) return false;
  const wasAway = isAway(m);
  m.live = Math.max(0, m.live + (delta > 0 ? 1 : -1));
  // someone dropping off can be the last thing "everyone is done" waited for —
  // but only once they count as away (a blip is not a goodbye): they were here until
  // now, whenever they last asked something; the sweep does the rest
  m.seenAt = now();
  if (delta > 0) hostBack(s, m);
  if (wasAway !== isAway(m)) bump(s);
  return true;
};
const isMember = (code, profileId, device) => {
  const s = sessions.get(tidyCode(code));
  return !!(s && s.members.has(memberKey(profileId, device)));
};

// A member nobody has heard from for awayMs becomes away without any event: a slow
// tick notices it (and the deadlines, should a timer have been lost) and tells the
// room.
let ticker = null;
const awayState = new Map(); // code -> signature of who is away
const tick = () => {
  sweep();
  for (const s of sessions.values()) {
    if (s.phase === "ended" || s.phase === "chosen") continue;
    const t = now();
    const moved = hostAway(s, t);
    const sig = [...s.members.values()].map((m) => (isAway(m, t) ? "1" : "0")).join("");
    const changed = awayState.has(s.code) && awayState.get(s.code) !== sig;
    awayState.set(s.code, sig);
    if (changed || moved) settle(s, t);
  }
  for (const code of awayState.keys()) if (!sessions.has(code)) awayState.delete(code);
};
const startTicker = (ms = 5000) => {
  if (ticker) return;
  ticker = setInterval(tick, ms);
  if (ticker.unref) ticker.unref();
};

const configure = (o = {}) => {
  for (const k of Object.keys(opts)) if (Number.isFinite(o[k])) opts[k] = o[k];
  if (typeof o.now === "function") clock = o.now;
  if (typeof o.notify === "function") notify = o.notify;
  if (typeof o.onAsk === "function") onAsk = o.onAsk;
};
const count = () => [...sessions.values()].filter((s) => s.phase !== "ended" && s.phase !== "chosen").length;
const reset = () => {
  for (const s of sessions.values()) clearTimeout(s.timer);
  sessions.clear();
  wrong.clear();
  awayState.clear();
};

module.exports = {
  create, join, get, leave, keepTo, end, setSettings, setRole, start, again, vote, add, finish, extend, pickAt, choose,
  aiStart, aiVibe, aiAsk, aiRoom, aiResult,
  watch, isMember, votersOf, peopleOf, agesOf, settingsOf, shownOf, sweep, tick, startTicker, configure, count,
  LIMITS,
  _internals: { sessions, opts, reset, memberKey, tidyCode, mergeAdds, everyoneDone, everyoneVibed, isAway, view },
};
