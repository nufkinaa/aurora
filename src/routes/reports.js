// "Report a problem": one form in the app, one list for the admin. A report is the
// viewer's words plus what the client knew at the time (the screen, the title, the
// browser, the last client-side errors, the app version). Stored in
// data/reports.json, pushed to the admin's phone (notify) and to the admin panel
// live.
//
// add(): `extra` is what a feature adds to a report (a "Get another version" request
// carries `replace`: media/replace.js); `quiet` skips the admin's phone (the feature
// has told them already).
const express = require("express");
const path = require("path");
const crypto = require("crypto");
const config = require("../config");
const { JsonStore } = require("../lib/jsonstore");
const realtime = require("../realtime");
const notify = require("../lib/notify");
const limit = require("../lib/authlimit");

const store = new JsonStore(path.join(config.DATA_DIR, "reports.json"), { reports: [] });
const MAX = 500;
// the heavy parts (the steps, the facts, the server's side: lib/reporttrail.js) are
// kept on the newest reports only; older ones keep their words and their context
const TRAIL_KEEP = 100;
const trailLib = require("../lib/reporttrail");
const router = express.Router();

const { adminOnly } = realtime;

const clean = (v, n) => String(v == null ? "" : v).trim().slice(0, n);
const STEP_RE = /^[a-z]{2,10}$/;
const startupOf = (s) => {
  if (!s || typeof s !== "object" || !Array.isArray(s.steps)) return null;
  const ms = (v) => Math.max(0, Math.min(3600000, parseInt(v, 10) || 0));
  const steps = s.steps.slice(0, 12).filter((x) => Array.isArray(x) && STEP_RE.test(String(x[0]))).map(([n, v]) => [String(n), ms(v)]);
  if (!steps.length) return null;
  const srv = s.srv && typeof s.srv === "object" ? Object.fromEntries(["playlist", "seg"].filter((k) => s.srv[k] != null).map((k) => [k, ms(s.srv[k])])) : null;
  return { total: ms(s.total), slow: STEP_RE.test(String(s.slow)) ? String(s.slow) : null, path: clean(s.path, 12) || null, steps, ...(srv && Object.keys(srv).length ? { srv } : {}) };
};

// What the server itself did for the title being played, from this address
// (lib/starttrace.js): when the first segment went out, how long it waited here, and
// its last few segments (a "loading too long" mid-play: slow to be made, or slow to
// arrive?).
const serverSideOf = (ip, itemId) => {
  if (!ip || !itemId) return null;
  try { return require("../lib/starttrace").of(ip, String(itemId), { maxAgeMs: 3 * 3600 * 1000 }); } catch { return null; }
};

// Whose report it is, as the server can tell (authz.askerId), else the
// profile the client names (by id, then by name). Only to read that profile's own
// recent plays and downloads for the admin.
const profileIdOf = (req, ctx, profile) => {
  try {
    const id = req ? require("../lib/authz").askerId(req, (req.headers && req.headers["x-profile"]) || (ctx && ctx.profileId)) : null;
    if (id && require("../profiles").exists(id)) return id;
  } catch {}
  try {
    const all = require("../profiles").list();
    const claimed = String((req && req.headers && req.headers["x-profile"]) || (ctx && ctx.profileId) || "");
    const p = (claimed && all.find((x) => x.id === claimed)) || (profile && all.find((x) => x.name === profile));
    return p ? p.id : null;
  } catch { return null; }
};
const otherNames = (profileId, profile) => {
  try { return require("../profiles").list().filter((p) => p.id !== profileId && p.name !== profile).map((p) => p.name); } catch { return []; }
};

