// Watch parties: a few devices playing the same title in step, joined by a
// four-letter code. The server holds the item being played, who is in, and the last
// transport state (playing?, position, `at` in SERVER time), so every member can
// work out where the film is right now. Any member's play / pause / seek goes to
// everyone else.
//
// A member is a person on a device (profile id + a device id), not a socket. A
// dropped socket leaves the member "away" for GRACE_MS, and the same person on the
// same device takes their place again. A host who does not come back hands the party
// on; party_leave is immediate, and the host's "End party" ends it for everyone.
//
// Everyone waits for whoever buffers (party_buffer): the party holds at that
// member's spot and starts again, once they have enough to play, at one server
// instant START_LEAD_MS ahead. A play or a jump is a start together too. Nobody is
// waited for longer than WAIT_GIVEUP_MS.
//
// A member whose film is out of sight (a phone put away, another page over the film)
// says so (party_aside) and lands on the others when it is back. The film of a party
// that nobody looks at stands: its place is where the last one stopped looking.
//
// On whose Home it shows: the people it was made for (`to`: profile ids, more with
// invite()) and its members; everybody else needs the link or the code. No `to` (an
// older app): everybody.
//
// In memory only. Pure over a send function and timers, so tests need no sockets.
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no I/O/0/1 look-alikes
const CODE_LEN = 4;
const MAX_MEMBERS = 12;
const MAX_ASKED = 30;
const ITEM_MAX_JSON = 24 * 1024; // a torrent play-item is a few KB; this is generous
const opts = { graceMs: 2 * 60 * 1000, startLeadMs: 400, waitGiveUpMs: 20 * 1000, stallBackS: 6 };
const REACTIONS = ["😂", "😮", "😍", "👏", "😱", "😢", "🔥", "👍"];
const REACT_EVERY_MS = 400;

const parties = new Map(); // code -> party
const byClient = new Map(); // clientId -> code
const keyOfClient = new Map(); // clientId -> member key

const newCode = () => {
  for (let tries = 0; tries < 50; tries++) {
    let code = "";
    for (let i = 0; i < CODE_LEN; i++) code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    if (!parties.has(code)) return code;
  }
  return null;
};

const tidyDevice = (d) => String(d || "").replace(/[^\w-]/g, "").slice(0, 40);
// Same person, same device: the same member. Without a device id (an older client)
// the socket is the member.
const memberKey = (client, device) => {
  const dev = tidyDevice(device);
  return client.profileId && dev ? `${client.profileId}|${dev}` : `c:${client.id}`;
};

const memberOf = (client, key) => ({
  key,
  clientId: client.id,
  name: client.profile || "Someone",
  avatar: client.avatar || null,
  avatarImage: client.avatarImage || null,
  color: client.color || null,
  profileId: client.profileId || null,
  away: null, // { since, timer } while the socket is gone
  aside: false, // connected, but their film is out of sight and stands
});
const isHere = (m) => !m.away && !m.aside;
const publicMember = (m) => ({
  id: m.key,
  name: m.name,
  avatar: m.avatar,
  avatarImage: m.avatarImage,
  color: m.color,
  profileId: m.profileId,
  away: !isHere(m),
});

// What clients see. `now` is the server's clock as the message left, so a
// member can turn (position, at) into "position as of this instant".
const publicParty = (p, you = null) => ({
  code: p.code,
  host: p.members.get(p.hostKey) ? publicMember(p.members.get(p.hostKey)) : null,
  item: p.item,
  members: [...p.members.values()].map(publicMember),
  state: { ...p.state },
  waiting: waitingNames(p),
  now: Date.now(),
  createdAt: p.createdAt,
  ...(you ? { you } : {}),
});
const waitingNames = (p) => (p.buffering ? [...p.buffering.keys()].map((k) => (p.members.get(k) || {}).name).filter(Boolean) : []);

// The lighter shape the Home strip shows to everyone on the server.
const publicSummary = (p) => ({
  code: p.code,
  host: p.members.get(p.hostKey) ? p.members.get(p.hostKey).name : "Someone",
  title: p.item && (p.item.showTitle ? `${p.item.showTitle} · ${p.item.title || ""}`.trim() : p.item.title) || "something",
  cover: (p.item && (p.item.cover || p.item.poster)) || null,
  members: p.members.size,
  createdAt: p.createdAt,
});

