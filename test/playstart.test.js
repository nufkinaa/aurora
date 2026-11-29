// The start of a film as arithmetic (public/js/playstart.js): which rendition
// of a quality ladder the player begins on, when a slow first segment is
// given up for a lighter one, which segment holds the second it starts at.
const test = require("node:test");
const assert = require("node:assert");

const load = () => import("../public/js/playstart.js");

// A ladder as the server writes it (media/ladder.js masterText): the file's
// own video first, the 720p and 480p encodes under it.
const MASTER = [
  "#EXTM3U",
  "#EXT-X-VERSION:3",
  "#EXT-X-INDEPENDENT-SEGMENTS",
  '#EXT-X-STREAM-INF:BANDWIDTH=9460800,AVERAGE-BANDWIDTH=9100000,RESOLUTION=1920x1080,FRAME-RATE=23.976,CODECS="avc1.640028,mp4a.40.2"',
  "index.m3u8?v=copy",
  '#EXT-X-STREAM-INF:BANDWIDTH=3551147,AVERAGE-BANDWIDTH=2700480,RESOLUTION=1280x720,FRAME-RATE=23.976,CODECS="avc1.64001f,mp4a.40.2"',
  "index.m3u8?v=h264-720",
  '#EXT-X-STREAM-INF:BANDWIDTH=1658027,AVERAGE-BANDWIDTH=1271360,RESOLUTION=854x480,FRAME-RATE=23.976,CODECS="avc1.64001e,mp4a.40.2"',
  "index.m3u8?v=h264-480",
  "",
].join("\n");
const URL0 = "https://tv.example/stream/transcode/abc123/jit/master.m3u8?a=1";

test("masterVariants: the renditions in the master's order, each with its address, its BANDWIDTH and its name", async () => {
  const { masterVariants } = await load();
  const vs = masterVariants(MASTER, URL0);
  assert.deepEqual(vs.map((v) => v.v), ["copy", "h264-720", "h264-480"]);
  assert.deepEqual(vs.map((v) => v.bandwidth), [9460800, 3551147, 1658027]);
  assert.equal(vs[0].uri, "https://tv.example/stream/transcode/abc123/jit/index.m3u8?v=copy");
  assert.equal(vs[2].uri, "https://tv.example/stream/transcode/abc123/jit/index.m3u8?v=h264-480");
  // CRLF line ends, and a master with nothing in it
  assert.equal(masterVariants(MASTER.replace(/\n/g, "\r\n"), URL0).length, 3);
  assert.deepEqual(masterVariants("", URL0), []);
  assert.deepEqual(masterVariants(null, URL0), []);
  // AVERAGE-BANDWIDTH is not mistaken for BANDWIDTH when it comes first
  const odd = '#EXTM3U\n#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=111,BANDWIDTH=222\nindex.m3u8?v=copy\n';
  assert.equal(masterVariants(odd, URL0)[0].bandwidth, 222);
});

test("startRung: nothing known about the line — the top rung, as always", async () => {
  const { startRung, masterVariants } = await load();
  const rungs = masterVariants(MASTER, URL0);
  assert.equal(startRung(rungs, 0), 0);
  assert.equal(startRung(rungs, null), 0);
  assert.equal(startRung(rungs, NaN), 0);
  assert.equal(startRung([], 5000), -1);
  assert.equal(startRung(null, 5000), -1);
});

test("startRung: the highest rung that fits in 80% of what the line carried", async () => {
  const { startRung, masterVariants, START_HEADROOM } = await load();
  assert.equal(START_HEADROOM, 0.8);
  const rungs = masterVariants(MASTER, URL0);
  // a fast line: the file itself (9.46 Mbit/s needs 11.8)
  assert.equal(startRung(rungs, 50000), 0);
  assert.equal(startRung(rungs, 11826), 0);
  assert.equal(startRung(rungs, 11800), 1, "just under: 720p");
  // 3 Mbit/s: 720p declares 3.55 at its peak — 480p
  assert.equal(startRung(rungs, 5000), 1);
  assert.equal(startRung(rungs, 4400), 2);
  assert.equal(startRung(rungs, 3000), 2);
  // thinner than anything: the lowest there is, never nothing
  assert.equal(startRung(rungs, 800), 2);
  // a one-rung "ladder" has one answer
  assert.equal(startRung([{ bandwidth: 9e6 }], 500), 0);
});

