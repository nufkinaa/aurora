// Every control of the website, pressed with a finger, as an iPhone and an iPad press it
// (support/press.js, support/webkit.js). None may do nothing, fail, or lead to where Back does
// not come back from.
//
//   PRESS="My List" node --test test/ui/press.test.js     one page (part of its name)
//   PRESS_ALL=1     every card of every row, not one of each kind
//   PRESS_LOG=1     what each press did
"use strict";
const assert = require("node:assert/strict");
const { suite } = require("./helpers");
const world = require("./support/made-up");
const kit = require("./support/webkit");
const { press } = require("./support/press");

const ui = suite({ server: world.server(), setup: world.setup });

const PAGES = [
  { name: "Home", hash: "#/", ready: ".hero .btn" },
  { name: "Movies", hash: "#/movies", ready: ".grids .card" },
  { name: "Shows", hash: "#/shows", ready: ".grids .card" },
  { name: "Search", hash: "#/search", ready: ".screen.finding" },
  { name: "My List", hash: "#/list", ready: ".grids .card" },
  { name: "Calendar", hash: "#/calendar", ready: ".cal-day" },
  { name: "Downloads", hash: "#/downloads" },
  { name: "You", hash: "#/you", ready: ".you-lines .line" },
  { name: "Settings", hash: "#/preferences" },
];

const only = process.env.PRESS || "";
for (const [device, which] of [["iPhone", kit.phone], ["iPad", kit.tablet]]) for (const def of PAGES) {
  if (only && !`${device} ${def.name}`.includes(only)) continue;
  ui.test(`${device}: ${def.name}`, { viewport: which.viewport, device: which.device, timeout: 600000, allow: [/./] }, async (h) => {
    await world.outside(h.page);
    const robot = await press(h, { which, person: () => world.livedIn(h.srv, { tv: true }), all: !!process.env.PRESS_ALL, log: process.env.PRESS_LOG ? (l) => console.log(l) : null });
    try { await robot.walk(def); } finally { await robot.close(); }
    assert.deepEqual(robot.bad, []);
  });
}

ui.run({ concurrency: 3 });
