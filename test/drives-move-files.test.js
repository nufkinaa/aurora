// What a move does with the files themselves: src/lib/drives probe-child.js (the ops, as they
// run in the child), run.js (its answers) and mover.js (a whole move, on temp folders).
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const base = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-drives-files-"));
const run = require("../src/lib/drives/run");
after(() => fs.rmSync(base, { recursive: true, force: true }));

test("a Hebrew file name that arrives from the child in two pieces is still that name", async (t) => {
  const was = run.deps.spawn;
  t.after(() => { run.deps.spawn = was; });
  const line = Buffer.from(JSON.stringify({ ok: true, result: { files: [{ rel: "פאודה.mkv", size: 1 }] } }) + "\n");
  const cut = line.indexOf(Buffer.from("ודה")) + 1; // (in the middle of a letter)
  const say = `const b = Buffer.from("${line.toString("base64")}", "base64"); process.stdout.write(b.subarray(0, ${cut})); setTimeout(() => process.stdout.write(b.subarray(${cut})), 200);`;
  run.deps.spawn = () => spawn(process.execPath, ["-e", say], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const r = await run.ask("tree", { dir: "x" });
  assert.equal(r.result.files[0].rel, "פאודה.mkv");
});
