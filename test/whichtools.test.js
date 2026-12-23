// The helper programs are looked up in the folders of PATH (lib/whichtools.js), by the
// rules of `where` and `command -v`: config.js must get the paths those would give.
const { test } = require("node:test");
const assert = require("node:assert");
const cp = require("child_process");
const path = require("path");

const { locate } = require("../src/lib/whichtools");

// what config.js did before, one program at a time (copied from 1.6.92)
delete process.env.AURORA_TOOLS; // (npm test hands the answers down: here they are looked up)
const oneAtATime = (name) => {
  try {
    if (process.platform === "win32") {
      return cp.execSync(`where ${name}.exe`, { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] })
        .split(/\r?\n/).map((l) => l.trim()).find((l) => l.toLowerCase().endsWith(".exe")) || null;
    }
    return cp.execSync(`command -v ${name}`, { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"], shell: "/bin/sh" }).trim() || null;
  } catch {
    return null;
  }
};

test("on this machine: the same answers as asking one program at a time", () => {
  // node itself is always there; the rest are whatever this machine has (null is an answer too)
  const names = [path.basename(process.execPath).replace(/\.exe$/i, ""), "ffmpeg", "ffprobe", "tesseract", "aria2c", "python", "python3", "no-such-program-aurora"];
  const all = locate(names);
  for (const n of names) assert.equal(all[n], oneAtATime(n), n);
  assert.ok(all[names[0]], "node is on PATH");
  assert.equal(all["no-such-program-aurora"], null);
});

test("a name nobody has, or one that is more than a name, is not found", () => {
  assert.deepEqual(locate(["no-such-program-aurora", "ffmpeg; echo hi", "a b"]), { "no-such-program-aurora": null, "ffmpeg; echo hi": null, "a b": null });
});

test("config.js: the programs it resolves are the ones a one-by-one lookup finds", () => {
  const config = require("../src/config");
  assert.equal(config.FFMPEG || null, oneAtATime("ffmpeg"));
  assert.equal(config.FFPROBE || null, oneAtATime("ffprobe"));
  assert.equal(config.ffmpegAvailable, !!(oneAtATime("ffmpeg") && oneAtATime("ffprobe")));
});
