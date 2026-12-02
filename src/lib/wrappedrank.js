// Aurora Wrapped's leaderboard: where one person stands among the people on
// this server by time watched (2026-12-02). PURE — the route hands it the
// field; telemetry.hoursBoard() holds the seconds (cached).
//
// What leaves here is one person's OWN place and nothing about anyone else
// but distances: { rank, of, behindSec, aheadSec }. No name, no other
// person's hours. (A distance does give away one number about an unnamed
// neighbour; with only two people in the field that neighbour is not
// unnamed any more, so then there are no distances at all.)
//
//   rankOf(meId, rows)   rows: [{ id, sec }] — the people who may be in the
//       field (the route leaves out children-mode accounts). Under MIN_SEC
//       (one hour) a person is not in the field.
//       -> null when this person is not in the field, or is alone in it
//       -> { rank, of, behindSec, aheadSec }
//          rank       1 = most watched; equal seconds share a place
//          of         how many are in the field
//          behindSec  seconds behind the nearest person above (null for #1,
//                     and always null in a field of two)
//          aheadSec   seconds ahead of the nearest person below (null for the
//                     last, and in a field of two)
"use strict";

const MIN_SEC = 3600;
const GAPS_FROM = 3; // the smallest field that says distances

const rankOf = (meId, rows) => {
  const field = (rows || []).filter((r) => r && r.sec >= MIN_SEC);
  const me = field.find((r) => r.id === meId);
  if (!me || field.length < 2) return null;
  let above = null; // the nearest above
  let below = null; // the nearest below
  let more = 0;
  for (const r of field) {
    if (r.sec > me.sec) { more++; if (above == null || r.sec < above) above = r.sec; }
    else if (r.sec < me.sec && (below == null || r.sec > below)) below = r.sec;
  }
  const gaps = field.length >= GAPS_FROM;
  return {
    rank: more + 1,
    of: field.length,
    behindSec: gaps && above != null ? Math.round(above - me.sec) : null,
    aheadSec: gaps && below != null ? Math.round(me.sec - below) : null,
  };
};

module.exports = { rankOf, MIN_SEC, GAPS_FROM };
