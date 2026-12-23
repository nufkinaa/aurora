// A jump made before the first stream of a film has answered (public/js/player/stream.js): the
// server ends the stream that is not wanted any more, and its answer must not take the film back.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const node = () => new Proxy({ style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, canPlayType: () => "probably" }, {
  get: (t, k) => (k in t ? t[k] : () => {}),
  set: (t, k, v) => ((t[k] = v), true),
});

test("resume of a copied film, and a jump before its first list is out: the jump has the player", async () => {
  const real = {};
  for (const k of ["fetch", "window", "document", "location", "history", "addEventListener", "matchMedia"]) real[k] = global[k];
  global.document = { createElement: node, createTextNode: node, head: node(), body: node(), documentElement: node(), addEventListener() {} };
  global.window = { addEventListener() {}, dispatchEvent: () => true, matchMedia: () => ({ matches: false, addEventListener() {} }) };
  global.location = new URL("http://aurora.test/");
  global.history = { state: null, pushState() {}, replaceState() {} };
  global.addEventListener = () => {};
  global.matchMedia = window.matchMedia;
  const asked = [];
  global.fetch = (url) => new Promise((resolve) => /^\/stream\//.test(url) && asked.push({ url: String(url), say: async (ok) => { resolve(new Response("", { status: ok ? 200 : 500, headers: ok ? { "X-Aurora-Base": "596", "X-Aurora-Offset": "4" } : {} })); await wait(150); } }));
  try {
    const { addStream } = await import("../public/js/player/stream.js");
    const open = () => {
      const player = { item: { transcodeBase: "/stream/transcode/abc", video: { codec: "h264" }, audio: { codec: "ac3" } }, startSteps: {}, isTorrent: false, mark() {}, hlsGen: 0, audioIdx: 0, busy() {}, holdFrame() {}, waiting: () => false };
      addStream(player);
      asked.length = 0;
      player.startTranscode(600, "copy");
      return player;
    };
    // the jump lands
    let player = open();
    player.probing = true;
    await asked[0].say(false);
    assert.equal(asked.length, 1, "the place left is not asked for again, as an encode");
    player.startTranscode(1200, "copy", { claimed: true, clock: { base: 1198, offset: 2 } });
    player.probing = false;
    await wait(300);
    assert.deepEqual([player.streamOffset, player.currentV, asked.length], [1200, "copy", 1]);
    // the jump is refused: the first place it is, after all
    player = open();
    player.probing = true;
    await asked[0].say(false);
    player.probing = false;
    await wait(300);
    assert.equal(player.currentV, "h264");
    assert.match(asked[1].url, /\/600\/index\.m3u8\?v=h264.*&seek=1/);
    // closed meanwhile: nothing is made for nobody
    player = open();
    player.exited = true;
    await asked[0].say(false);
    assert.equal(asked.length, 1);
    // and no jump at all
    player = open();
    await asked[0].say(true);
    assert.deepEqual([player.clockBase, player.currentV, player.hlsGen], [596, "copy", 1]);
  } finally { Object.assign(global, real); }
});
