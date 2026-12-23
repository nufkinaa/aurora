// Who is watching and which screens have Aurora open, this second, and today's
// numbers: the live part of the admin (routes/admin-overview.js). build() is pure;
// gather() reads the modules.
"use strict";

// "Only Murders in the Building S2E10" -> { title, episode: "S2 E10" }
const splitLabel = (content) => {
  const m = String(content || "").match(/^(.*?)\s*·?\s*S(\d+)\s*E(\d+)(.*)$/i);
  if (!m || !m[1]) return { title: String(content || ""), episode: null };
  return { title: m[1].trim(), episode: `S${+m[2]} E${+m[3]}${m[4] ? m[4] : ""}`.trim() };
};

const DAY_MS = 86400 * 1000; // (nobody sits longer than that)
const RANK = { watching: 6, paused: 5, browsing: 4, wall: 3, away: 2, quiet: 1 };
const rank = (g) => RANK[g.presence] || 0;

// clients: publicClient() plus { session }; sessions: every viewing kept;
// personOf(id, name) and titleOf(title, isEpisode) add a face and a poster.
const build = ({ now, clients, sessions, personOf = () => null, titleOf = () => null }) => {
  const rows = [];
  for (const c of clients) {
    if (c.activity !== "Watching" || c.presence === "quiet") continue; // (quiet: not answering — not watching)
    const s = c.session || null;
    const label = splitLabel(c.details);
    rows.push({
      key: c.id,
      profile: c.profile || null,
      person: personOf(c.profileId, c.profile),
      ...label,
      said: c.details || "", // (as the player says it: the page knows by it that the title is still the same)
      item: titleOf(label.title, !!label.episode),
      position: typeof c.position === "number" ? Math.round(c.position) : null,
      duration: typeof c.mediaDuration === "number" && c.mediaDuration > 0 ? Math.round(c.mediaDuration) : (s && s.duration) || null,
      // when the position was read, so the page can move it on while playing
      posAt: c.posAt || now,
      state: c.presence === "watching" ? "playing" : (s && s.state) || c.playState || "paused",
      rate: (s && s.rate) || 1,
      device: c.device || null,
      app: c.app || null,
      sittingSec: s ? Math.round(s.watchedSec || 0) : 0, // really played, this sitting
    });
  }
  rows.sort((a, b) => (a.state === "playing" ? 0 : 1) - (b.state === "playing" ? 0 : 1) || String(a.profile).localeCompare(String(b.profile)));

  // One row per screen: the same person at the same address on the same kind of
  // device. Several tabs of one browser are one screen.
  const groups = new Map();
  for (const c of clients) {
    const d = c.device || {};
    const key = [c.profile || "", c.ip, d.device, d.browser, d.os].join("|");
    let g = groups.get(key);
    if (!g) groups.set(key, g = { key: c.id, tabs: 0, profile: c.profile || null, person: personOf(c.profileId, c.profile), device: d, app: c.app || null, ip: c.ip, presence: c.presence, doing: null, since: c.connectedAt });
    if (g.tabs++) (g.more = g.more || [g.key]).push(c.id); // every tab's id, where there are several
    if (c.id < g.key) g.key = c.id;
    if (rank(c) > rank(g)) g.presence = c.presence;
    if (c.activity === "Watching" && c.details) g.doing = c.details;
    if (c.connectedAt < g.since) g.since = c.connectedAt;
    const row = rows.find((r) => r.key === c.id);
    if (row) row.screen = g; // (its key once every tab is counted)
  }
  for (const r of rows) if (r.screen) r.screen = r.screen.key;
  const screens = [...groups.values()].sort((a, b) => rank(b) - rank(a) || String(a.profile || "~").localeCompare(String(b.profile || "~")) || String(a.since).localeCompare(String(b.since)));
  const there = screens.filter((g) => g.presence !== "away" && g.presence !== "quiet").length;

  // real watch time since local midnight; of a sitting that began before it, the part after it
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const people = new Set();
  let watchSec = 0;
  let plays = 0;
  for (const s of sessions) {
    const from = Date.parse(s.startedAt);
    if (!(from >= midnight - DAY_MS)) continue;
    let sec = s.watchedSec || 0;
    if (from < midnight) {
      const till = Date.parse(s.lastPlayAt || s.endedAt || s.updatedAt);
      if (!(till > midnight)) continue;
      sec *= (till - midnight) / (till - from);
    }
    if (sec < 5 && !s.live) continue; // opened, never played
    watchSec += sec;
    plays++;
    people.add(s.profile || "No profile");
  }

  const watching = rows.filter((r) => r.state === "playing").length;
  return {
    at: now, now: rows, screens,
    counts: { watching, paused: rows.length - watching, screens: there, away: screens.length - there },
    today: { watchSec: Math.round(watchSec), plays, people: people.size },
  };
};

const gather = () => {
  const realtime = require("../realtime");
  const telemetry = require("../telemetry");
  const people = require("../profiles").list();
  const { movies, shows } = require("../media/scanner").index;
  const personOf = (id, name) => {
    const p = people.find((x) => (id ? x.id === id : x.name === name));
    return p ? { id: p.id, avatar: p.avatar || null, avatarImage: p.avatarImage || null, color: p.color || null } : null;
  };
  const titleOf = (title, isEpisode) => {
    const t = (isEpisode ? shows : movies).find((x) => x.title === title);
    return t ? { id: t.id, cover: t.cover || null } : null;
  };
  // (an admin page's own socket is not a screen anyone watches on)
  const clients = [...realtime.clients.values()].filter((c) => !(c.ws && c.ws.isAdmin))
    .map((c) => ({ ...realtime.publicClient(c), session: telemetry.liveSessionOf(c.id) }));
  return build({ now: Date.now(), clients, sessions: telemetry.sessions.data, personOf, titleOf });
};

module.exports = { build, gather, splitLabel };