test("masterVariants reads each rung's AVERAGE-BANDWIDTH; the server's warm judges the start by it, as the player does", async () => {
  const { masterVariants } = await load();
  const text = ["#EXTM3U", "#EXT-X-STREAM-INF:BANDWIDTH=6500000,AVERAGE-BANDWIDTH=3900000,RESOLUTION=1920x1080", "index.m3u8?v=copy&snd=mc", "#EXT-X-STREAM-INF:BANDWIDTH=3960000,AVERAGE-BANDWIDTH=3110000", "index.m3u8?v=h264-720&snd=mc", ""].join(String.fromCharCode(10));
  const v = masterVariants(text, "http://x/stream/transcode/a/jit/master.m3u8");
  assert.deepEqual(v.map((x) => [x.v, x.bandwidth, x.average]), [["copy", 6500000, 3900000], ["h264-720", 3960000, 3110000]]);
  // 7.2 Mbit/s known: by the peak the copy (6.5) does not fit in 5.76, by its average (3.9) it does
  const ladder = require("../src/media/ladder");
  assert.equal(ladder.startRung([{ bandwidth: 6500000, average: 3900000 }, { bandwidth: 3960000, average: 3110000 }], 7200), 0);
  assert.equal(ladder.startRung([{ bandwidth: 6500000 }, { bandwidth: 3960000 }], 7200), 1, "a rung with no average: its BANDWIDTH, as before");
  // a two-codec ladder (an HEVC copy over H.264 rungs): by the BANDWIDTH, as before
  assert.equal(ladder.startRung([{ bandwidth: 6500000, average: 3900000, codecs: "hvc1.2.4.L120.B0,mp4a.40.2" }, { bandwidth: 3960000, average: 3110000, codecs: "avc1.64001f,mp4a.40.2" }], 7200), 1);
  assert.equal(ladder.startRung([{ bandwidth: 6500000, average: 3900000, codecs: "avc1.640029,mp4a.40.2" }, { bandwidth: 3960000, average: 3110000, codecs: "avc1.64001f,mp4a.40.2" }], 7200), 0);
});

test("startRung: a lean file whose own video fits is not traded for an encode", async () => {
  const { startRung } = await load();
  // a 2.5 Mbit/s film (peak 3.3) on a 5 Mbit/s line
  assert.equal(startRung([{ bandwidth: 3300000 }, { bandwidth: 1658027 }], 5000), 0);
  // …and on a 3 Mbit/s line it is
  assert.equal(startRung([{ bandwidth: 3300000 }, { bandwidth: 1658027 }], 3000), 1);
});

test("startStepDown: a first segment that will be here soon is left alone", async () => {
  const { startStepDown } = await load();
  const lower = [{ bandwidth: 3551147 }, { bandwidth: 1658027 }];
  assert.equal(startStepDown({ eta: 1, rate: 50e6, dur: 10, lower }), -1);
  assert.equal(startStepDown({ eta: 3, rate: 5e6, dur: 10, lower }), -1, "three seconds more is not worth a restart");
  // nothing to step down to, or nothing measured
  assert.equal(startStepDown({ eta: 30, rate: 3e6, dur: 10, lower: [] }), -1);
  assert.equal(startStepDown({ eta: 30, rate: 0, dur: 10, lower }), -1);
  assert.equal(startStepDown({ eta: 30, rate: 3e6, dur: 0, lower }), -1);
  assert.equal(startStepDown({ eta: NaN, rate: 3e6, dur: 10, lower }), -1);
});

