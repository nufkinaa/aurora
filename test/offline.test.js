// Offline copies: which qualities are offered, and that "original" is a
// repackage (video copied) rather than an encode when the device can play it.
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const metadata = require("../src/media/metadata");
const offline = require("../src/media/offline");
const { originalMode, argsFor, normQuality, outFileFor } = offline._internals;

const withMeta = (file, meta, fn) => {
  const orig = metadata.getCached;
  metadata.getCached = (p) => (p === file ? meta : orig(p));
  try { return fn(); } finally { metadata.getCached = orig; }
};

test("an H.264 MKV is offered as original via a remux — video copied, audio to AAC", () => {
  const f = "/lib/Film (2020)/Film.mkv";
  withMeta(f, { duration: 6000, height: 1080, width: 1920, video: { codec: "h264", bitDepth: 8 }, audioStreams: [{ codec: "ac3" }] }, () => {
    assert.equal(originalMode(f, {}), "remux");
    const args = argsFor(f, "/tmp/out.part", "original");
    assert.ok(args.join(" ").includes("-c:v copy"), "the picture is not re-encoded");
    assert.ok(args.join(" ").includes("-c:a aac"), "AC-3 becomes AAC");
    assert.ok(!args.includes("libx264"));
  });
});

test("HEVC is original only where the device says it plays HEVC, and gets the hvc1 tag", () => {
  const f = "/lib/Film (2021)/Film.mkv";
  withMeta(f, { duration: 6000, height: 2160, video: { codec: "hevc", bitDepth: 10 }, audioStreams: [{ codec: "eac3" }] }, () => {
    assert.equal(originalMode(f, {}), null, "no HEVC support → no original");
    assert.equal(originalMode(f, { hevc: true }), "remux");
    assert.ok(argsFor(f, "/tmp/o.part", "original").join(" ").includes("-tag:v hvc1"));
  });
});

test("a sized copy is a real encode at that height, never upscaled", () => {
  const f = "/lib/Film (2022)/Film.mkv";
  withMeta(f, { duration: 6000, height: 1080, video: { codec: "hevc", bitDepth: 10 }, audioStreams: [{ codec: "dts" }] }, () => {
    const a = argsFor(f, "/tmp/o.part", "480").join(" ");
    assert.ok(a.includes("libx264") && a.includes("min(480,ih)"));
    assert.ok(argsFor(f, "/tmp/o.part", "480", { vf: "zscale=1" }).includes("zscale=1"), "an HDR film's colours are mapped");
  });
});

test("a big film that is copied keeps room for its index in front; a small one, an encode, and one of unknown length are written twice as before", () => {
  const { indexRoom } = require("../src/media/prepared");
  const two = { duration: 7200, video: { fps: 23.976 } };
  const room = indexRoom(two, 8e9);
  assert.ok(room > 1.9 * 7e6 && room < 20e6, `twice what a real one took (7 MB), nothing beside the film: ${room}`);
  assert.equal(indexRoom(two, 1e9), 0);
  assert.equal(indexRoom({ duration: 7200, video: {} }, 8e9), 0);
  assert.equal(indexRoom({ duration: 0, video: { fps: 24 } }, 8e9), 0);
  assert.equal(indexRoom(null, 8e9), 0);
  assert.match(argsFor("/m/a.mkv", "/tmp/o.part", "original", { room }).join(" "), new RegExp(`-moov_size ${room} `));
  assert.match(argsFor("/m/a.mkv", "/tmp/o.part", "original").join(" "), /-movflags \+faststart/);
});

test("quality names: unknown falls back to 720, and 720 keeps the old file name", () => {
  assert.equal(normQuality("banana"), "720");
  assert.equal(normQuality("original"), "original");
  const f = "/nowhere/x.mkv";
  assert.ok(path.basename(outFileFor("abc", f, "720")).match(/^abc-\d+\.mp4$/));
  assert.ok(path.basename(outFileFor("abc", f, "1080")).match(/^abc-\d+-1080\.mp4$/));
});

