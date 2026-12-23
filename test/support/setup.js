// Loaded before every test file (`npm test`: node -r ./test/support/setup.js
// --test …), and by test/support/server.js for a file run by hand.
//
//  - AURORA_HOME: config.json, .env and data/ are a temp folder of the test
//    file's own, never the repo's (src/config.js).
//  - The temp folder itself is one of this run's own, removed when it ends: what
//    a test leaves lying there goes with it.
//  - AURORA_TOOLS: where ffmpeg & co live is looked up once, by the process
//    that starts the test files, not by each of them (about a second each).
//  - The helpers a test starts keep normal priority. Production runs many of
//    them below or at the lowest one, and on a busy machine such a helper gets
//    no turn at all: tests that wait for it then time out. A test about the
//    priorities themselves calls realPriorities().
//  - Work that only makes a real server better is done the quick way: password
//    hashes (quick-scrypt.js), scripts and styles packed at brotli 4.
const fs = require("fs");
const os = require("os");
const path = require("path");

const PREFIX = "aurora-test-";

require("./quick-scrypt");
process.env.AURORA_QUICK_PACK = "1";

const real = os.setPriority;
os.setPriority = () => {};
process.env.AURORA_NO_LOWER = "1"; // (lib/spawner.js lowers from a worker without this file)
const realPriorities = () => { os.setPriority = real; delete process.env.AURORA_NO_LOWER; };

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
const remove = (dir) => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch {} };

const root = process.env.AURORA_TEST_ROOT;
if (!root) {
  // the first process: `node --test` itself, or one file run by hand
  for (const name of fs.readdirSync(os.tmpdir())) {
    const m = /^aurora-test-(\d+)-/.exec(name);
    if (m && !alive(Number(m[1]))) remove(path.join(os.tmpdir(), name));
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${PREFIX}${process.pid}-`));
  process.env.AURORA_TEST_ROOT = dir;
  const temp = path.join(dir, "tmp");
  fs.mkdirSync(temp);
  for (const name of ["TMPDIR", "TEMP", "TMP"]) process.env[name] = temp;
  process.on("exit", () => remove(dir));
  if (!process.env.AURORA_TOOLS) {
    process.env.AURORA_TOOLS = JSON.stringify(require("../../src/lib/whichtools").locate(["ffmpeg", "ffprobe", "tesseract", "aria2c", "python", "python3"]));
  }
}
// (`node --test` itself has no use for a home, and must not hand one down)
if (!process.env.AURORA_HOME && !process.execArgv.includes("--test")) {
  process.env.AURORA_HOME = fs.mkdtempSync(path.join(process.env.AURORA_TEST_ROOT, "home-"));
  fs.writeFileSync(path.join(process.env.AURORA_HOME, "config.json"), "{}");
}

module.exports = { realPriorities };
