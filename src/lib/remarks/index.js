// Home's remark and Wrapped's roasts, one source for every app.
//
// Memory is per profile and in this process only. After a restart the apps keep the
// promise of "not the same thing again": they send back the ids they were shown
// lately (`seen`), the oldest part of the no-repeat window, and hold the current
// line for its ten minutes themselves.
"use strict";

const { pick, newMemory, absorbSeen, RECENT } = require("./picker");
const { clockOf, situationsFor } = require("./situations");
const { factsFor } = require("./facts");
const { roastsFrom } = require("./roasts");
const { ID_RE, BY_ID } = require("./bank");

const MAX_PROFILES = 500;
const memories = new Map(); // profileId (…|kids in Children mode) → picker memory (+ visits)
const roastMemories = new Map();

const memoryOf = (map, id) => {
  let m = map.get(id);
  if (!m) {
    m = newMemory();
    map.set(id, m);
    if (map.size > MAX_PROFILES) map.delete(map.keys().next().value);
  }
  return m;
};

// `seen` from the query: "em-3,aw-2,…" — known ids only, at most RECENT.
const parseSeen = (raw) => String(raw || "").split(",").map((s) => s.trim())
  .filter((id) => ID_RE.test(id) && BY_ID.has(id)).slice(-RECENT);

// profile: { id, name, kids }. opts: { now, tzo, tz, seen }.
const remarkFor = (profile, { now = Date.now(), tzo, tz, seen } = {}) => {
  const clock = clockOf(now, tzo, tz);
  const kids = !!profile.kids;
  // (a parent's account in Children mode: the line held for the parent is not said to the child)
  const memory = memoryOf(memories, kids ? `${profile.id}|kids` : profile.id);
  absorbSeen(memory, parseSeen(seen));
  const facts = kids ? {} : factsFor(profile, { now, tzo: clock.tzo, tz });
  // visits today that drew a fresh line, for "several visits, nothing played"
  const day = new Date(now - clock.tzo * 60000).toISOString().slice(0, 10);
  if (!memory.visits || memory.visits.day !== day) memory.visits = { day, n: 0 };
  const browsingToday = facts.playedToday ? 0 : memory.visits.n;
  const cands = situationsFor({ ...facts, browsingToday }, clock, { kids });
  const got = pick(cands, memory, { now });
  if (!got) return null;
  if (!got.held) memory.visits.n++;
  return { id: got.id, text: got.text, kind: got.kind };
};

// Wrapped: up to four roasts, different takes on each visit.
const roastsFor = (profile, w, opts = {}) =>
  roastsFrom(w, profile.name, memoryOf(roastMemories, profile.id), { kids: !!profile.kids, ...opts });


module.exports = { remarkFor, roastsFor };
