// What this browser can play, said to the server, and what it buys (TV round
// 2026-10-19, parity with the TV app): the page reports once per load
// (public/js/avcaps.js → POST /api/caps), the title reads after it carry the
// server's decision (`play`, src/media/playpath.js), the player starts the
// way it says, and Settings → More settings → "On the TV" holds the two
// picture-and-sound settings the TV app applies (stored on the profile).
const assert = require("node:assert/strict");
const { suite, player, warmJit } = require("./helpers");

const ui = suite({ setup: async (srv) => { await warmJit(srv, srv.lib.film2.id); } });

const capsIdOf = (page) => page.waitForFunction(() => localStorage.getItem("aurora-caps-id"), null, { timeout: 15000 }).then((h) => h.jsonValue());

ui.test("the page says what it plays; a title read after it carries how it plays here", async ({ page, srv, signIn, freshProfile, lib, goto }) => {
  await signIn(await freshProfile());
  const reported = page.waitForResponse((r) => r.url().endsWith("/api/caps") && r.request().method() === "POST", { timeout: 15000 });
  await goto("#/");
  const res = await reported;
  assert.equal(res.status(), 200);
  const { id } = await res.json();
  assert.match(id, /^[0-9a-f]{16}$/);
  assert.equal(await capsIdOf(page), id);
  // what was said: this browser's own answers, in the server's words
  const kept = await (await fetch(`${srv.url}/api/caps/${id}`)).json();
  assert.equal(kept.client, "web");
  assert.ok(kept.video.h264 && kept.video.h264.profiles.includes("high"), JSON.stringify(kept.video));
  assert.ok(kept.audio.decode.includes("aac"));
  assert.deepEqual(kept.audio.passthrough, [], "a browser passes nothing through");
  const ac3 = await page.evaluate(() => !!document.createElement("video").canPlayType('audio/mp4; codecs="ac-3"'));
  assert.equal(kept.audio.decode.includes("ac3"), ac3, "AC-3 as the browser itself answers it");

  // the title page's read carries ?caps= and the decision
  const itemRead = page.waitForResponse((r) => r.url().includes(`/api/item/${lib.film2.id}`) && r.url().includes(`caps=${id}`), { timeout: 15000 });
  await goto(`#/movie/${lib.film2.id}`);
  const item = await (await itemRead).json();
  assert.ok(item.play, "the item carries the server's decision");
  // Film Two: MKV, H.264, AC-3 — the copy where the browser cannot hear AC-3
  assert.equal(item.play.mode, ac3 ? "direct" : "remux", item.play.why.join(" | "));
  assert.equal(item.play.decodes, true);
  // Film One: MP4, H.264, AAC — as it is
  const one = await page.evaluate(async ({ fid, cid }) => (await (await fetch(`/api/item/${fid}?caps=${cid}`)).json()).play, { fid: lib.film1.id, cid: id });
  assert.equal(one.mode, "direct");
});

ui.test("the player starts the way the server decided", async ({ page, srv, signIn, freshProfile, lib, goto }) => {
  await signIn(await freshProfile());
  await goto("#/");
  await capsIdOf(page);
  // Film One: the file itself
  let marks = player.marks(page);
  await player.open(page, srv, lib.film1.id);
  assert.equal((await marks.wait((m) => m.name === "path", 8000, "the path mark")).path, "direct");
  assert.ok((await player.state(page)).src.endsWith(`/stream/video/${lib.film1.id}`));
  // Film Two (AC-3): the server's copy, the picture untouched — unless this browser hears AC-3
  const ac3 = await page.evaluate(() => !!document.createElement("video").canPlayType('audio/mp4; codecs="ac-3"'));
  await goto("#/movies");
  marks = player.marks(page);
  await player.open(page, srv, lib.film2.id);
  const p = await marks.wait((m) => m.name === "path", 8000, "the path mark");
  if (ac3) assert.equal(p.path, "direct");
  else {
    assert.notEqual(p.path, "direct");
    const first = await marks.wait((m) => m.name === "first-frame", 15000, "the first-frame mark");
    assert.equal(first.v, "copy", "the picture copied, not re-encoded");
  }
});

ui.run({ concurrency: 1 });