const sanitizeItem = (item) => {
  if (!item || typeof item !== "object" || typeof item.id !== "string") return null;
  const copy = {};
  for (const [k, v] of Object.entries(item)) {
    if (k.startsWith("_") && k !== "_isTorrent") continue; // client-only handles
    if (typeof v === "function") continue;
    copy[k] = v;
  }
  try {
    if (JSON.stringify(copy).length > ITEM_MAX_JSON) return null;
  } catch {
    return null;
  }
  return copy;
};

// To every member whose socket is here (an away member gets the whole party again
// when it comes back). `data` may be a function of the member, for messages that say
// "you".
const sendMembers = (p, data, send, exceptKey = null) => {
  for (const m of p.members.values()) {
    if (m.key === exceptKey || !m.clientId) continue;
    send(m.clientId, typeof data === "function" ? data(m) : data);
  }
};

const unbindClient = (clientId) => {
  byClient.delete(clientId);
  keyOfClient.delete(clientId);
};
const clearAway = (m) => {
  if (m && m.away) {
    clearTimeout(m.away.timer);
    m.away = null;
  }
};

const end = (p, send, reason) => {
  parties.delete(p.code);
  clearTimeout(p.giveUp);
  for (const m of p.members.values()) {
    clearAway(m);
    if (m.clientId) unbindClient(m.clientId);
  }
  sendMembers(p, { type: "party_ended", code: p.code, reason }, send);
};

// The host is gone for good: the next member who is here takes over; with
// nobody here, the party ends.
const handOver = (p, send) => {
  const next = [...p.members.values()].find((m) => m.key !== p.hostKey && isHere(m)) ||
    [...p.members.values()].find((m) => m.key !== p.hostKey);
  if (!next) return false;
  p.hostKey = next.key;
  sendMembers(p, (m) => ({ type: "party_update", party: publicParty(p, m.key), host: next.name }), send);
  return true;
};

// Nobody looks at the film any more: it stands, where the last one stopped looking.
const standStill = (p, send, { position, at = Date.now() } = {}) => {
  if ([...p.members.values()].some(isHere) || !(p.state.playing || p.hold)) return;
  const there = p.hold ? p.hold.position : p.state.position + Math.max(0, at - p.state.at) / 1000;
  clearWait(p);
  p.fresh = false;
  const now = Date.now();
  p.state = { playing: false, position: Number.isFinite(position) ? Math.max(0, position) : there, at: now };
  sendMembers(p, { type: "party_state", code: p.code, playing: false, position: p.state.position, at: now, now, kind: "pause", by: null }, send);
};

// A member's film went out of sight: the others go on without it.
const setAside = (client, data, send) => {
  const at = partyOf(client);
  if (!at) return { error: "not in a party" };
  const { p, key } = at;
  const m = p.members.get(key);
  if (m.aside) return { ok: true };
  m.aside = true;
  stopWaitingFor(p, key, send);
  standStill(p, send, { position: Number(data.position) });
  sendMembers(p, (o) => ({ type: "party_update", party: publicParty(p, o.key), away: m.name }), send, key);
  return { ok: true };
};

// Remove one member (left on purpose, or away past the grace).
const removeMember = (p, key, send, { ending = false } = {}) => {
  const who = p.members.get(key);
  if (!who) return;
  if (who.away) clearTimeout(who.away.timer);
  if (who.clientId) unbindClient(who.clientId);
  p.members.delete(key);
  // (whoever leads says every few seconds where the film is: silent for longer, it had ended or stood)
  const last = who.away ? who.away.since : key === p.hostKey && isHere(who) ? Math.min(Date.now(), p.state.at + 5000) : Date.now();
  const name = who.name || "Someone";
  if (p.members.size) stopWaitingFor(p, key, send);
  if (p.members.size === 0) return end(p, send, `${name} ended the party`);
  if (key === p.hostKey) {
    if (ending) {
      // the members still in the map hear it, then the party is gone
      return end(p, send, `${name} ended the party`);
    }
    handOver(p, send);
  }
  sendMembers(p, (m) => ({ type: "party_update", party: publicParty(p, m.key), left: name }), send);
  standStill(p, send, { at: last });
};

const idList = (to) => [...new Set((Array.isArray(to) ? to : []).filter((x) => typeof x === "string" && x && x.length < 80))];
// Ask more people in: any member may. -> { fresh: [the ones not asked before] }
const invite = (client, to) => {
  const at = partyOf(client);
  if (!at) return { error: "not in a party" };
  const { p } = at;
  if (!p.asked) return { fresh: [] }; // (everybody sees it already)
  const here = new Set([...p.members.values()].map((m) => m.profileId));
  const fresh = idList(to).filter((id) => !p.asked.has(id) && !here.has(id)).slice(0, Math.max(0, MAX_ASKED - p.asked.size));
  for (const id of fresh) p.asked.add(id);
  return { fresh, party: publicSummary(p) };
};