test("startStepDown: an 8 Mbit/s film on a thin line goes to the best rung the line can also carry", async () => {
  const { startStepDown, START_MAKE_SEC } = await load();
  assert.equal(START_MAKE_SEC, 1.5);
  const lower = [{ bandwidth: 3551147 }, { bandwidth: 1658027 }];
  // 10.7 MB of which 0.5 MB has arrived at 3 Mbit/s: 27 s to go. 720p would be
  // quicker (13.3 s) — but it declares 3.55 Mbit/s, and 3 Mbit/s does not carry
  // it: it would be given up a segment later. 480p (1.66 ≤ 2.4): that one.
  assert.equal(startStepDown({ eta: 27.2, rate: 3e6, dur: 10, lower }), 1);
  // on a 5 Mbit/s line 720p is carried (3.55 ≤ 4.0) and quicker (7.1 + 1.5 < 16 × 0.6): 720p
  assert.equal(startStepDown({ eta: 16, rate: 5e6, dur: 10, lower }), 0);
  // at 1.5 Mbit/s nothing is carried (480p wants 2.07): the lightest, since it is quicker (11 + 1.5 < 54 × 0.6)
  assert.equal(startStepDown({ eta: 54, rate: 1.5e6, dur: 10, lower }), 1);
  // the rest of the segment is 12 s away at 3 Mbit/s: 480p (5.5 + 1.5 = 7.0 < 7.2) just wins
  assert.equal(startStepDown({ eta: 12, rate: 3e6, dur: 10, lower }), 1);
  // …and with 10 s to go nothing wins clearly: stay
  assert.equal(startStepDown({ eta: 10, rate: 3e6, dur: 10, lower }), -1);
  // one rung below, not carried and not quicker: stay
  assert.equal(startStepDown({ eta: 8, rate: 1e6, dur: 10, lower: [{ bandwidth: 1658027 }] }), -1);
});

test("startStepDown: a far server's line that has opened up is not mistaken for a thin one", async () => {
  const { startStepDown } = await load();
  // 50 Mbit/s measured over the last stretch, 2 MB still to come: 0.3 s
  assert.equal(startStepDown({ eta: 0.3, rate: 50e6, dur: 10, lower: [{ bandwidth: 1658027 }] }), -1);
});

const PLAYLIST = [
  "#EXTM3U", "#EXT-X-VERSION:3", "#EXT-X-TARGETDURATION:11", "#EXT-X-MEDIA-SEQUENCE:0", "#EXT-X-PLAYLIST-TYPE:VOD", "#EXT-X-INDEPENDENT-SEGMENTS",
  "#EXTINF:10.010000,", "seg00000.ts?v=copy",
  "#EXTINF:10.010000,", "seg00001.ts?v=copy",
  "#EXTINF:6.500000,", "seg00002.ts?v=copy",
  "#EXTINF:10.010000,", "seg00003.ts?v=copy",
  "#EXT-X-ENDLIST", "",
].join("\n");

test("segmentAt: the segment that holds a second of the film", async () => {
  const { segmentAt } = await load();
  assert.equal(segmentAt(PLAYLIST, 0), "seg00000.ts?v=copy");
  assert.equal(segmentAt(PLAYLIST, 10), "seg00000.ts?v=copy");
  assert.equal(segmentAt(PLAYLIST, 10.02), "seg00001.ts?v=copy");
  assert.equal(segmentAt(PLAYLIST, 20.03), "seg00002.ts?v=copy");
  assert.equal(segmentAt(PLAYLIST, 26.6), "seg00003.ts?v=copy");
  // past the end: the last one (a resume point at the very end of a film)
  assert.equal(segmentAt(PLAYLIST, 9999), "seg00003.ts?v=copy");
  // fMP4: the init segment's line (#EXT-X-MAP) is not a segment
  const fmp4 = PLAYLIST.replace("#EXT-X-INDEPENDENT-SEGMENTS", '#EXT-X-INDEPENDENT-SEGMENTS\n#EXT-X-MAP:URI="init.mp4?v=copy&seg=fmp4"').replace(/\.ts/g, ".m4s");
  assert.equal(segmentAt(fmp4, 0), "seg00000.m4s?v=copy");
  assert.equal(segmentAt(fmp4.replace(/\n/g, "\r\n"), 12), "seg00001.m4s?v=copy");
  assert.equal(segmentAt("", 5), null);
  assert.equal(segmentAt(null, 5), null);
});

