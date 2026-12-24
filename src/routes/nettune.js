// Admin → Server → Network: the line itself (lib/linespeed.js), and on Linux how it is
// sent over (lib/nettune.js, docs/nufurora.md).
//   GET  /api/admin/net/now     this moment, the last measurement, room for how many
//   POST /api/admin/net/measure measures the line (answers at once; /now has the result)
//   GET  /api/admin/net         what is in force, data resent lately, the helper
//   POST /api/admin/net/apply   BBR + fq + no slow start after a pause
//   POST /api/admin/net/undo    what was there before
//   POST /api/admin/net/http2   Caddy: HTTP/1.1 + HTTP/2 only (BBR then steers all video)
//   POST /api/admin/net/http3   Caddy: back to its default (HTTP/3 too)
"use strict";
const express = require("express");
const realtime = require("../realtime");
const nettune = require("../lib/nettune");
const linespeed = require("../lib/linespeed");

const router = express.Router();
const { adminOnly } = realtime;

nettune.start();
linespeed.start();

router.get("/api/admin/net", adminOnly, async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(await nettune.status());
});
router.get("/api/admin/net/now", adminOnly, async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(await linespeed.view());
});
router.post("/api/admin/net/measure", adminOnly, (req, res) => {
  linespeed.measure().catch((e) => console.warn(`[line] ${e.message}`));
  res.json({ ok: true });
});
// (each path written out: the telemetry contract reads route words from the source)
const press = (verb) => async (req, res) => {
  const r = await nettune.run(verb);
  if (r.error) return res.status(r.setup ? 409 : 400).json(r);
  res.json(r);
};
router.post("/api/admin/net/apply", adminOnly, press("apply"));
router.post("/api/admin/net/undo", adminOnly, press("undo"));
router.post("/api/admin/net/http2", adminOnly, press("http2"));
router.post("/api/admin/net/http3", adminOnly, press("http3"));

module.exports = router;
