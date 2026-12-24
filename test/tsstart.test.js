// Where the streams of a copied piece begin (src/media/tsstart.js) is what ffprobe says of it,
// without a process of its own at every start and every jump; what it does not know is left to
// ffprobe (streamprobe.segmentStart).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const media = require("./support/media");
const { startsOf } = require("../src/media/tsstart");
const { segmentStart } = require("../src/media/streamprobe");

const piece = ["-muxdelay", "0", "-muxpreload", "0", "-copyts", "-f", "mpegts"];
const picture = media.picture(4, "640x360", "24", "testsrc2");
const PIECES = {
  "a picture with B-frames, and sound half a second later": ["a.ts", [...picture, "-itsoffset", "0.5", ...media.tone(3), ...media.x264(48, 3), "-c:a", "aac", "-output_ts_offset", "3725.2", ...piece]],
  "Dolby Digital, and the sound first": ["b.ts", ["-itsoffset", "0.7", ...picture, ...media.tone(4), "-map", "0:v", "-map", "1:a", ...media.x264(48), "-ac", "6", ...media.AC3, ...piece]],
  "no sound at all": ["c.ts", [...picture, ...media.x264(48), ...piece]],
  "a clock that has nearly gone round": ["d.ts", [...picture, ...media.tone(4), ...media.x264(48), "-c:a", "aac", "-output_ts_offset", "95000", ...piece]],
};
for (const [what, film] of Object.entries(PIECES)) {
  test(`where the streams begin: ${what}`, { skip: media.skip }, async () => {
    const file = media.film(...film);
    const said = (await media.probe(["-show_entries", "stream=start_time", "-of", "csv=p=0", file])).split(/\r?\n/).map(parseFloat).filter(isFinite);
    const starts = await startsOf(file);
    if (/round/.test(what)) assert.equal(starts, null);
    else assert.deepEqual(new Set(starts), new Set(said)); // (ffprobe names each twice: of the programme, and of the file)
    assert.deepEqual(await segmentStart(file), { base: Math.min(...said), offset: Math.max(...said) - Math.min(...said) });
  });
}

test("not such a piece, or cut off before anything begins: nothing is said, and nothing is remembered", async () => {
  const file = path.join(os.tmpdir(), `aurora-tsstart-${process.pid}.ts`);
  try {
    for (const b of [Buffer.alloc(0), Buffer.alloc(100, 0x47), Buffer.alloc(188 * 20, 7), Buffer.alloc(188 * 20, 0x47)]) {
      fs.writeFileSync(file, b);
      assert.equal(await startsOf(file), null);
    }
    assert.equal(await segmentStart(file), null);
  } finally { fs.rmSync(file, { force: true }); }
  await assert.rejects(startsOf(file));
  assert.equal(await segmentStart(file), null);
});
