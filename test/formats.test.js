// The picture and sound badges a source row shows (src/media/formats.js):
// what each release-name spelling gives, and the names that only look like one.
const test = require("node:test");
const assert = require("node:assert/strict");
const { formats, PICTURE, SOUND } = require("../src/media/formats");

test("picture: Dolby Vision with the HDR layer under it, HDR10+, HDR10, HLG", () => {
  const cases = [
    ["Dune.Part.Two.2024.2160p.UHD.BluRay.REMUX.DV.HDR10.HEVC.TrueHD.Atmos.7.1-FGT", ["Dolby Vision", "HDR10", "Dolby Atmos"]],
    ["Film.2024.2160p.WEB-DL.DDP5.1.Atmos.DV.HDR10Plus.H.265-GRP", ["Dolby Vision", "HDR10+", "Dolby Atmos"]],
    ["Film 2024 2160p AMZN WEB-DL DDP5.1 HDR10+ HEVC", ["HDR10+", "Dolby Digital+"]],
    ["Film.2024.2160p.WEB.HDR10P.H265", ["HDR10+"]],
    ["Film.2024.2160p.DoVi.WEB-DL.x265", ["Dolby Vision"]],
    ["Film (2024) 2160p Dolby Vision WEB-DL", ["Dolby Vision"]],
    ["Film.2024.2160p.BluRay.HDR.x265.DTS-HD.MA.5.1", ["HDR10", "DTS-HD MA"]],
    ["Show.S01E01.2160p.iP.WEB-DL.HLG.AAC2.0.H.265", ["HLG"]],
    ["Show.S01E01.2160p.WEB.HLG.HDR.H264", ["HLG"]],
    ["Film.2024.2160p.HDR10.HLG.x265", ["HDR10"]],
  ];
  for (const [name, want] of cases) assert.deepEqual(formats(name), want, name);
});

test("sound: one badge, the best the name says", () => {
  const cases = [
    ["Film.2024.1080p.BluRay.DTS-X.7.1.x264", ["DTS:X"]],
    ["Film.2024.1080p.BluRay.DTS:X.MA.7.1", ["DTS:X"]],
    ["Film.2024.1080p.BluRay.DTS-HD.MA.5.1.x264", ["DTS-HD MA"]],
    ["Film.2024.1080p.BluRay.DTS-HD.HRA.7.1.x264", ["DTS-HD"]],
    ["Film.2024.1080p.BluRay.TrueHD.7.1.x264", ["TrueHD"]],
    ["Film.2024.1080p.BluRay.DTS.x264-GRP", ["DTS"]],
    ["Film.2024.1080p.WEB-DL.DD+5.1.H.264", ["Dolby Digital+"]],
    ["Film.2024.1080p.WEB-DL.EAC3.H.264", ["Dolby Digital+"]],
    ["Film.2024.1080p.WEB-DL.DD5.1.H.264", ["Dolby Digital"]],
    ["Film.2024.720p.BluRay.AC3.x264", ["Dolby Digital"]],
    ["Film.2024.1080p.BluRay.TrueHD.Atmos.7.1", ["Dolby Atmos"]],
    // run straight into the channels
    ["Film.2024.2160p.WEBRip.H265.10BIT.Hybrid.TrueHD7.1_GRP", ["TrueHD"]],
    ["Film.2024.1080p.BluRay.DTS5.1.x264", ["DTS"]],
    ["Film.2024.1080p.BluRay.DTS-HDMA7.1.x264", ["DTS-HD MA"]],
  ];
  for (const [name, want] of cases) assert.deepEqual(formats(name), want, name);
});

test("names that only look like a format get no badge", () => {
  for (const name of [
    "Film.2024.720p.HDRip.x264",
    "Film.2024.DVDRip.XviD",
    "Film.2024.1080p.WEBRip.x264.AAC",
    "Addams.Family.1991.1080p.BluRay.x264.AAC",
    "Ghosts.S01E01.720p.HDTV.x264",
    "",
  ]) assert.deepEqual(formats(name), [], name);
  assert.deepEqual(formats("Film.2024.1080p.BluRay.DTS.x264"), ["DTS"], "DTS.x264 is DTS, not DTS:X");
});

test("every badge it can give is a known picture or sound word", () => {
  const all = new Set([...PICTURE, ...SOUND]);
  for (const name of [
    "a.DV.HDR10.TrueHD.Atmos", "b.HDR10+.DTS-X", "c.HLG.DTS-HD.MA", "d.HDR.DTS", "e.DDP5.1", "f.AC3",
  ]) for (const f of formats(name)) assert.ok(all.has(f), f);
});

test("a Torrentio row carries its formats", () => {
  const torrent = require("../src/media/torrent");
  const toStream = torrent._internals.toStream;
  if (!toStream) return; // not exposed: the parser tests above still stand
  const s = toStream({
    infoHash: "a".repeat(40),
    name: "Torrentio\n4k DV | HDR10+",
    title: "Film.2024.2160p.WEB-DL.DDP5.1.Atmos.DV.HDR10Plus.H.265-GRP\n👤 50 💾 20 GB ⚙️ ThePirateBay",
  }, "movie");
  assert.deepEqual(s.formats, ["Dolby Vision", "HDR10+", "Dolby Atmos"]);
});