test("streamSaves: nothing is claimed when the line, the index or the film's bitrate is unknown", async () => {
  const { streamSaves } = await load();
  assert.equal(streamSaves({ indexBytes: 5e6, kbps: 0, fileKbps: 2500, progressive: true }), 0);
  assert.equal(streamSaves({ indexBytes: 0, kbps: 8000, fileKbps: 2500, progressive: true }), 0);
  assert.equal(streamSaves({ indexBytes: 5e6, kbps: 8000, fileKbps: 0, progressive: true }), 0);
  assert.equal(streamSaves({}), 0);
  assert.equal(streamSaves(), 0);
});

test("streamSaves: a film's index on a 5 Mbit/s line is seconds a stream does not spend", async () => {
  const { streamSaves, STREAM_WORTH_SEC } = await load();
  assert.equal(STREAM_WORTH_SEC, 1.5);
  // an hour of film: a 2.5 MB index — 4 s of the line; the stream's own overhead is 0.6 s
  const hour = streamSaves({ indexBytes: 2.5e6, kbps: 5000, fileKbps: 2500, progressive: true });
  assert.ok(hour > 3.2 && hour < 3.6, `an hour: ${hour.toFixed(2)} s saved`);
  // a long film: 9.3 MB — fifteen seconds
  const long = streamSaves({ indexBytes: 9.3e6, kbps: 5000, fileKbps: 2500, progressive: true });
  assert.ok(long > 13.5 && long < 15, `a long film: ${long.toFixed(1)} s saved`);
  assert.ok(hour > STREAM_WORTH_SEC && long > STREAM_WORTH_SEC);
});

test("streamSaves: a line the film only just fits keeps the file — its stream weighs a little more and would starve", async () => {
  const { streamSaves, STREAM_HEADROOM } = await load();
  assert.equal(STREAM_HEADROOM, 1.3);
  // 2.5 Mbit/s film on a 3 Mbit/s line: however long the index takes
  assert.equal(streamSaves({ indexBytes: 9.3e6, kbps: 3000, fileKbps: 2500, progressive: true }), 0);
  assert.equal(streamSaves({ indexBytes: 9.3e6, kbps: 3249, fileKbps: 2500, progressive: true }), 0);
  // …and with the room the player asks for, the stream
  assert.ok(streamSaves({ indexBytes: 9.3e6, kbps: 3250, fileKbps: 2500, progressive: true }) > 20);
});

test("streamSaves: on a line that carries the index in a moment the file stays the file", async () => {
  const { streamSaves, STREAM_WORTH_SEC } = await load();
  // a home network: 100 Mbit/s
  assert.ok(streamSaves({ indexBytes: 9.3e6, kbps: 100000, fileKbps: 2500, progressive: true }) < STREAM_WORTH_SEC);
  assert.ok(streamSaves({ indexBytes: 2.5e6, kbps: 100000, fileKbps: 2500, progressive: true }) < 0.01);
  // 20 Mbit/s and an ordinary film: one second — not worth a server process
  assert.ok(streamSaves({ indexBytes: 4.5e6, kbps: 20000, fileKbps: 2500, progressive: true }) < STREAM_WORTH_SEC);
  // an episode's index is small on any line
  assert.ok(streamSaves({ indexBytes: 105000, kbps: 5000, fileKbps: 2500, progressive: true }) < STREAM_WORTH_SEC);
});