const create = (client, item, send, { device, to } = {}) => {
  leave(client, send); // one party per socket
  const clean = sanitizeItem(item);
  if (!clean) return { error: "nothing to watch together" };
  const code = newCode();
  if (!code) return { error: "no free party codes right now" };
  const key = memberKey(client, device);
  const p = {
    code,
    hostKey: key,
    item: clean,
    members: new Map([[key, memberOf(client, key)]]),
    state: { playing: false, position: 0, at: Date.now() },
    fresh: true, // nobody has pressed anything yet: it begins when the host's film does
    buffering: new Map(), // key -> since: the members the party is waiting for
    hold: null, // { position, wasPlaying } while it waits
    giveUp: null,
    createdAt: Date.now(),
    asked: to === undefined ? null : new Set(), // who was asked in (null: everybody)
  };
  parties.set(code, p);
  byClient.set(client.id, code);
  keyOfClient.set(client.id, key);
  return { party: publicParty(p, key) };
};

const join = (client, code, send, { device, aside = false } = {}) => {
  const p = parties.get(String(code || "").toUpperCase().trim());
  if (!p) return { error: "no party with that code" };
  const key = memberKey(client, device);
  const known = p.members.get(key);
  if (known) {
    // the same person on the same device: back from a reload or a dropped
    // socket — they take their place again (host included)
    if (known.clientId && known.clientId !== client.id) unbindClient(known.clientId);
    if (byClient.get(client.id) && byClient.get(client.id) !== p.code) leave(client, send);
    const wasAway = !isHere(known);
    const since = known.away ? known.away.since : Date.now();
    clearAway(known);
    known.aside = !!aside;
    known.clientId = client.id;
    if (client.profile) known.name = client.profile;
    if (client.avatar) known.avatar = client.avatar;
    if (client.avatarImage) known.avatarImage = client.avatarImage;
    if (client.color) known.color = client.color;
    byClient.set(client.id, p.code);
    keyOfClient.set(client.id, key);
    if (wasAway && isHere(known)) sendMembers(p, (m) => ({ type: "party_update", party: publicParty(p, m.key), back: known.name }), send, key);
    if (aside) (stopWaitingFor(p, key, send), standStill(p, send, { at: since }));
    return { party: publicParty(p, key), rejoined: true };
  }
  if (p.members.size >= MAX_MEMBERS) return { error: "that party is full" };
  leave(client, send);
  const m = memberOf(client, key);
  m.aside = !!aside;
  p.members.set(key, m);
  byClient.set(client.id, p.code);
  keyOfClient.set(client.id, key);
  sendMembers(p, (o) => ({ type: "party_update", party: publicParty(p, o.key), joined: m.name }), send, key);
  if (aside) standStill(p, send);
  return { party: publicParty(p, key) };
};

// The party this socket is in, as it is kept (its `item`).
const of = (client) => (partyOf(client) || {}).p || null;

const partyOf = (client) => {
  const code = byClient.get(client.id);
  const p = code && parties.get(code);
  const key = keyOfClient.get(client.id);
  return p && key && p.members.has(key) ? { p, key } : null;
};

// Leaving on purpose: a guest just goes; the host ends the party — or,
// with `handover`, leaves it running with the next member as the host.
const leave = (client, send, { handover = false } = {}) => {
  const at = partyOf(client);
  if (!at) {
    unbindClient(client.id);
    return false;
  }
  removeMember(at.p, at.key, send, { ending: at.key === at.p.hostKey && !handover });
  return true;
};

// The socket went away without saying goodbye: the member is away, not gone.
// `ended`: told when nobody came back in time and it is over for them.
const drop = (client, send, ended = null) => {
  const at = partyOf(client);
  unbindClient(client.id);
  if (!at) return false;
  const { p, key } = at;
  const m = p.members.get(key);
  if (m.clientId !== client.id) return false; // already back on a newer socket
  m.clientId = null;
  clearAway(m);
  const timer = setTimeout(() => {
    if (!parties.has(p.code) || p.members.get(key) !== m || !m.away) return;
    removeMember(p, key, send);
    if (ended) ended();
  }, opts.graceMs);
  if (timer.unref) timer.unref();
  m.away = { since: Date.now(), timer };
  stopWaitingFor(p, key, send);
  sendMembers(p, (o) => ({ type: "party_update", party: publicParty(p, o.key), away: m.name }), send);
  return true;
};

