// Recommendations between the people of the household. The sender picks a title and
// one or more people, with an optional short note; the recipient finds it on Home in
// "From people you know", ranked by how many people recommended it, then the newest.
//   Who        any profile but yourself, not a locked one, nor one that turned
//              recommendations off (shown greyed, with why)
//   Kids       only what the kids profile may see (lib/kids.js): checked at the
//              send, and again on the way out, as the limit can be lowered later
//   Limits     PAIR_PER_HOUR to one person, SENDER_PER_HOUR in all; the same
//              title again changes the note and counts nothing
//   Mute       the sender is not told: the send "goes", nothing arrives
//   Not for me hides the title from that row for good; the sender sees "Seen" at
//              most
//   Gone       watched, rated or on My List: it leaves the row, and stays in the
//              sender's list: Sent → Seen → In their list → Watching → Watched
// Pure: the store, the clock and every fact come in through `deps` (realDeps() at
// the foot wires the server's own).
"use strict";

const PAIR_PER_HOUR = 4;
const SENDER_PER_HOUR = 12;
const HOUR_MS = 60 * 60 * 1000;
const KEEP_DAYS = 90;
const DAY_MS = 24 * HOUR_MS;
const NOTE_MAX = 140;
const LOVED_WAIT_MS = 20 * 1000;
const ROW_MAX = 15;
const PER_RECIPIENT_MAX = 300;
const TOTAL_MAX = 5000;
const NEW_MS = 7 * DAY_MS; // a recommendation not yet looked at counts as "new" this long

const IMDB_RE = /^tt\d{4,12}$/;
const LIB_RE = /^[\w.-]{1,80}$/;

const blank = () => ({ v: 1, recs: [], sends: {}, settings: {} });

// ---------- words (the TV says the same: tv-native/src/householdRecs.ts) ----------
const names = (list) => {
  const n = list.filter(Boolean);
  if (n.length === 0) return "";
  if (n.length === 1) return n[0];
  if (n.length === 2) return `${n[0]} and ${n[1]}`;
  return `${n[0]} and ${n.length - 1} others`;
};
const fromLine = (list) => (list.length ? `From ${names(list)}` : "");
const minutes = (ms) => Math.max(1, Math.ceil(ms / 60000));
const waitWords = (ms) => `${Math.min(60, minutes(ms))} min`;

// The text a person typed, made safe to keep and to show: one line, no
// control characters, at most NOTE_MAX characters (by code point).
const cleanNote = (v) => {
  if (typeof v !== "string") return "";
  const one = v.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
  return Array.from(one).slice(0, NOTE_MAX).join("");
};

// A title, as the store keeps it (only the shape is enforced here). The key is the
// IMDb id when there is one, so the same film from the library and from the
// catalogue is one title, else the library id.
const keyOf = (t) => (t && IMDB_RE.test(String(t.imdbId || "")) ? t.imdbId : t && t.id ? `lib:${t.id}` : null);
const cleanTitle = (t) => {
  if (!t || typeof t !== "object") return null;
  const imdbId = IMDB_RE.test(String(t.imdbId || "")) ? String(t.imdbId) : null;
  const id = typeof t.id === "string" && LIB_RE.test(t.id) && !t.id.startsWith("torrent|") ? t.id : null;
  if (!imdbId && !id) return null;
  const title = String(t.title || "").replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 200).trim();
  if (!title) return null;
  const year = Number.isInteger(Number(t.year)) && Number(t.year) > 1800 && Number(t.year) < 3000 ? Number(t.year) : null;
  const pic = (v) => (typeof v === "string" && v.length <= 500 && /^(\/|https:\/\/)/.test(v) ? v : null);
  const out = {
    ...(id ? { id } : {}),
    ...(imdbId ? { imdbId } : {}),
    type: t.type === "show" || t.type === "series" ? "show" : "movie",
    title,
    year,
    poster: pic(t.poster || t.cover),
    genres: Array.isArray(t.genres) ? t.genres.filter((g) => typeof g === "string" && g).slice(0, 8).map((g) => g.slice(0, 40)) : [],
    rating: Number.isFinite(Number(t.rating)) && Number(t.rating) > 0 && Number(t.rating) <= 10 ? Number(t.rating) : null,
  };
  out.key = keyOf(out);
  return out;
};