test("streamSaves: a player that needs a whole first segment gains only where the index is bigger than that segment", async () => {
  const { streamSaves, STREAM_WORTH_SEC } = await load();
  // 2.5 Mbit/s film: 8 s of it is 2.5 MB — the same as an hour's index: nothing gained
  assert.ok(streamSaves({ indexBytes: 2.5e6, kbps: 5000, fileKbps: 2500, progressive: false }) < STREAM_WORTH_SEC);
  // …but a long film's 9.3 MB index is still most of the wait
  assert.ok(streamSaves({ indexBytes: 9.3e6, kbps: 5000, fileKbps: 2500, progressive: false }) > 8);
  // an 8 Mbit/s film: its first segment (8 MB) outweighs a 4.5 MB index — the file is quicker
  assert.equal(streamSaves({ indexBytes: 4.5e6, kbps: 12000, fileKbps: 8000, progressive: false }), 0);
});

test("startStepUp: an encoded rung the server has not begun to send is waited for three seconds, then the film's own video is taken", async () => {
  const { startStepUp, START_ENCODE_PATIENCE_MS } = await load();
  assert.equal(START_ENCODE_PATIENCE_MS, 3000);
  assert.equal(startStepUp({ waited: 500, encoded: true, copyTop: true }), false);
  assert.equal(startStepUp({ waited: 2999, encoded: true, copyTop: true }), false);
  assert.equal(startStepUp({ waited: 3000, encoded: true, copyTop: true }), true);
  // the file's own video is a copy: it is never "slow to encode"
  assert.equal(startStepUp({ waited: 60000, encoded: false, copyTop: true }), false);
  // nothing to go up to (the top is itself an encode, or this IS the top): wait on
  assert.equal(startStepUp({ waited: 60000, encoded: true, copyTop: false }), false);
});

test("startStepUp: a line known to be too thin for the film's own video waits four times as long for the encoder", async () => {
  const { startStepUp, START_ENCODE_PATIENCE_THIN_MS } = await load();
  assert.equal(START_ENCODE_PATIENCE_THIN_MS, 12000);
  assert.equal(startStepUp({ waited: 3000, encoded: true, copyTop: true, thin: true }), false);
  assert.equal(startStepUp({ waited: 11999, encoded: true, copyTop: true, thin: true }), false);
  // an encode that never comes still has a way out
  assert.equal(startStepUp({ waited: 12000, encoded: true, copyTop: true, thin: true }), true);
  assert.equal(startStepUp({ waited: 3000, encoded: true, copyTop: true, thin: false }), true);
});

test("the decode-stall watchdog: film in hand AT the playhead and a frozen clock — not a seek still fetching its spot", async () => {
  const { decodeStalled } = await load();
  const base = { ct: 50, lastCT: 50, paused: false, seeking: false, readyState: 4 };
  assert.equal(decodeStalled({ ...base, ranges: [[40, 120]] }), true, "frozen with 70 s in hand: the decoder");
  // a seek back from 300 to 50: what is buffered is far ahead of the new spot
  assert.equal(decodeStalled({ ...base, readyState: 1, ranges: [[280, 400]] }), false, "the element has nothing at the playhead");
  assert.equal(decodeStalled({ ...base, ranges: [[280, 400]] }), false, "the only film in hand is elsewhere");
  assert.equal(decodeStalled({ ...base, seeking: true, ranges: [[40, 120]] }), false, "a seek under way");
  assert.equal(decodeStalled({ ...base, paused: true, ranges: [[40, 120]] }), false);
  assert.equal(decodeStalled({ ...base, lastCT: 49, ranges: [[40, 120]] }), false, "the clock moved");
  assert.equal(decodeStalled({ ...base, ranges: [[40, 52]] }), false, "two seconds in hand: a starving line, not the decoder");
});