const add = ({ text, profile = null, context = {}, ip = null, extra = null, quiet = false, profileId: pidIn, req = null }) => {
  const ctx = context && typeof context === "object" ? context : {};
  const who = clean(profile, 40) || null;
  const profileId = pidIn !== undefined ? pidIn : profileIdOf(req, ctx, who);
  const env = trailLib.cleanEnv(ctx.env);
  const report = {
    id: crypto.randomBytes(6).toString("hex"),
    at: Date.now(),
    status: "open",
    text: clean(text, 2000),
    profile: who,
    by: profileId, // (told when it is closed: tell)
    context: {
      route: clean(ctx.route, 200).replace(/^(#\/(?:party|group|pair|reset|claim|invite)\/)[^/?]+/, "$1…"),
      title: clean(ctx.title, 200) || null,
      itemId: clean(ctx.itemId, 80) || null,
      // the person's own words about a copy ("Problem with this copy? → Other"), kept
      // apart from the text
      note: clean(ctx.note, 300).replace(/\s+/g, " ") || null,
      look: clean(ctx.look, 20) || null,
      ua: clean(ctx.ua, 300),
      viewport: clean(ctx.viewport, 40),
      // the connection as the app saw it (js/net.js): "slow · measured · 800 kbit/s"
      net: clean(ctx.net, 60),
      online: ctx.online !== false,
      version: clean(ctx.version, 20),
      errors: Array.isArray(ctx.errors) ? ctx.errors.slice(-20).map((e) => clean(e, 400)) : [],
      playMarks: (Array.isArray(ctx.playMarks) ? ctx.playMarks.slice(-30) : [])
        .map((m) => {
          const out = { name: clean(m && m.name, 32), ms: Math.max(0, parseInt(m && m.ms, 10) || 0), path: clean(m && m.path, 24) || undefined };
          // what makes a mark mean something: why a path, which rendition, which stage of a stall,
          // where in the film a path began (a resume: "path:jit from 1240 s")
          for (const k of ["why", "v", "to", "stage", "code", "slow", "from"]) if (m && m[k] != null && m[k] !== "") out[k] = clean(m[k], 40);
          return out;
        })
        .filter((m) => m.name),
      // the start-up step by step from the press: { total, slow, path, steps: [[name, ms]…], srv }
      startup: startupOf(ctx.startup),
      server: serverSideOf(ip, clean(ctx.itemId, 80)),
      // the last steps, the device and app, the player, the last requests
      trail: trailLib.cleanTrail(ctx.trail, { names: otherNames(profileId, who) }),
      env,
      player: trailLib.cleanPlayer(ctx.player),
      reqs: trailLib.cleanReqs(ctx.reqs),
      // …and what only the server knows at this moment
      srv: (() => { try { return trailLib.serverFacts({ profileId, clientId: env && env.client, app: env && env.app }); } catch { return null; } })(),
    },
    ip, // (req.ip is the reverse proxy itself behind one)
    ...(extra && typeof extra === "object" ? extra : {}),
  };
  store.data.reports.unshift(report);
  if (store.data.reports.length > MAX) store.data.reports.length = MAX;
  for (let i = TRAIL_KEEP; i < store.data.reports.length; i++) {
    const c = store.data.reports[i].context;
    if (c && (c.trail || c.srv || c.reqs)) { delete c.trail; delete c.srv; delete c.reqs; }
  }
  store.save();
  console.log(`[report] ${report.profile || "someone"} on ${report.context.route}: ${report.text.slice(0, 120)}`);
  if (!quiet) notify.send("Aurora: problem reported", `${report.profile || "Someone"}: ${report.text.slice(0, 200)}${report.context.title ? ` (${report.context.title})` : ""}`);
  realtime.broadcastAdmins({ type: "report_new", report: { id: report.id, at: report.at, profile: report.profile, text: report.text.slice(0, 200), route: report.context.route } });
  return report;
};

// One address: this many in a quarter of an hour. Each rings the admin's phone and takes a place
// in the list.
const PER_ADDRESS = 20;
router.post("/api/reports", (req, res) => {
  const b = req.body || {};
  const text = clean(b.text, 2000);
  if (!text) return res.status(400).json({ error: "say what went wrong" });
  const key = [`report:${realtime.clientIp(req)}`, PER_ADDRESS];
  if (limit.tooMany(...key)) return limit.refuse(res, [key]);
  limit.recordFail(key[0]);
  // (where everybody signs in, the sign-in says whose it is; elsewhere the page does)
  const s = require("../lib/authmode").get() === "closed" ? require("../lib/authz").sessionFor(req) : null;
  const report = add({ text, profile: s ? s.profile.name : b.profile, context: b.context, ip: realtime.clientIp(req), req });
  res.json({ ok: true, id: report.id });
});

router.get("/api/admin/reports", adminOnly, (req, res) => {
  // a "Get another version" report says where its replacement stands now
  let replaced = null;
  try { replaced = require("../media/replace").statusById(); } catch {}
  res.json({ reports: replaced ? store.data.reports.map((r) => (r.replace && replaced.has(r.replace.id) ? { ...r, replace: { ...r.replace, ...replaced.get(r.replace.id) } } : r)) : store.data.reports });
});
router.post("/api/admin/reports/:id/status", adminOnly, (req, res) => {
  const r = store.data.reports.find((x) => x.id === req.params.id);
  if (!r) return res.status(404).json({ error: "not found" });
  const status = (req.body || {}).status === "closed" ? "closed" : "open";
  if (status !== r.status) { // (closed twice, from a list that was not fresh: the person has heard)
    r.status = status;
    r.told = status === "open" || !r.by; // (closed: the person has not heard yet)
    store.save();
  }
  res.json({ ok: true, report: r });
});
router.delete("/api/admin/reports/:id", adminOnly, (req, res) => {
  const i = store.data.reports.findIndex((x) => x.id === req.params.id);
  if (i < 0) return res.status(404).json({ error: "not found" });
  store.data.reports.splice(i, 1);
  store.save();
  res.json({ ok: true });
});

// What this person reported (from `since` on) and is closed since: each is told once (routes/profiles.js).
const tell = (profileId, since = 0) => {
  const news = store.data.reports.filter((r) => r.by === profileId && r.status === "closed" && r.told === false && r.at >= since);
  for (const r of news) r.told = true;
  if (news.length) store.save();
  return news.map((r) => ({ id: r.id, at: r.at, text: r.text.slice(0, 200) }));
};

const openCount = () => store.data.reports.filter((r) => r.status === "open").length;

module.exports = router;
module.exports.openCount = openCount;
module.exports.open = () => store.data.reports.filter((r) => r.status === "open");
module.exports.add = add;
module.exports.tell = tell;
