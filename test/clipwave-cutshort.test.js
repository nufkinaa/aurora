// What the Clipwave app gets when it asks for a film's sound or a part of it (routes/clipwave.js
// runCut): the whole of it, or an answer that breaks off. With a stand-in for ffmpeg.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");

const config = require("../src/config");
const { runCut } = require("../src/routes/clipwave")._internals;

test("a drive that drops out while the film is read: the answer breaks off, it does not end as if it were whole", async () => {
  config.FFMPEG = process.execPath;
  config.ffmpegAvailable = true;
  let said = "";
  // (ffmpeg calls a file it could not read on a success: exit 0, and words on stderr)
  const srv = http.createServer((req, res) => runCut(req, res, ["-e", "process.stdout.write('OggS half of the film'); process.stderr.write(process.argv[1])", said], "audio/ogg", "audio"));
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const whole = () => new Promise((resolve) => {
    http.get({ port: srv.address().port, host: "127.0.0.1", agent: false }, (res) => {
      assert.equal(res.statusCode, 200);
      res.on("error", () => {}).on("close", () => resolve(res.complete)).resume();
    });
  });
  try {
    said = "[in#0/matroska,webm @ 0x55] Error during demuxing: Input/output error";
    assert.equal(await whole(), false);
    said = "[in#0/matroska,webm @ 0x55] Error during demuxing: Invalid data found when processing input"; // (its own damage: it plays no further either)
    assert.equal(await whole(), true);
    said = " ";
    assert.equal(await whole(), true);
  } finally {
    srv.close();
  }
});
