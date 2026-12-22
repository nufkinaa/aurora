// A copy keeps EVERY subtitle track the title has, each selectable offline
// (a copy used to keep 6, then 8, and drop the rest — a film with Hebrew 9th
// lost it), and carries ONE sound: the language the person chose before, else the film's own;
// it asks only when the film also speaks the person's language and they never chose.
// (js/offline.js, offlinePicker.js, src/media/offline.js)
//
// The film is made here with ffmpeg: three sounds (English, Hebrew, French,
// AC-3) and eleven subtitle tracks (ten inside, one beside it), dropped into
// the private instance's library and rescanned (test/ui/live.test.js's way).
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const assert = require("node:assert/strict");
const { suite, PHONE } = require("./helpers");
const { open: openPage, until, press, saved: savedCopy } = require("./support/saving");

const LANGS = ["eng", "heb", "fre", "spa", "ger", "ita", "por", "ara", "rus", "jpn"];
const FOLDER = "Test Babel (2023)";
let filmId = null;

const ffmpeg = () => {
  const r = spawnSync(process.platform === "win32" ? "where" : "which", ["ffmpeg"], { encoding: "utf-8" });
  return r.status === 0 ? r.stdout.split(/\r?\n/)[0].trim() : null;
};
const srt = (tag) => [1, 2, 3, 4].map((n) => `${n}\n00:00:0${(n - 1) * 2},000 --> 00:00:0${(n - 1) * 2 + 1},500\n${tag} line ${n}\n`).join("\n");

const ui = suite({
  setup: async (srv) => {
    const dir = path.join(srv.library.movies, FOLDER);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = path.join(srv.root, "tmp", "babel");
    fs.mkdirSync(tmp, { recursive: true });
    const subs = LANGS.map((l) => { const f = path.join(tmp, `${l}.srt`); fs.writeFileSync(f, srt(l.toUpperCase())); return f; });
    const args = ["-hide_banner", "-loglevel", "error", "-y",
      "-f", "lavfi", "-i", "testsrc=size=640x360:rate=25:duration=12",
      "-f", "lavfi", "-i", "sine=frequency=330:duration=12", "-f", "lavfi", "-i", "sine=frequency=550:duration=12", "-f", "lavfi", "-i", "sine=frequency=770:duration=12",
      ...subs.flatMap((f) => ["-i", f]),
      "-map", "0:v", "-map", "1:a", "-map", "2:a", "-map", "3:a", ...subs.map((_, i) => ["-map", `${i + 4}:0`]).flat(),
      "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-g", "25", "-c:a", "ac3", "-b:a", "96k", "-c:s", "srt",
      "-metadata:s:a:0", "language=eng", "-metadata:s:a:1", "language=heb", "-metadata:s:a:2", "language=fre",
      ...LANGS.flatMap((l, i) => [`-metadata:s:s:${i}`, `language=${l}`]),
      "-shortest", path.join(dir, `${FOLDER}.mkv`)];
    const r = spawnSync(ffmpeg(), args, { encoding: "utf-8", windowsHide: true });
    if (r.status !== 0) throw new Error(`ffmpeg: ${r.stderr}`);
    fs.writeFileSync(path.join(dir, `${FOLDER}.Hebrew.srt`), srt("HE-SIDECAR"));
    await srv.api.adminPost("/api/admin/rescan");
    for (let i = 0; i < 200; i++) {
      const lib = await srv.api.get("/api/library");
      const m = lib.movies.find((x) => x.title === "Test Babel");
      if (m && m.duration > 0) {
        const it = await srv.api.get(`/api/item/${m.id}`);
        if ((it.subtitles || []).length >= 11) { filmId = m.id; break; }
      }
      await new Promise((res) => setTimeout(res, 250));
    }
    if (!filmId) throw new Error("the test film did not come into the library");
  },
});