test("a segment's load stats say what the line did: the server's time making it is taken off", async () => {
  const { lineTimeOnly, SERVER_WAIT_FLOOR_MS } = await load();
  // 7 s for the server to make it, then 10 MB in 0.8 s on a fast line
  const st = { loading: { start: 1000, first: 8000, end: 8800 }, loaded: 10e6 };
  assert.equal(lineTimeOnly(st), 7000 - SERVER_WAIT_FLOOR_MS);
  assert.equal(st.loading.start, 8000 - SERVER_WAIT_FLOOR_MS);
  assert.ok((st.loaded * 8) / (st.loading.end - st.loading.start) > 50000, "read as the fast line it is (bits per ms: over 50 Mbit/s)");
  // a far line's own round trip is left alone
  const near = { loading: { start: 1000, first: 1180, end: 2000 } };
  assert.equal(lineTimeOnly(near), 0);
  assert.equal(near.loading.start, 1000);
  // nothing arrived: nothing to say
  assert.equal(lineTimeOnly({ loading: { start: 1000, first: 0, end: 0 } }), 0);
  assert.equal(lineTimeOnly(null), 0);
});

test("a torrent source nobody shares is left for the next one: nobody after 25 s, nothing after 45 s", async () => {
  const { deadSource, fallbackSources } = await load();
  assert.equal(deadSource({ elapsedMs: 10000, peers: 0 }), false, "too early");
  assert.equal(deadSource({ elapsedMs: 26000, peers: 0 }), true, "nobody after 25 s");
  assert.equal(deadSource({ elapsedMs: 26000, peers: 3 }), false, "peers: it may still come");
  assert.equal(deadSource({ elapsedMs: 46000, peers: 3, progress: 0 }), true, "nothing at all after 45 s");
  assert.equal(deadSource({ elapsedMs: 60000, peers: 0, progress: 0.01 }), false, "bytes are coming");
  assert.equal(deadSource({ elapsedMs: 60000, peers: 0, everPlayed: true }), false, "it played");
  const chosen = { infoHash: "a", fileIdx: 0, seeders: 1 };
  const list = [chosen, { infoHash: "b", fileIdx: 0, seeders: 5 }, { infoHash: "c", fileIdx: 0, seeders: 40 }, { infoHash: "d", fileIdx: 0, seeders: 90, cam: true }, { infoHash: "e", fileIdx: 0, seeders: 0 }, { infoHash: "f", fileIdx: 0, seeders: 9, badHere: true }];
  assert.deepEqual(fallbackSources(list, chosen).map((x) => x.infoHash), ["c", "b"]);
});

// ---- research-stream-efficiency (2026-11-28) ----
test("fileNeedsBuffer: a line not known to carry 2.2x the film's average opens its own picture as a stream", async () => {
  const { fileNeedsBuffer, FILM_PEAK_RATIO } = await load();
  assert.equal(FILM_PEAK_RATIO, 2.2);
  assert.equal(fileNeedsBuffer({ fileKbps: 3000, kbps: 0 }), true, "line unknown: the deep buffer");
  assert.equal(fileNeedsBuffer({ fileKbps: 3000, kbps: 5000 }), true, "5 Mbit/s for a 3 Mbit/s film: its busy stretches need ~6.6");
  assert.equal(fileNeedsBuffer({ fileKbps: 3000, kbps: 6700 }), false, "a little over 2.2x: the file");
  assert.equal(fileNeedsBuffer({ fileKbps: 3000, kbps: 25000 }), false, "a fast line keeps the file");
  assert.equal(fileNeedsBuffer({ fileKbps: 0, kbps: 1000 }), false, "film rate unknown: nothing claimed");
  assert.equal(fileNeedsBuffer(), false);
});