// The host moved the party to another title (Up next): keep it, reset the
// transport, tell the guests — they navigate and re-join the same code.
// `mayOf(profileId)`: what a person in Children mode may see (null: everything). For one who
// may not see where the others go, the party is over, and the title is not said.
const setItem = (client, item, send, mayOf = null) => {
  const at = partyOf(client);
  if (!at) return { error: "not in a party" };
  const { p, key } = at;
  if (key !== p.hostKey) return { error: "only the host can change what's playing" };
  const clean = sanitizeItem(item);
  if (!clean) return { error: "nothing to watch together" };
  p.item = clean;
  p.state = { playing: false, position: 0, at: Date.now() };
  p.fresh = true;
  clearWait(p);
  for (const m of [...p.members.values()]) {
    const may = m.key !== key && mayOf ? mayOf(m.profileId) : null;
    if (!may || may(clean)) continue;
    p.members.delete(m.key);
    clearAway(m);
    if (!m.clientId) continue;
    unbindClient(m.clientId);
    send(m.clientId, { type: "party_ended", code: p.code, reason: null });
  }
  sendMembers(p, (m) => ({ type: "party_item", code: p.code, item: clean, party: publicParty(p, m.key) }), send, key);
  return { party: publicParty(p, key) };
};

// Transport state from any member: keep it, tell the others. `kind` is what happened
// (play / pause / seek / sync), so members can say who did it, and stay quiet for
// the periodic sync ticks. `at` may come from the sender, already in server time,
// which takes the trip to the server out of the position; anything far from now is
// not believed.
//
// A play goes to the others at once. A JUMP while playing is a START TOGETHER: `at`
// is START_LEAD_MS ahead and it goes to everyone, the jumper too (one still loading
// by then holds the party, below).
const setState = (client, data, send) => {
  const at = partyOf(client);
  if (!at) return { error: "not in a party" };
  const { p, key } = at;
  const now = Date.now();
  const playing = !!data.playing;
  const position = Math.max(0, Number(data.position) || 0);
  const kind = ["play", "pause", "seek", "sync"].includes(data.kind) ? data.kind : "sync";
  const who = p.members.get(key);
  const by = who ? who.name : "Someone";
  if (kind === "sync") {
    // a tick from the host: not while the party holds for someone, nor
    // before a start together has started
    if (p.hold || (p.state.playing && p.state.at > now)) return { ok: true };
    // Its film plays: the party begins (made from the title's page, or on to the next
    // episode). Later such a tick has only crossed somebody's pause on the way.
    const begins = playing && !p.state.playing;
    if (begins && !p.fresh) return { ok: true };
    if (playing) p.fresh = false;
    const sentAt = Number(data.at);
    const stamp = Number.isFinite(sentAt) && Math.abs(sentAt - now) < 3000 ? Math.min(sentAt, now) : now;
    p.state = { playing, position, at: stamp };
    sendMembers(p, { type: "party_state", code: p.code, playing, position, at: stamp, now, ...(begins ? { kind: "play", by: null } : { kind, by }) }, send, key);
    return { ok: true };
  }
  if (who) who.aside = false; // (whoever presses is there)
  // A jump while everyone waits for somebody: they wait there, and go on from there together.
  // (Every film stands meanwhile, the jumper's too, so its "not playing" is nobody's pause.)
  if (kind === "seek" && p.hold) {
    p.hold.position = position;
    p.state = { playing: false, position, at: now };
    sendWait(p, send);
    return { ok: true };
  }
  // a person's own press: whatever the party was waiting for is over
  clearWait(p);
  p.fresh = false;
  if (playing && kind === "play") {
    const sentAt = Number(data.at);
    const stamp = Number.isFinite(sentAt) && Math.abs(sentAt - now) < 3000 ? Math.min(sentAt, now) : now;
    p.state = { playing: true, position, at: stamp };
    sendMembers(p, { type: "party_state", code: p.code, playing: true, position, at: stamp, now, kind, by }, send, key);
  } else if (playing) {
    const start = now + opts.startLeadMs;
    p.state = { playing: true, position, at: start };
    sendMembers(p, (m) => ({ type: "party_state", code: p.code, playing: true, position, at: start, now, kind, by, ...(m.key === key ? { self: true } : {}) }), send);
  } else {
    p.state = { playing: false, position, at: now };
    sendMembers(p, { type: "party_state", code: p.code, playing: false, position, at: now, now, kind, by }, send, key);
  }
  return { ok: true };
};

