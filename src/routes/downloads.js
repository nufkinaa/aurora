// Download-to-server routes. Viewers create a download request; admins approve
// (or decline/cancel) it. The heavy lifting lives in media/downloads.js.
const express = require("express");
const downloads = require("../media/downloads");
const realtime = require("../realtime");
const gate = require("../lib/torrentgate");

const router = express.Router();

const { adminOnly } = realtime;

// Who is asking (authz.askerId). The name comes along so that jobs stored without an id
// still match.
const viewerFor = (req, profileId) => {
  const authz = require("../lib/authz");
  const profiles = require("../profiles");
  const id = authz.askerId(req, profileId);
  const p = id ? profiles.list().find((x) => x.id === id) : null;
  return { id: p ? p.id : id, name: p ? p.name : null };
};

// Anyone on the LAN can see the queue (so the Discover page can show state);
// each job says whether it is the asker's own ("mine"), never who asked.
router.get("/api/downloads", (req, res) => {
  res.json(downloads.listFor(viewerFor(req, req.query.profile)));
});

// Create a download request (pending admin approval).
router.post("/api/downloads", gate.requireOn, (req, res) => {
  const viewer = viewerFor(req, (req.body || {}).profile);
  // (`replaces` names a file of the library to take the place of: only media/replace.js says that)
  const { replaces, ...asked } = req.body || {};
  const result = downloads.create({ ...asked, profile: viewer.id || asked.profile, profileName: viewer.name });
  if (result.error) return res.status(400).json(result);
  res.json(result);
});

// The requester opened a finished download (played it, or opened its page): clears
// the "ready to play" nudge for that job. The profile id in the body is anybody's to
// write: this and the two below take the person's own sign-in or unlock (authz.mayActAs).
router.post("/api/downloads/:id/seen", (req, res) => {
  const profile = String((req.body || {}).profile || "");
  if (!profile || !require("../lib/authz").mayActAs(req, profile)) {
    return res.status(403).json({ error: "not your download" });
  }
  const r = downloads.markSeen(req.params.id, viewerFor(req, profile));
  if (r.error) return res.status(r.error === "no such download" ? 404 : 403).json(r);
  res.json(r);
});

// A viewer cancels their own request (an admin cancels anyone's, above).
router.post("/api/downloads/:id/cancel", (req, res) => {
  const profile = String((req.body || {}).profile || "");
  if (!profile || !require("../lib/authz").mayActAs(req, profile)) {
    return res.status(403).json({ error: "not your download" });
  }
  const r = downloads.cancelOwn(req.params.id, viewerFor(req, profile));
  if (r.error) return res.status(r.error === "not found" ? 404 : 403).json(r);
  res.json(r);
});

// A viewer clears a dead request of their own (failed / declined / canceled)
// off their downloads page, or a finished one off "Ready to watch" on Home (for them alone;
// `undo` puts it back). Live ones go through cancel above.
router.post("/api/downloads/:id/dismiss", (req, res) => {
  const profile = String((req.body || {}).profile || "");
  if (!profile || !require("../lib/authz").mayActAs(req, profile)) {
    return res.status(403).json({ error: "not your download" });
  }
  const r = downloads.removeOwn(req.params.id, viewerFor(req, profile), { undo: req.body.undo === true });
  if (r.error) return res.status(r.error === "not found" ? 404 : r.error === "still in progress" ? 409 : 403).json(r);
  res.json(r);
});

// ---------- admin actions ----------
router.post("/api/admin/downloads/:id/approve", adminOnly, gate.requireOn, (req, res) => {
  const r = downloads.approve(req.params.id);
  if (r.error) return res.status(404).json(r);
  res.json(r);
});

router.post("/api/admin/downloads/:id/decline", adminOnly, (req, res) => {
  const r = downloads.decline(req.params.id);
  if (r.error) return res.status(404).json(r);
  res.json(r);
});

router.post("/api/admin/downloads/:id/cancel", adminOnly, (req, res) => {
  const r = downloads.cancel(req.params.id, "admin");
  if (r.error) return res.status(404).json(r);
  res.json(r);
});

router.delete("/api/admin/downloads/:id", adminOnly, (req, res) => {
  const r = downloads.remove(req.params.id, { by: "admin" });
  if (r.error) return res.status(404).json(r);
  res.json(r);
});

module.exports = router;
