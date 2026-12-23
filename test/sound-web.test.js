// The website's side of the sound (public/js/sound.js): when a stream URL asks
// for the film's own channels (&snd=mc) — the track has more than two, the
// browser plays them, and the line has room (streaming round 3, 2026-11-29).
const test = require("node:test");
const assert = require("node:assert");

const load = () => import("../public/js/sound.js");

test("lineRoom: the film and the extra 288k of 5.1 carried 2.5 times over, or a line not measured yet", async () => {
  const { lineRoom, SURROUND_LINE_RATIO, SURROUND_EXTRA_KBPS } = await load();
  assert.equal(SURROUND_LINE_RATIO, 2.5);
  assert.equal(SURROUND_EXTRA_KBPS, 288);
  // a 3 Mbit/s film: 8.2 Mbit/s needed
  assert.equal(lineRoom({ lineKbps: 14000, fileKbps: 3000 }), true, "the household's median line");
  assert.equal(lineRoom({ lineKbps: 8220, fileKbps: 3000 }), true);
  assert.equal(lineRoom({ lineKbps: 8219, fileKbps: 3000 }), false);
  assert.equal(lineRoom({ lineKbps: 7200, fileKbps: 3200 }), false, "8 Mbit/s known as 7.2 and a 3.2 Mbit/s film: stereo");
  assert.equal(lineRoom({ lineKbps: 4500, fileKbps: 3000 }), false, "5 Mbit/s: stereo, as today");
  assert.equal(lineRoom({ lineKbps: 0, fileKbps: 3000 }), true, "no line measured yet");
  assert.equal(lineRoom({ lineKbps: 4500, fileKbps: 0 }), true, "the film's rate not known");
  assert.equal(lineRoom({ lineKbps: 12000, fileKbps: 25000 }), true, "next to a 4K film the extra is nothing");
});

test("trackChannels and appleWebKit", async () => {
  const { trackChannels, appleWebKit } = await load();
  assert.equal(trackChannels({ audio: { channels: 6 } }), 6);
  assert.equal(trackChannels({ audio: { channels: 6 }, audioTracks: [{ index: 0, channels: 6 }, { index: 1, channels: 2 }] }, 1), 2);
  assert.equal(trackChannels({ audio: { channels: 6 } }, 1), 2, "another track with nothing known: stereo");
  assert.equal(trackChannels(null), 2);
  assert.equal(appleWebKit("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"), true);
  assert.equal(appleWebKit("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"), true);
  assert.equal(appleWebKit("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)"), true, "an iPad's Home Screen app: neither iPad nor Safari in its name");
  assert.equal(appleWebKit("Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0"), false);
  assert.equal(appleWebKit("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36"), false);
  assert.equal(appleWebKit("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36"), false);
});