const make = (deps) => {
  const { store } = deps;
  const now = () => deps.now();
  // A library film recommended before its IMDb id was known goes by that id from the
  // moment the server learns it: its page, "Not for me" and the next send all ask by it.
  let keyed = null;
  const rekey = (recs) => {
    const at = deps.idsRev();
    if (at === keyed) return;
    keyed = at;
    for (const r of [...recs]) {
      const imdbId = r && String(r.key).startsWith("lib:") ? deps.imdbIdOf(r.title.id) : null;
      if (!imdbId) continue;
      const twin = recs.find((o) => o && o.key === imdbId && o.from === r.from && o.to === r.to);
      if (twin) { twin.dismissedAt = twin.dismissedAt || r.dismissedAt; recs.splice(recs.indexOf(r), 1); continue; }
      r.key = imdbId;
      r.title = { ...r.title, imdbId, key: imdbId };
    }
  };
  const data = () => {
    const d = store.data;
    if (!d || typeof d !== "object") store.data = blank();
    const s = store.data;
    if (!Array.isArray(s.recs)) s.recs = [];
    if (!s.sends || typeof s.sends !== "object") s.sends = {};
    if (!s.settings || typeof s.settings !== "object") s.settings = {};
    rekey(s.recs);
    return s;
  };
  // per recipient: moves on every change that can change what they see
  // (/api/home's memo reads it — routes/api.js homeStamp)
  const revs = new Map();
  let allRev = 0;
  const bump = (...ids) => {
    allRev++;
    for (const id of ids) revs.set(id, (revs.get(id) || 0) + 1);
  };
  const stamp = (profileId) => `${revs.get(profileId) || 0}.${Math.floor(now() / DAY_MS)}`;

  const people = () => deps.people().filter((p) => p && p.id);
  const personOf = (id) => people().find((p) => p.id === id) || null;
  const settingsOf = (id) => {
    const s = data().settings[id];
    return {
      off: !!(s && s.off),
      muted: s && Array.isArray(s.muted) ? s.muted.filter((m) => typeof m === "string") : [],
    };
  };

  // ---------- the rolling hour ----------
  const sendsOf = (from) => {
    const t = now();
    const list = (data().sends[from] || []).filter((s) => s && t - s.at < HOUR_MS);
    return list;
  };
  // How long until `from` may send one more to `to` (0 = now), and why not.
  const wait = (from, to) => {
    const list = sendsOf(from);
    const t = now();
    const pair = list.filter((s) => s.to === to);
    const waits = [];
    if (pair.length >= PAIR_PER_HOUR) {
      const oldest = pair.slice(-PAIR_PER_HOUR)[0];
      waits.push({ ms: oldest.at + HOUR_MS - t, why: "pair" });
    }
    if (list.length >= SENDER_PER_HOUR) {
      const oldest = list.slice(-SENDER_PER_HOUR)[0];
      waits.push({ ms: oldest.at + HOUR_MS - t, why: "all" });
    }
    if (!waits.length) return null;
    return waits.sort((a, b) => b.ms - a.ms)[0];
  };
  const limitLine = (w, name) =>
    w.why === "pair"
      ? `You can recommend more to ${name} in ${waitWords(w.ms)}`
      : `You've sent a lot this hour — you can recommend more in ${waitWords(w.ms)}`;

  // ---------- what a person has done with a title ----------
  // deps.titleState(profileId, title) -> { inList, watching, watched, gone }
  // gone: only the library had it, and it has left the library (there is nothing to open)
  const stateOf = (pid, title) => {
    try { return deps.titleState(pid, title) || {}; } catch { return {}; }
  };
  // deps.ageCheck(profileId, title) -> "ok" | "too-old" | "unrated"
  const ageOf = (pid, title) => {
    try { return deps.ageCheck(pid, title) || "ok"; } catch { return "unrated"; }
  };

  const existing = (from, to, key) => data().recs.find((r) => r.from === from && r.to === to && r.key === key) || null;

  // ---------- the person picker ----------
  // Everyone the sender could pick, each with whether they can get it now:
  //   ok        can get it (also when they muted the sender: never shown)
  //   sent      has it from you already (sending again updates the note)
  //   seen      has watched it already
  //   kids      a kids profile, and the title is above its age (or unrated)
  //   off       is not taking recommendations
  //   limit     you've sent them (or everyone) enough this hour: `waitMin`
  const peopleFor = (from, rawTitle) => {
    const title = cleanTitle(rawTitle);
    const out = [];
    for (const p of people()) {
      if (p.id === from || p.locked) continue;
      const base = { id: p.id, name: p.name, avatar: p.avatar || null, avatarImage: p.avatarImage || null, color: p.color || null, kids: !!p.kids };
      let st = "ok";
      let line = "";
      let waitMin = 0;
      const mine = title ? existing(from, p.id, title.key) : null;
      if (settingsOf(p.id).off) { st = "off"; line = "Not taking recommendations"; }
      else if (title && p.kids && ageOf(p.id, title) !== "ok") {
        st = "kids";
        line = ageOf(p.id, title) === "too-old" ? `Not for ${p.name}'s age` : "No age rating yet";
      } else if (mine) { st = "sent"; line = "Already has it from you"; }
      else if (title && stateOf(p.id, title).watched) { st = "seen"; line = "Has watched it"; }
      else {
        const w = wait(from, p.id);
        if (w) { st = "limit"; waitMin = minutes(w.ms); line = `More in ${waitWords(w.ms)}`; }
      }
      out.push({ ...base, state: st, line, waitMin, ...(mine && mine.note ? { note: mine.note } : {}) });
    }
    return out;
  };

  // ---------- asking somebody in to watch together ----------
  // The same two wishes hold: who takes nothing from the others is not asked, and
  // nobody is asked into a film above their age. "muted": they never hear of it, and
  // nobody says so.
  const askState = (from, to, rawTitle) => {
    const p = personOf(to);
    if (!p || p.locked || to === from) return "unknown";
    if (settingsOf(to).off) return "off";
    const title = cleanTitle(rawTitle);
    if (p.kids && (!title || ageOf(to, title) !== "ok")) return "kids";
    return settingsOf(to).muted.includes(from) ? "muted" : "ok";
  };
  const askable = (from, rawTitle) => people().map((p) => {
    const st = askState(from, p.id, rawTitle);
    if (st === "unknown") return null;
    return {
      id: p.id, name: p.name, avatar: p.avatar || null, avatarImage: p.avatarImage || null, color: p.color || null, kids: !!p.kids,
      state: st === "muted" ? "ok" : st, line: st === "off" ? "Not taking invitations" : st === "kids" ? `Not for ${p.name}'s age` : "",
    };
  }).filter(Boolean);

  // ---------- sending ----------
  // -> { sent: [{ to, name, updated }], refused: [{ to, name, reason, line, waitMin }], error? }
  const send = (from, toIds, rawTitle, rawNote) => {
    const sender = personOf(from);
    if (!sender) return { error: "not found", status: 404 };
    const title = cleanTitle(rawTitle);
    if (!title) return { error: "That title can't be recommended.", status: 400 };
    const note = cleanNote(rawNote);
    const ids = [...new Set((Array.isArray(toIds) ? toIds : [toIds]).filter((x) => typeof x === "string" && x))].slice(0, 30);
    if (!ids.length) return { error: "Pick who to recommend it to.", status: 400 };
    const sent = [];
    const refused = [];
    const t = now();
    const touched = new Set();
    const heard = new Set(); // who is told
    for (const to of ids) {
      const p = personOf(to);
      if (!p || to === from || p.locked) {
        refused.push({ to, name: p ? p.name : "", reason: "unknown", line: "Can't recommend to that profile" });
        continue;
      }
      if (settingsOf(to).off) {
        refused.push({ to, name: p.name, reason: "off", line: `${p.name} isn't taking recommendations` });
        continue;
      }
      if (p.kids) {
        const age = ageOf(to, title);
        if (age !== "ok") {
          refused.push({ to, name: p.name, reason: "kids", line: age === "too-old" ? `Not for ${p.name}'s age` : `${title.title} has no age rating yet, so ${p.name}'s kids profile can't get it` });
          continue;
        }
      }
      const muted = settingsOf(to).muted.includes(from);
      const mine = existing(from, to, title.key);
      if (mine && (muted || !mine.muted)) {
        // the same title again: the note is updated, nothing is counted. They hear of it
        // when there is something new to read, and they would find it
        const news = !!note && note !== mine.note;
        if (note) mine.note = note;
        mine.updatedAt = t;
        mine.title = { ...mine.title, ...title };
        sent.push({ to, name: p.name, updated: true });
        if (muted) continue;
        touched.add(to);
        if (news && visible(to).some((g) => g.key === title.key)) heard.add(to);
        continue;
      }
      if (stateOf(to, title).watched) {
        refused.push({ to, name: p.name, reason: "seen", line: `${p.name} has watched it already` });
        continue;
      }
      const w = wait(from, to);
      if (w) {
        refused.push({ to, name: p.name, reason: "limit", line: limitLine(w, p.name), waitMin: minutes(w.ms) });
        continue;
      }
      if (mine) data().recs.splice(data().recs.indexOf(mine), 1); // (sent while they had the sender muted: it arrives now)
      data().recs.push({
        id: `${t.toString(36)}${Math.random().toString(36).slice(2, 8)}`,
        from, to, key: title.key, title, note, at: t,
        ...(muted ? { muted: true } : {}),
      });
      const log = (data().sends[from] = sendsOf(from));
      log.push({ to, at: t });
      sent.push({ to, name: p.name, updated: false });
      if (muted) continue;
      touched.add(to);
      // (not of a title they said "Not for me" to: it is hidden, whoever sends it)
      if (!data().recs.some((r) => r.to === to && r.key === title.key && r.dismissedAt)) heard.add(to);
    }
    if (sent.length) {
      prune();
      store.save();
      bump(...touched);
      for (const to of heard) { try { deps.notify(to, { from: sender.name, title, note }); } catch {} }
    }
    return { sent, refused };
  };

  // ---------- receiving ----------
  // The recipient's recommendations, one entry per TITLE:
  //   { key, title, from: [{ id, name, note, at }], count, at, unseen }
  // ranked by how many people recommended it, then the newest. Hidden: what was
  // dismissed, muted senders, senders that are gone, what the person has watched / is
  // watching / has on their list, what a kids profile may not see.
  const visible = (to) => {
    const me = personOf(to);
    if (!me || settingsOf(to).off) return [];
    const muted = new Set(settingsOf(to).muted);
    const alive = new Map(people().map((p) => [p.id, p]));
    const groups = new Map();
    const dismissed = new Set(data().recs.filter((r) => r.to === to && r.dismissedAt).map((r) => r.key));
    for (const r of data().recs) {
      if (r.to !== to || r.muted || dismissed.has(r.key) || muted.has(r.from) || !alive.has(r.from)) continue;
      let g = groups.get(r.key);
      if (!g) groups.set(r.key, (g = { key: r.key, title: r.title, recs: [] }));
      g.recs.push(r);
    }
    const out = [];
    for (const g of groups.values()) {
      // the newest copy of the title's details (a later send may carry a better poster)
      const title = g.recs.reduce((a, r) => ((r.updatedAt || r.at) >= (a.updatedAt || a.at) ? r : a)).title;
      const st = stateOf(to, title);
      if (st.gone || st.inList || st.watched || st.watching) continue;
      if (me.kids && ageOf(to, title) !== "ok") continue;
      const recs = g.recs.sort((a, b) => b.at - a.at);
      out.push({
        key: g.key,
        title,
        from: recs.map((r) => ({ id: r.from, name: alive.get(r.from).name, note: r.note || "", at: r.at })),
        count: recs.length,
        at: recs[0].at,
        unseen: recs.some((r) => !r.seenAt && now() - r.at < NEW_MS),
      });
    }
    return out.sort((a, b) => b.count - a.count || b.at - a.at);
  };

  // Home's row: the first ROW_MAX, and how many there are in all.
  const forRecipient = (to, { from = null } = {}) => {
    const all = visible(to);
    const list = from ? all.filter((g) => g.from.some((f) => f.id === from)) : all;
    const senders = new Map();
    for (const g of all) for (const f of g.from) if (!senders.has(f.id)) senders.set(f.id, { id: f.id, name: f.name, n: 0 });
    for (const g of all) for (const f of g.from) senders.get(f.id).n++;
    return { items: list, total: all.length, people: [...senders.values()] };
  };

  // The recommendations of ONE title for its recipient (the title page and the
  // peek sheet say who and the notes). `seen`: the person has now looked at it.
  const forTitle = (to, key, { seen = false } = {}) => {
    const alive = new Map(people().map((p) => [p.id, p]));
    const muted = new Set(settingsOf(to).muted);
    const recs = data().recs.filter((r) => r.to === to && r.key === key && !r.muted && !muted.has(r.from) && alive.has(r.from));
    if (!recs.length || settingsOf(to).off) return { from: [], dismissed: false };
    const dismissed = recs.some((r) => r.dismissedAt);
    if (seen && recs.some((r) => !r.seenAt)) {
      const t = now();
      for (const r of recs) if (!r.seenAt) r.seenAt = t;
      store.save();
      bump(to);
    }
    return {
      from: recs.sort((a, b) => b.at - a.at).map((r) => ({ id: r.from, name: alive.get(r.from).name, note: r.note || "", at: r.at })),
      dismissed,
    };
  };

  // every title this person said "Not for me" to: IMDb ids and library ids
  const dismissedBy = (to) => data().recs.filter((r) => r.to === to && r.dismissedAt).map((r) => String(r.key).replace(/^lib:/, ""));

  const dismiss = (to, key, undo = false) => {
    const recs = data().recs.filter((r) => r.to === to && r.key === key);
    if (!recs.length) return { ok: false };
    const t = now();
    for (const r of recs) {
      if (undo) delete r.dismissedAt;
      else { r.dismissedAt = t; if (!r.seenAt) r.seenAt = t; }
    }
    store.save();
    bump(to);
    return { ok: true };
  };

  // Everything this person has been shown counts as looked at (the Show all page).
  const markSeen = (to) => {
    const t = now();
    const me = personOf(to);
    // (in Children mode what does not fit was not shown: it stays new)
    const shown = (r) => !(me && me.kids) || ageOf(to, r.title) === "ok";
    let n = 0;
    for (const r of data().recs) if (r.to === to && !r.seenAt && shown(r)) { r.seenAt = t; n++; }
    if (n) { store.save(); bump(to); }
    return { ok: true, n };
  };

  // ---------- the sender's side ----------
  // What you sent, newest first, and what became of it:
  //   sent · seen · added (on their list) · watching · watched
  // A dismissal reads as "seen"; a mute as "sent".
  const sentBy = (from) => {
    const alive = new Map(people().map((p) => [p.id, p]));
    const groups = new Map();
    for (const r of data().recs) {
      if (r.from !== from || !alive.has(r.to)) continue;
      const st = stateOf(r.to, r.title);
      if (st.gone) continue;
      let g = groups.get(r.key);
      if (!g) groups.set(r.key, (g = { key: r.key, title: r.title, to: [], at: 0 }));
      const status = r.muted ? "sent" : st.watched ? "watched" : st.watching ? "watching" : st.inList ? "added" : r.seenAt || r.dismissedAt ? "seen" : "sent";
      g.to.push({ id: r.to, name: alive.get(r.to).name, status, at: r.at, note: r.note || "", ...(r.lovedAt ? { loved: true } : {}) });
      g.at = Math.max(g.at, r.updatedAt || r.at);
      g.title = r.title;
    }
    return [...groups.values()].sort((a, b) => b.at - a.at);
  };

  // ---------- they loved it ----------
  // `keys`: every key the title goes by. Only a "loved it" is ever told, and only once
  // it has stood for LOVED_WAIT_MS (a slip of the finger is taken back by then).
  const loved = (to, keys, yes) => {
    const from = new Set();
    for (const r of data().recs) {
      if (r.to !== to || r.muted || !keys.includes(r.key) || !!r.lovedAt === !!yes) continue;
      if (yes) r.lovedAt = now();
      else delete r.lovedAt;
      from.add(r.from);
    }
    if (from.size) store.save();
    if (yes) for (const id of from) deps.later(() => { if (lovedNews(id).length) deps.tellLoved(id); }, LOVED_WAIT_MS + 500);
    return [...from];
  };
  const lovedNews = (from) => data().recs.filter((r) => r.from === from && r.lovedAt && !r.lovedTold && now() - r.lovedAt >= LOVED_WAIT_MS);
  // One line per title, each said once.
  const takeLoved = (from) => {
    const alive = new Map(people().map((p) => [p.id, p]));
    const groups = new Map();
    for (const r of lovedNews(from)) {
      r.lovedTold = true;
      if (!alive.has(r.to)) continue;
      const g = groups.get(r.key) || { key: r.key, title: r.title.title, who: [] };
      g.who.push(alive.get(r.to).name);
      groups.set(r.key, g);
    }
    if (groups.size) store.save();
    return [...groups.values()].map((g) => ({ ...g, line: `${names(g.who)} loved ${g.title}` }));
  };

  // ---------- settings ----------
  const setSettings = (pid, { off, muted } = {}) => {
    const cur = settingsOf(pid);
    const next = { ...cur };
    if (typeof off === "boolean") next.off = off;
    if (Array.isArray(muted)) {
      const ids = new Set(people().map((p) => p.id));
      next.muted = [...new Set(muted.filter((m) => typeof m === "string" && m !== pid && ids.has(m)))].slice(0, 50);
    }
    if (!next.off && !next.muted.length) delete data().settings[pid];
    else data().settings[pid] = { ...(next.off ? { off: true } : {}), ...(next.muted.length ? { muted: next.muted } : {}) };
    store.save();
    bump(pid);
    return settingsFor(pid);
  };
  // What the Settings screen draws: the switch, and the people one could mute
  // (everyone else in the household), each with whether they are muted.
  const settingsFor = (pid) => {
    const s = settingsOf(pid);
    return {
      on: !s.off,
      people: people()
        .filter((p) => p.id !== pid)
        .map((p) => ({ id: p.id, name: p.name, avatar: p.avatar || null, avatarImage: p.avatarImage || null, color: p.color || null, muted: s.muted.includes(p.id) })),
    };
  };

  // ---------- tidying ----------
  const prune = () => {
    const d = data();
    const t = now();
    const ids = new Set(people().map((p) => p.id));
    if (!deps.peopleKnown()) return { removed: 0 };
    const before = d.recs.length;
    let recs = d.recs.filter((r) => r && typeof r === "object" && ids.has(r.from) && ids.has(r.to) && t - (r.updatedAt || r.at || 0) < KEEP_DAYS * DAY_MS);
    // bounded: per recipient, then in all — the oldest go first
    const per = new Map();
    recs.sort((a, b) => b.at - a.at);
    recs = recs.filter((r) => {
      const n = (per.get(r.to) || 0) + 1;
      per.set(r.to, n);
      return n <= PER_RECIPIENT_MAX;
    }).slice(0, TOTAL_MAX);
    recs.sort((a, b) => a.at - b.at);
    const changed = recs.length !== before;
    d.recs = recs;
    for (const [from, list] of Object.entries(d.sends)) {
      const kept = Array.isArray(list) ? list.filter((s) => s && t - s.at < HOUR_MS) : [];
      if (!ids.has(from) || !kept.length) delete d.sends[from];
      else d.sends[from] = kept;
    }
    for (const [pid, s] of Object.entries(d.settings)) {
      if (!ids.has(pid)) { delete d.settings[pid]; continue; }
      if (s && Array.isArray(s.muted)) {
        s.muted = s.muted.filter((m) => ids.has(m));
        if (!s.muted.length) delete s.muted;
      }
      if (!s || (!s.off && !s.muted)) delete d.settings[pid];
    }
    if (changed) bump(...ids);
    return { removed: before - recs.length };
  };
  const daily = () => {
    const r = prune();
    store.save();
    return r;
  };

  return {
    peopleFor, askState, askable, send, forRecipient, forTitle, dismiss, dismissedBy, markSeen, sentBy,
    loved, takeLoved, hasLoved: (from) => lovedNews(from).length > 0,
    settingsFor, setSettings, prune, daily, stamp,
    _internals: { data, wait, visible, rev: () => allRev },
  };
};

