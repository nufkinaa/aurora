#!/usr/bin/env node
// A private Aurora for looking at Wrapped on a device (a QA build of the TV or
// phone app, `adb reverse tcp:4000 tcp:<this port>`): the same seeded year the
// rig uses, filed under a profile called "Claude QA" with no password (the
// test profile's name on every QA device), a household for the leaderboard,
// and a kids profile. Nothing of the owner's is read;
// it refuses every outbound connection (scripts/ui-test-server.js).
//
//   node tools/play-demo/wrapped-qa-server.js [port-file]
//       prints "ready <port>" (and writes the port to port-file); CTRL-C, or
//       the end of the parent, takes it down and removes its files
"use strict";

const fs = require("fs");
const { start } = require("../../scripts/ui-test-server");
const { launchBrowser, makeApi } = require("../../test/ui/helpers");
const ws = require("../../test/ui/support/wrapped-seed");

const FIELD = { Dana: 150, Noor: 130, Avi: 90, Tal: 61, Shir: 33, Ben: 12, Gil: 4, Yael: 0.5 };

const main = async () => {
  let pngs = {};
  try {
    const browser = await launchBrowser();
    const page = await browser.newPage();
    for (const [id, svg] of Object.entries(ws.posterSvgs())) {
      const b64 = await page.evaluate(async (text) => {
        const img = new Image();
        img.src = text.startsWith("data:") ? text : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
        await img.decode();
        const c = document.createElement("canvas");
        c.width = 400; c.height = 600;
        c.getContext("2d").drawImage(img, 0, 0, 400, 600);
        return c.toDataURL("image/png").split(",")[1];
      }, svg);
      pngs[id] = Buffer.from(b64, "base64");
    }
    await browser.close();
  } catch (e) { console.warn("no posters:", e.message); }
  const srv = await start({ seed: ws.seed({ rich: "Claude QA", kids: "Kiddo" }, { pngs, field: FIELD }) });
  const api = makeApi(srv);
  await api.createProfile("Claude QA", { open: true });
  await api.createProfile("Kiddo", { open: true, kids: { maxAge: 7 } });
  for (const n of Object.keys(FIELD)) await api.createProfile(n, { open: true });
  if (process.argv[2]) fs.writeFileSync(process.argv[2], String(srv.port));
  console.log(`ready ${srv.port} ${srv.url}`);
  const stop = async () => { try { await srv.stop(); } finally { process.exit(0); } };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  setInterval(() => {}, 1 << 30);
};

main().catch((e) => { console.error(e); process.exit(1); });