test("rungNeeds: the busiest segment x1.4 until the buffer is deep, then the average x1.25", async () => {
  const { rungNeeds, RUNG_AVG_BUFFER_SEC } = await load();
  assert.equal(RUNG_AVG_BUFFER_SEC, 30);
  const copy = { peak: 5_972_000, avg: 3_640_000, segSec: 10 };
  assert.equal(rungNeeds({ ...copy, ahead: 5, est: 9_000_000 }), 5_972_000 * 1.4, "little in hand: the rule as it was");
  assert.equal(rungNeeds({ ...copy, ahead: 60, est: 9_000_000 }), 3_640_000 * 1.25, "60 s in hand, the busiest segment fetched in 6.6 s: the average");
  // 30 s in hand but the busiest segment would take 15 s at 4 Mbit/s: 3x that is 45 s — not deep enough
  assert.equal(rungNeeds({ ...copy, ahead: 30, est: 4_000_000 }), 5_972_000 * 1.4);
  assert.equal(rungNeeds({ ...copy, ahead: 50, est: 4_000_000 }), 3_640_000 * 1.25);
  assert.equal(rungNeeds({ peak: 2_000_000, avg: 0, ahead: 100, est: 50_000_000 }), 2_800_000, "no average known: peak x1.4");
  assert.equal(rungNeeds({ ...copy, ahead: 100, est: 0 }), 5_972_000 * 1.4, "no estimate yet: peak x1.4");
});

test("seekHold: a seek keeps its rung instead of stepping onto an encode the line does not need", async () => {
  const { seekHold, SEEK_HOLD_HEADROOM } = await load();
  assert.equal(SEEK_HOLD_HEADROOM, 1.25);
  // hls.js order: 480p, 720p (encodes), the copy on top
  const levels = [
    { avg: 1_271_360, peak: 1_658_027, encoded: true },
    { avg: 2_700_480, peak: 3_551_147, encoded: true },
    { avg: 1_900_000, peak: 4_500_000, encoded: false },
  ];
  // 8 Mbit/s measured, the copy averages 1.9: hls.js's empty-buffer rule picked 720p — held on the copy
  assert.equal(seekHold({ seeking: true, cur: 2, pick: 1, est: 7_400_000, levels }), 2);
  assert.equal(seekHold({ seeking: true, cur: 2, pick: 0, est: 7_400_000, levels }), 2);
  // a line that does not carry the copy's average with room: hls.js's pick stands
  assert.equal(seekHold({ seeking: true, cur: 2, pick: 1, est: 2_000_000, levels }), 1);
  assert.equal(seekHold({ seeking: true, cur: 2, pick: 1, est: 1_900_000 * 1.25 - 1, levels }), 1);
  assert.equal(seekHold({ seeking: true, cur: 2, pick: 1, est: 1_900_000 * 1.25, levels }), 2);
  // not seeking, a step UP, no change, nothing known: as hls.js said
  assert.equal(seekHold({ seeking: false, cur: 2, pick: 1, est: 9e6, levels }), 1);
  assert.equal(seekHold({ seeking: true, cur: 1, pick: 2, est: 9e6, levels }), 2);
  assert.equal(seekHold({ seeking: true, cur: 2, pick: 2, est: 9e6, levels }), 2);
  assert.equal(seekHold({ seeking: true, cur: -1, pick: 1, est: 9e6, levels }), 1);
  assert.equal(seekHold(), -1);
  // the 720p encode held over the 480p one when the line carries 720p's average (a refill: its producer runs)
  assert.equal(seekHold({ seeking: true, cur: 1, pick: 0, est: 4_000_000, levels }), 1);
  assert.equal(seekHold({ seeking: true, cur: 1, pick: 0, est: 3_000_000, levels }), 0);
  // …but not at a seek's landing (both encodes start from the new spot): hls.js's choice
  assert.equal(seekHold({ seeking: true, cur: 1, pick: 0, est: 4_000_000, levels, offset: 0.5 }), 0);
  assert.equal(seekHold({ seeking: true, cur: 2, pick: 1, est: 7_400_000, levels, offset: 0.5 }), 2, "the copy still is");
  // a rung that is not an encode below (a two-copy ladder): hls.js's choice
  const copies = [{ avg: 1e6, peak: 2e6, encoded: false }, { avg: 3e6, peak: 6e6, encoded: false }];
  assert.equal(seekHold({ seeking: true, cur: 1, pick: 0, est: 9e6, levels: copies }), 0);
  // above the viewer's cap (data saver): hls.js's choice
  assert.equal(seekHold({ seeking: true, cur: 2, pick: 1, est: 9e6, cap: 1, levels }), 1);
  // no average written: the peak, with the same headroom
  const noAvg = [{ peak: 1e6, encoded: true }, { peak: 4_000_000 }];
  assert.equal(seekHold({ seeking: true, cur: 1, pick: 0, est: 5_000_000, levels: noAvg }), 1);
  assert.equal(seekHold({ seeking: true, cur: 1, pick: 0, est: 4_900_000, levels: noAvg }), 0);
});