// ---------- the server's own wiring ----------
const realDeps = () => {
  const path = require("path");
  const config = require("../config");
  const { JsonStore } = require("../lib/jsonstore");
  const profiles = require("../profiles");
  const scanner = require("./scanner");
  const identity = require("./identity");
  const kids = require("../lib/kids");
  const realtime = require("../realtime");
  const certOf = (item) => require("../routes/api")._internals.kidsCertOf(item);

  // What one person has done with one title, read from their history as it is kept (by
  // title: profiles.titlesOf) and asked for only when somebody looks at the answer. (The
  // apps' view of a history goes over the whole library, for every person asked about.)
  const begun = (row) => !!row && (row.position > 0 || !!row.finished);
  // imdbId -> every library item of it (one film in two folders is two of them)
  let owned = null;
  let ownedAt = null;
  const itemsOf = (imdbId) => {
    const at = identity.ensureStamped();
    if (at !== ownedAt) {
      ownedAt = at;
      owned = new Map();
      for (const i of scanner.allItems()) if (i.imdbId) owned.set(i.imdbId, [...(owned.get(i.imdbId) || []), i]);
    }
    return owned.get(imdbId) || [];
  };
  const stateFor = (pid, title) => {
    const titles = profiles.titlesOf(pid);
    const { progress, ratings } = profiles.stateOf(pid);
    const own = title.id ? scanner.findById(title.id) : null;
    const imdbId = title.imdbId || (own && own.imdbId) || null; // (the library may have learned it since)
    // every library id of this title: a film's files and a show's own, then its episodes'
    const libs = [...new Set([own, ...itemsOf(imdbId)])].filter(Boolean);
    const files = [title.id, ...libs.flatMap((l) => [l.copyOf || l.id, ...scanner.filmCopiesOf(l.copyOf || l.id).map((c) => c.id)])];
    const ids = [...files];
    for (const l of libs) for (const season of l.seasons || []) for (const e of season.episodes || []) ids.push(e.id);
    const row = titles[imdbId] || files.map((k) => progress[k]).filter(Boolean).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
    return {
      gone: !imdbId && !own,
      get inList() { return profiles.getWatchlist(pid).some((e) => (typeof e === "string" ? e === imdbId || ids.includes(e) : !!e && !!imdbId && e.imdbId === imdbId)); },
      get watching() {
        if (begun(row) || ids.some((k) => begun(progress[k]))) return true;
        if (title.type === "show" && imdbId) for (const k in titles) if (k.startsWith(`${imdbId}:`) && begun(titles[k])) return true;
        return false;
      },
      // (a rated title has been seen by definition: Home reads it the same way)
      get watched() { return !!(row && row.finished) || imdbId in ratings || ids.some((k) => k in ratings); },
    };
  };
  const ping = (id, type) => realtime.tellPerson(id, { type, profile: id });

  return {
    store: new JsonStore(path.join(config.DATA_DIR, "household-recs.json"), blank),
    now: () => Date.now(),
    people: () => profiles.list().map((p) => ({
      id: p.id, name: p.name, avatar: p.avatar, avatarImage: p.avatarImage || null, color: p.color,
      locked: !!p.locked, kids: profiles.kidsOf(p.id),
    })),
    // (profiles.json could not be read, lib/jsonstore.js safe mode: the server runs with one
    // made-up profile, and the people may come back)
    peopleKnown: () => !require("../lib/jsonstore").inSafeMode("profiles.json"),
    titleState: stateFor,
    idsRev: () => identity.ensureStamped(),
    imdbIdOf: (id) => (scanner.findById(id) || {}).imdbId || null,
    ageCheck: (pid, title) => {
      const k = profiles.kidsOf(pid);
      if (!k) return "ok";
      const item = { imdbId: title.imdbId || undefined, type: title.type, ...(title.id ? { id: title.id } : {}) };
      const age = kids.ageOf(certOf(item));
      if (age == null) { require("./discover").warmCertificate(title.type, title.imdbId); return "unrated"; } // (known at the next look)
      return age <= k.maxAge ? "ok" : "too-old";
    },
    // A ping to a person's open apps: "something new arrived", never what: the app asks
    // for that on its own (gated) route. Nobody there: the words on their phone, twice a
    // day at the most.
    notify: (to, { from, title, note }) => {
      ping(to, "household_recs");
      require("../lib/push").nudge(to, {
        title: `${from} recommended ${title.title}`, body: note || "",
        url: title.imdbId ? `/#/discover/${title.type === "show" ? "series" : "movie"}/${title.imdbId}` : `/#/${title.type}/${title.id}`,
        tag: `rec-${title.key}`,
      }, { kind: "rec", aDay: 2 });
    },
    tellLoved: (from) => ping(from, "household_loved"),
    later: (fn, ms) => setTimeout(fn, ms).unref(),
  };
};

let live = null;
const instance = () => live || (live = make(realDeps()));

module.exports = {
  make,
  cleanTitle,
  cleanNote,
  names,
  fromLine,
  PAIR_PER_HOUR,
  SENDER_PER_HOUR,
  NOTE_MAX,
  ROW_MAX,
  LOVED_WAIT_MS,
  instance,
};
