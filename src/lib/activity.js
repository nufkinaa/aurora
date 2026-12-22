// Who is watching right now, and today's numbers: the admin's Home
// (routes/admin-overview.js). build() is pure (test/activity.test.js);
// gather() reads the modules.
"use strict";

// "Only Murders in the Building S2E10" -> { title, episode: "S2 E10" }
const splitLabel = (content) => {
  const m = String(content || "").match(/^(.*?)\s*·?\s*S(\d+)\s*E(\d+)(.*)$/i);
  if (!m || !m[1]) return { title: String(content || ""), episode: null };
  return { title: m[1].trim(), episode: `S${+m[2]} E${+m[3]}${m[4] ? m[4] : ""}`.trim() };
};

// { now, clients: [publicClient + {session}], sessions: [...] }
const build = ({ now, clients, sessions }) => {
  const rows = [];
  for (const c of clients) {
    if (c.activity !== "Watching" || c.presence === "quiet") continue; // (quiet: not answering — not watching)
    const s = c.session || null;
    rows.push({
      key: c.id,
      profile: c.profile || null,
      ...splitLabel(c.details),
      position: typeof c.position === "number" ? Math.round(c.position) : null,
      duration: typeof c.mediaDuration === "number" && c.mediaDuration > 0 ? Math.round(c.mediaDuration) : (s && s.duration) || null,
      // when the position was read, so the page can move it on while playing
      posAt: c.lastSeen ? Date.parse(c.lastSeen) : now,
      state: c.presence === "watching" ? "playing" : (s && s.state) || c.playState || "paused",
      rate: (s && s.rate) || 1,
      device: c.device || null,
      app: c.app || null,
    });
  }
  rows.sort((a, b) => (a.state === "playing" ? 0 : 1) - (b.state === "playing" ? 0 : 1) || String(a.profile).localeCompare(String(b.profile)));

  // real watch time since local midnight
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const people = new Set();
  let watchSec = 0;
  let plays = 0;
  for (const s of sessions) {
    if (!(Date.parse(s.startedAt) >= midnight)) continue;
    const sec = s.watchedSec || 0;
    if (sec < 5 && !s.live) continue; // opened, never played
    watchSec += sec;
    plays++;
    people.add(s.profile || "No profile");
  }

  return {
    at: now, now: rows,
    counts: { watching: rows.filter((r) => r.state === "playing").length },
    today: { watchSec: Math.round(watchSec), plays, people: people.size },
  };
};

const gather = () => {
  const realtime = require("../realtime");
  const telemetry = require("../telemetry");
  // (an admin page's own socket is not a screen anyone watches on)
  const clients = [...realtime.clients.values()].filter((c) => !(c.ws && c.ws.isAdmin)).map((c) => ({ ...realtime.publicClient(c), session: telemetry.liveSessionOf(c.id) }));
  return build({ now: Date.now(), clients, sessions: telemetry.sessions.data });
};

module.exports = { build, gather, splitLabel };