test("copies on the server are temporary: old ones go, the folder has a cap, a copy being written stays", () => {
  const { toRemove } = offline._internals;
  const now = 1_000_000_000;
  const h = 3600 * 1000;
  const c = (name, size, hoursAgo) => ({ file: "/c/" + name, name, size, usedAt: now - hoursAgo * h });
  // unused for over half a day → gone; a crashed .part → gone
  let gone = toRemove([c("old.mp4", 10, 20), c("crash.mp4.part", 5, 1), c("fresh.mp4", 10, 1)], { now, maxBytes: 1000 });
  assert.deepEqual(gone.map((g) => g.name).sort(), ["crash.mp4.part", "old.mp4"]);
  // over the cap → the least recently used go first, only as many as needed
  gone = toRemove([c("a.mp4", 60, 5), c("b.mp4", 60, 3), c("c.mp4", 60, 1)], { now, maxBytes: 130 });
  assert.deepEqual(gone.map((g) => g.name), ["a.mp4"]);
  // a copy bigger than the cap that a device is fetching right now is left alone
  gone = toRemove([c("huge.mp4", 500, 0.1)], { now, maxBytes: 130 });
  assert.equal(gone.length, 0);
  // the conversion in progress is never removed, whatever its age
  gone = toRemove([c("w.mp4.part", 500, 30)], { now, maxBytes: 10, busy: (f) => f === "/c/w.mp4.part" });
  assert.equal(gone.length, 0);
});

test("Original's note is honest about the time (audit 2026-11-10): seconds only when the sound needs no conversion", () => {
  const { repackNote } = offline._internals;
  const f = "/lib/Film (2023)/Film.mkv";
  withMeta(f, { duration: 7200, video: { codec: "h264" }, audioStreams: [{ codec: "ac3" }] }, () => {
    assert.match(repackNote(f, 7200), /the sound is converted on the server first — about 6 min for this one/);
  });
  withMeta(f, { duration: 600, video: { codec: "h264" }, audioStreams: [{ codec: "dts" }] }, () => {
    assert.match(repackNote(f, 600), /under a minute/);
  });
  withMeta(f, { duration: 7200, video: { codec: "h264" }, audioStreams: [{ codec: "aac" }] }, () => {
    assert.match(repackNote(f, 7200), /repackaged in seconds/);
  });
});

// ---- "Best", for a device that has said what it plays (media/avcaps.js) ----
const avcaps = require("../src/media/avcaps");
const { originalOf } = offline._internals;
const PHONE = {
  client: "phone", video: { h264: { profiles: ["high"], maxW: 3840, maxH: 2160 }, hevc: { profiles: ["main", "main10"], maxW: 3840, maxH: 2160 } },
  audio: { decode: ["aac", "eac3"], passthrough: [], maxChannels: 2 }, hdr: ["hdr10", "hlg"], dv: [], containers: { mp4: ["h264", "hevc"], mkv: ["h264", "hevc"] },
};
const on = (device, fn) => {
  const orig = avcaps.lookup;
  avcaps.lookup = () => avcaps.normalize(device);
  try { return fn(); } finally { avcaps.lookup = orig; }
};
const uhd = (audioStreams, video = { codec: "hevc", bitDepth: 10, hdr: "dolby-vision", dvProfile: 8, dvCompat: 1, profile: "Main 10" }) =>
  ({ duration: 6000, width: 3840, height: 2160, video, audioStreams });

test("Best on a phone that plays the film is the film's own file, MKV and all", () => {
  const f = "/lib/Uhd (2024)/Uhd.mkv";
  on(PHONE, () => withMeta(f, uhd([{ codec: "eac3", channels: 6, atmos: true }]), () => {
    const way = originalOf(f, { id: "x" });
    assert.equal(way.mode, "direct");
    assert.equal(way.play.mode, "direct");
  }));
});

test("...with the sound this phone plays, when the first of the language is not one", () => {
  const f = "/lib/Uhd (2024)/Uhd.mkv";
  on(PHONE, () => withMeta(f, uhd([{ codec: "truehd", channels: 8, language: "eng" }, { codec: "eac3", channels: 6, language: "eng" }]), () => {
    assert.deepEqual((({ mode, track }) => ({ mode, track }))(originalOf(f, { id: "x" })), { mode: "direct", track: 1 });
  }));
});