// ---------- everyone waits for whoever buffers ----------
const clearWait = (p) => {
  clearTimeout(p.giveUp);
  p.giveUp = null;
  p.hold = null;
  if (p.buffering) p.buffering.clear();
};
const resumeTogether = (p, send, extra = {}) => {
  const hold = p.hold;
  clearWait(p);
  if (!hold || !hold.wasPlaying) return;
  const now = Date.now();
  const start = now + opts.startLeadMs;
  p.state = { playing: true, position: hold.position, at: start };
  sendMembers(p, { type: "party_state", code: p.code, playing: true, position: hold.position, at: start, now, kind: "resume", by: null, ...extra }, send);
};
const stopWaitingFor = (p, key, send) => {
  if (!p.buffering || !p.buffering.delete(key)) return;
  if (!p.buffering.size) resumeTogether(p, send);
  else sendWait(p, send);
};
const sendWait = (p, send) => {
  const now = Date.now();
  sendMembers(p, { type: "party_state", code: p.code, playing: false, position: p.hold.position, at: now, now, kind: "wait", waiting: waitingNames(p), by: null }, send);
};
// A member's film stalled (buffering: true) or has enough to play again.
const setBuffering = (client, data, send) => {
  const at = partyOf(client);
  if (!at) return { error: "not in a party" };
  const { p, key } = at;
  const now = Date.now();
  if (data.buffering) {
    if (p.buffering.has(key)) return { ok: true };
    if (!p.hold) {
      // only a party that is playing waits (a paused one has nothing to wait for)
      if (!p.state.playing) return { ok: true };
      const there = p.state.position + Math.max(0, now - p.state.at) / 1000;
      const mine = Number(data.position);
      // Hold where the slow member is, a little behind the others: it misses nothing. One further back
      // than a stall explains (it has just joined) comes to them instead; they do not see it all again.
      const position = Number.isFinite(mine) && mine >= there - opts.stallBackS ? Math.min(there, Math.max(0, mine)) : there;
      // The one who leads, and nobody else is there: nobody waits. It stands here until their film goes on.
      if (key === p.hostKey && ![...p.members.values()].some((m) => m.key !== key && isHere(m))) {
        p.state = { playing: false, position, at: now };
        p.fresh = true;
        return { ok: true };
      }
      p.hold = { position, wasPlaying: true };
      p.state = { playing: false, position, at: now };
      clearTimeout(p.giveUp);
      p.giveUp = setTimeout(() => {
        if (!parties.has(p.code) || !p.hold) return;
        resumeTogether(p, send, { gaveUp: waitingNames(p) });
      }, opts.waitGiveUpMs);
      if (p.giveUp.unref) p.giveUp.unref();
    }
    p.buffering.set(key, now);
    sendWait(p, send);
    return { ok: true };
  }
  stopWaitingFor(p, key, send);
  return { ok: true };
};

// A reaction: a face over everyone's picture, from one of a few.
const react = (client, data, send) => {
  const at = partyOf(client);
  if (!at) return { error: "not in a party" };
  const { p, key } = at;
  const emoji = String(data.emoji || "");
  if (!REACTIONS.includes(emoji)) return { error: "not a reaction" };
  const m = p.members.get(key);
  const now = Date.now();
  if (m.reactedAt && now - m.reactedAt < REACT_EVERY_MS) return { ok: true }; // a held key is one face
  m.reactedAt = now;
  sendMembers(p, { type: "party_react", code: p.code, emoji, by: m.name, byId: key }, send);
  return { ok: true };
};

const get = (code, may = null) => {
  const p = parties.get(String(code || "").toUpperCase().trim());
  return p && (!may || may(p.item)) ? publicParty(p) : null;
};
// The parties this person is offered (no `profileId`: a stranger, who sees the open ones).
// `mine`: they are in it already, on some device of theirs. `may(item)`: what a person
// in Children mode may see (nothing is offered to them, or named, above their age).
const list = (profileId = null, may = null) => [...parties.values()].flatMap((p) => {
  if (may && !may(p.item)) return [];
  const mine = !!profileId && [...p.members.values()].some((m) => m.profileId === profileId);
  return !p.asked || mine || (profileId && p.asked.has(profileId)) ? [{ ...publicSummary(p), ...(mine ? { mine } : {}) }] : [];
});
const configure = (o = {}) => {
  for (const k of ["graceMs", "startLeadMs", "waitGiveUpMs"]) if (Number.isFinite(o[k])) opts[k] = o[k];
};

module.exports = {
  create, of, invite, join, leave, drop, setItem, setState, setBuffering, setAside, react, get, list, configure,
  _internals: { parties, byClient, keyOfClient, sanitizeItem, publicParty, memberKey, opts },
};