const open = async (srv, profile, prefs) => {
  await srv.api.ok("PUT", `/api/profiles/${profile.id}`, { prefs }, await srv.api.as(profile));
  const h = await openPage(ui, srv, profile, PHONE);
  await press(h.page, filmId);
  return h;
};
const saved = (page) => savedCopy(page, filmId);
const probeCopy = (srv, audio) => {
  const dir = path.join(srv.dataDir, "cache", "offline");
  const f = fs.readdirSync(dir).find((n) => n.startsWith(filmId) && n.endsWith(audio ? `-original-a${audio}.mp4` : "-original.mp4"));
  assert.ok(f, `the server's copy (${fs.readdirSync(dir).join(", ")})`);
  const r = spawnSync(ffmpeg().replace(/ffmpeg(\.exe)?$/i, (m) => m.replace("ffmpeg", "ffprobe")), ["-v", "error", "-show_entries", "stream=codec_type,codec_name:stream_tags=language", "-of", "json", path.join(dir, f)], { encoding: "utf-8" });
  return JSON.parse(r.stdout).streams;
};

ui.test("a phone: Hebrew is what this person listens to, so the copy carries Hebrew only with nothing asked, and all eleven subtitle tracks play offline", { allow: [/Failed to load resource/, /ERR_INTERNET_DISCONNECTED/, /WebSocket/] }, async ({ srv, freshProfile }) => {
  const profile = await freshProfile();
  const { context, page, errors } = await open(srv, profile, { audioLang: "he" });
  try {
    await until(() => saved(page), "saved");
    assert.equal(await page.locator('[data-ui="download.sound"]').count(), 0, "nothing more is asked");
    const s = await saved(page);
    assert.equal(s.audio, 1);
    assert.equal(s.audioLang, "heb");
    assert.equal(s.audioLabel, "Hebrew");
    assert.equal(s.subtitles.length, 11, `every subtitle track kept (${s.subtitles.map((t) => t.label).join(", ")})`);
    // the server's copy: the picture and ONE sound — the Hebrew one
    const streams = probeCopy(srv, 1);
    assert.deepEqual(streams.filter((x) => x.codec_type === "audio").map((x) => x.tags && x.tags.language), ["heb"]);
    // offline: every track is there to pick
    await context.setOffline(true);
    await page.evaluate((id) => { location.hash = `#/play/${id}?offline=1`; }, filmId);
    await page.waitForFunction(() => { const v = document.querySelector(".player video"); return v && v.currentTime > 0.3; }, null, { timeout: 30000 });
    await page.waitForFunction(() => document.querySelector(".player video").textTracks.length >= 11, null, { timeout: 15000 });
    // and a track in the middle of the list really shows its cues
    const cue = await page.evaluate(async () => {
      const v = document.querySelector(".player video");
      const t = [...v.textTracks].find((x) => /jap|jpn|Japanese/i.test(x.label + x.language)) || v.textTracks[9];
      for (const x of v.textTracks) x.mode = x === t ? "showing" : "disabled";
      v.currentTime = 2.5;
      for (let i = 0; i < 40 && !(t.cues && t.cues.length); i++) await new Promise((r) => setTimeout(r, 100));
      return t.cues && t.cues.length ? t.cues[0].text : null;
    });
    assert.match(cue || "", /line 1/, "the 10th track's cues load from the device");
    await context.setOffline(false);
    assert.deepEqual(errors, []);
  } finally {
    await context.close().catch(() => {});
  }
});

ui.test("a phone: the film speaks English first and Hebrew too, and this person never chose: asked once, and the answer is what is saved", async ({ srv, freshProfile }) => {
  const profile = await freshProfile();
  const { context, page, errors } = await open(srv, profile, { subLang: "he" });
  try {
    const sounds = page.locator('[data-ui="download.sound"]');
    await sounds.first().waitFor();
    assert.deepEqual(await sounds.locator("b").allInnerTexts(), ["English", "Hebrew", "French"]);
    await sounds.filter({ hasText: "French" }).click();
    await until(() => saved(page), "saved");
    const s = await saved(page);
    assert.equal(s.audio, 2);
    assert.equal(s.audioLang, "fre");
    assert.deepEqual(probeCopy(srv, 2).filter((x) => x.codec_type === "audio").map((x) => x.tags && x.tags.language), ["fre"]);
    // the old clients' way (no sound asked): the first, as before
    const old = await srv.api.post(`/api/offline/prepare/${filmId}?q=original`);
    assert.ok(["queued", "working", "ready"].includes(old.state), JSON.stringify(old));
    assert.equal(old.audio, undefined);
    assert.deepEqual(errors, []);
  } finally {
    await context.close().catch(() => {});
  }
});

ui.run({ concurrency: 1 });
