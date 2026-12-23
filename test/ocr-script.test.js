// tools/bitmap-subs-to-srt.py writes the .srt of a film whose subtitles are pictures. It is
// never written again, so a film read only half way, or a disk that fills up, leaves none.
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const config = require("../src/config");

const skip = config.PYTHON ? false : "no Python here";
const SCRIPT = path.join(__dirname, "..", "tools", "bitmap-subs-to-srt.py");
// Four lines at 0, 2, 4 and 6 s, on frames that are all text; ffmpeg is a stand-in that sends
// so many frames, says that, and ends so.
const RIG = `
import errno, importlib.util, subprocess, sys
script, video, frames, said, code, full = sys.argv[1:7]
spec = importlib.util.spec_from_file_location("ocr", script)
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
m.find_tesseract = lambda: "t"
m.ocr_image = lambda t, p, lang: "a line"
m.probe = lambda v, t: (40, 8, [[0, 1], [2, 3], [4, 5], [6, 7]])
real = subprocess.Popen
FF = "import sys; sys.stdout.buffer.write(bytes(320) * int(sys.argv[1])); sys.stdout.flush(); sys.stderr.write(sys.argv[2]); sys.exit(int(sys.argv[3]))"
m.subprocess.Popen = lambda args, **kw: real([sys.executable, "-c", FF, str(int(float(frames) * m.FPS)), said, code], **kw)
if full == "full":
    def small(path, mode="r", **kw):
        f = open(path, mode, **kw)
        if path.endswith(".pgm"): return f
        write, n = f.write, []
        def one(s):
            n.append(s)
            if len(n) > 1: raise OSError(errno.ENOSPC, "No space left on device")
            return write(s)
        f.write = one
        return f
    m.open = small
sys.argv = [script, video]
m.main()
`;
let dir, rig;
before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-ocr-"));
  rig = path.join(dir, "rig.py");
  fs.writeFileSync(rig, RIG);
});
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const read = (name, { seconds, said = "", code = 0, full = false }) => {
  const r = spawnSync(config.PYTHON, [rig, SCRIPT, path.join(dir, `${name}.mkv`), String(seconds), said, String(code), full ? "full" : "-"], { encoding: "utf8", windowsHide: true });
  const srt = path.join(dir, `${name}.srt`);
  const lines = fs.existsSync(srt) ? (fs.readFileSync(srt, "utf8").match(/a line/g) || []).length : null;
  return { code: r.status, lines, left: fs.readdirSync(dir).filter((f) => f.startsWith(`${name}.`)), err: r.stderr };
};

test("a film read to its end gets all its lines; one that is itself cut short, those it has", { skip }, () => {
  const whole = read("whole", { seconds: 60 });
  assert.deepEqual([whole.code, whole.lines], [0, 4], whole.err);
  assert.deepEqual([read("short", { seconds: 3 }).lines, read("damaged", { seconds: 3, said: "Error demuxing input file 0: Invalid data found when processing input" }).lines], [2, 2]);
});

test("its drive drops out half way, or ffmpeg is ended: no .srt, and it can be tried again", { skip }, () => {
  for (const [name, how] of [
    ["drive", { said: "Error demuxing input file 0: Input/output error" }],
    ["drive9", { said: "[in#0/matroska,webm @ 0x1] Error during demuxing: Input/output error" }],
    ["ended", { code: 1 }],
  ]) {
    const r = read(name, { seconds: 3, ...how });
    assert.notEqual(r.code, 0, name);
    assert.deepEqual(r.left, [], name);
    assert.equal(read(name, { seconds: 60 }).lines, 4, `${name}: the next try`);
  }
});

test("the disk fills up while the .srt is written: nothing is left of it", { skip }, () => {
  const r = read("full", { seconds: 60, full: true });
  assert.match(r.err, /No space left/);
  assert.deepEqual(r.left, []);
});