test("seekHold: only while the held rung's segment comes in 4 s at its average, on a one-codec ladder", async () => {
  const { seekHold, SEEK_HOLD_FETCH_S } = await load();
  assert.equal(SEEK_HOLD_FETCH_S, 4);
  const enc = [{ avg: 1_271_360, peak: 1_658_027, encoded: true, codec: "avc1" }, { avg: 2_700_480, peak: 3_551_147, encoded: true, codec: "avc1" }];
  // the H.264 copy: 1.9 average, 7.7-s segments, 7.4 Mbit/s: 2 s — held
  const h264 = [...enc, { avg: 1_900_000, peak: 4_500_000, encoded: false, codec: "avc1" }];
  assert.equal(seekHold({ seeking: true, cur: 2, pick: 1, est: 7_400_000, levels: h264, fragSec: 7.7 }), 2);
  // 3.2 average, 10-s segments: 4.3 s — hls.js's choice
  const slow = [...enc, { avg: 3_200_000, peak: 6_000_000, encoded: false, codec: "avc1" }];
  assert.equal(seekHold({ seeking: true, cur: 2, pick: 1, est: 7_400_000, levels: slow, fragSec: 10 }), 1);
  // an HEVC copy over H.264 rungs: never held (a two-codec ladder keeps today's rules)
  const hevc = [...enc, { avg: 1_900_000, peak: 4_500_000, encoded: false, codec: "hvc1" }];
  assert.equal(seekHold({ seeking: true, cur: 2, pick: 1, est: 9e6, levels: hevc, fragSec: 6 }), 1);
  // …unless the experiment asks for it (aurora-seek-hold-mixed=1, off)
  assert.equal(seekHold({ seeking: true, cur: 2, pick: 1, est: 9e6, levels: hevc, fragSec: 6, mixed: true }), 2);
  // a seek's target deep into the held segment: its picture would wait on the bytes before it
  const { SEEK_HOLD_PICTURE_S } = await load();
  assert.equal(SEEK_HOLD_PICTURE_S, 1.5);
  // 2.1 Mbit/s average on a 7 Mbit/s line: 3 s into the segment → 0.9 s: held; 6 s in → 1.8 s: hls.js's choice
  const h21 = [...enc, { avg: 2_100_000, peak: 4_000_000, encoded: false, codec: "avc1" }];
  assert.equal(seekHold({ seeking: true, cur: 2, pick: 1, est: 7_000_000, levels: h21, fragSec: 7.7, offset: 3 }), 2);
  assert.equal(seekHold({ seeking: true, cur: 2, pick: 1, est: 7_000_000, levels: h21, fragSec: 7.7, offset: 6 }), 1);
  // on 4.5 Mbit/s: 2 s in is 0.93 s — held; 4 s in is 1.87 s — not
  assert.equal(seekHold({ seeking: true, cur: 2, pick: 1, est: 4_500_000, levels: h21, fragSec: 7.7, offset: 2 }), 2);
  assert.equal(seekHold({ seeking: true, cur: 2, pick: 1, est: 4_500_000, levels: h21, fragSec: 7.7, offset: 4 }), 1);
  // not a seek's landing (a refill after an outage): no picture bound
  assert.equal(seekHold({ seeking: true, cur: 2, pick: 1, est: 7_000_000, levels: h21, fragSec: 7.7, offset: -1 }), 2);
  // the length unknown: held, as the headroom allows
  assert.equal(seekHold({ seeking: true, cur: 2, pick: 1, est: 7_400_000, levels: h264 }), 2);
});
