// Every control of the website, pressed with a finger, as an iPhone and an iPad press it
// (press.js, apple.js, pages.js). None may do nothing, fail, lie under something, be smaller
// than a fingertip, or lead to where Back does not come back from.
// The pages are dealt out over press-1.test.js … so that the runners share them.
//
//   PRESS="iPhone: My List" node test/ui/press-2.test.js   one page (part of its name; every file knows them all then)
//   PRESS_ALL=1       every card of every row, not one of each kind
//   PRESS_LOG=1       what each press did
//   PRESS_SHOTS=dir   a picture of every page and sheet
"use strict";
const assert = require("node:assert/strict");
const { suite, LEAVING } = require("../helpers");
const world = require("./made-up");
const kit = require("./apple");
const { press } = require("./press");

const { PRESS: only, PRESS_ALL: all, PRESS_LOG, PRESS_SHOTS } = process.env;
const LONG = /^(Home|a film|a show|Shows|Movies|The player|Choose together|Settings: (subtitles|account))/;
const DEVICES = { iPhone: kit.phone, "small iPhone": kit.small, "iPhone on its side": kit.phoneSide, iPad: kit.tablet, "iPad on its side": kit.tabletSide };
const like = (device) => (/iPad|side/.test(device) ? "iPad" : "iPhone"); // (a phone on its side has a tablet's pages)

// `eyes`: only looks at every page (words cut off or on each other, controls too small, fields an iPhone zooms in on)
const pressing = (pages, { part = 1, of = 1, devices = ["iPhone", "iPad"], allow = [], closed = false, eyes = false } = {}) => {
  const ui = suite({
    server: world.server(),
    setup: async (srv) => { await world.setup(srv); if (closed) await srv.api.adminPost("/api/admin/auth-mode", { mode: "closed" }); },
  });
  const wanted = devices.flatMap((device) => pages.map((p) => ({ ...p, ...p[like(device)], device })))
    .filter((p) => !p.only || p.only === like(p.device))
    .sort((a, b) => LONG.test(b.name) - LONG.test(a.name)); // (a file may take five minutes on GitHub: each gets its share of the long ones)
  const seen = Object.fromEntries(devices.map((d) => [d, new Set()]));
  wanted.forEach((page, i) => {
    const name = `${page.device}: ${page.name}`;
    if (only ? !name.includes(only) : i % of !== part - 1) return;
    const which = DEVICES[page.device];
    ui.test(name, { viewport: which.viewport, device: which.device, timeout: 280000, allow: [/./] }, async (h) => { // (the robot reads the console itself)
      await world.outside(h.page, { jobs: () => (page.jobs ? world.queue(h.srv.lib) : []) });
      const robot = await press(h, {
        which, person: world.personOf(h.srv, page), all: !!all, eyes, seen: seen[page.device], allow: [...world.allow, ...LEAVING, ...allow], passing: world.passing, shots: PRESS_SHOTS, log: PRESS_LOG ? (l) => console.log(l) : null,
      });
      try { await robot.walk(page); } finally { await robot.close(); }
      assert.deepEqual(robot.bad, []);
    });
  });
  ui.run({ concurrency: 3 });
};

module.exports = { pressing };