test("a sound the phone does not play: the picture is copied, Dolby Vision and all, and the channels stay", () => {
  const f = "/lib/Uhd (2024)/Uhd.mkv";
  on(PHONE, () => withMeta(f, uhd([{ codec: "dts", channels: 6, layout: "5.1(side)" }]), () => {
    assert.deepEqual(originalOf(f, { id: "x" }), { mode: "remux", track: 0, sound: "full" });
    const a = argsFor(f, "/tmp/o.part", "original~full").join(" ");
    assert.match(a, /-c:v copy -tag:v hvc1 -c:a aac .*-ac 6 .*-b:a 480k -strict -2/);
  }));
});

test("a container the phone does not open: nothing is made anew, only the box", () => {
  const f = "/lib/Old (1999)/Old.avi";
  on(PHONE, () => withMeta(f, { duration: 6000, width: 640, height: 480, video: { codec: "h264", bitDepth: 8, profile: "High" }, audioStreams: [{ codec: "aac", channels: 2 }] }, () => {
    assert.deepEqual(originalOf(f, { id: "x" }), { mode: "remux", track: 0, sound: "own" });
    assert.match(argsFor(f, "/tmp/o.part", "original~own").join(" "), /-c:v copy -c:a copy/);
  }));
});

test("a picture the device cannot show has no original; Dolby Vision 5 is never copied for a browser", () => {
  const f = "/lib/Dv5 (2024)/Dv5.mkv";
  const five = { codec: "hevc", bitDepth: 10, hdr: "dolby-vision", dvProfile: 5, dvCompat: 0, profile: "Main 10" };
  withMeta(f, uhd([{ codec: "eac3", channels: 6 }], five), () => {
    assert.equal(originalOf(f, { hevc: true }), null);
    on(PHONE, () => assert.equal(originalOf(f, { id: "x" }), null));
    on({ ...PHONE, hdr: ["hdr10", "dv"], dv: [5, 8] }, () => assert.equal(originalOf(f, { id: "x" }).mode, "direct"));
    on({ ...PHONE, client: "web", hdr: ["hdr10", "dv"], dv: [5, 8] }, () => assert.equal(originalOf(f, { id: "x" }), null, "Safari on a screen with Dolby Vision"));
  });
});

test("a browser: the film's channels where it has them, as an MP4 always", () => {
  const f = "/lib/Uhd (2024)/Uhd.mkv";
  const web = { ...PHONE, client: "web", audio: { decode: ["aac"], passthrough: [], maxChannels: 2 }, containers: { mp4: ["h264", "hevc"], mkv: ["h264", "hevc"] } };
  on(web, () => withMeta(f, uhd([{ codec: "eac3", channels: 6 }]), () => {
    assert.deepEqual(originalOf(f, { id: "x", mc: true }), { mode: "remux", track: 0, sound: "mc" });
    assert.deepEqual(originalOf(f, { id: "x" }), { mode: "remux", track: 0, sound: "" });
  }));
  on(web, () => withMeta(f, uhd([{ codec: "aac", channels: 6 }]), () => assert.deepEqual(originalOf(f, { id: "x", mc: true }), { mode: "remux", track: 0, sound: "" })));
});

test("a browser keeps an MP4 as it is, but HEVC is named anew: Safari refuses one of its two names", () => {
  const web = { ...PHONE, client: "web", audio: { decode: ["aac"], passthrough: [], maxChannels: 2 }, containers: { mp4: ["h264", "hevc"] } };
  const f = "/lib/Mp4 (2024)/Mp4.mp4";
  on(web, () => {
    withMeta(f, uhd([{ codec: "aac", channels: 2 }], { codec: "hevc", bitDepth: 8, profile: "Main" }), () => assert.deepEqual(originalOf(f, { id: "x" }), { mode: "remux", track: 0, sound: "" }));
    withMeta(f, uhd([{ codec: "aac", channels: 2 }], { codec: "h264", bitDepth: 8, profile: "High" }), () => assert.equal(originalOf(f, { id: "x" }).mode, "direct"));
  });
});

test("a copy's name says its quality, which sound, and what became of it", () => {
  for (const v of ["original~a2~own", "original~full", "720~a1", "original"]) assert.equal(normQuality(v), v);
  assert.equal(normQuality("original", 3), "original~a3");
  assert.equal(normQuality("original~own", 3), "original~a3~own");
  assert.equal(normQuality("720~own"), "720");
  assert.match(path.basename(outFileFor("abc", "/nowhere/x.mkv", "original~a2~own")), /^abc-\d+-original-a2-own\.mp4$/);
});
