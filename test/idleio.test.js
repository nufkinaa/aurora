// lib/idleio.js: the idle I/O class for background processes (Linux), without starting a program for each.
const test = require("node:test");
const assert = require("node:assert");
const { spawn, execFileSync } = require("child_process");
const { idleIo, _internals: { deps } } = require("../src/lib/idleio");

const linux = process.platform === "linux";
const has = (() => { try { execFileSync("ionice", ["-p", String(process.pid)]); return true; } catch { return false; } })();
const classOf = (pid) => execFileSync("ionice", ["-p", String(pid)], { encoding: "utf8" }).trim();
const until = async (f) => { for (let i = 0; i < 300; i++) { if (f()) return true; await new Promise((r) => setTimeout(r, 20)); } return false; };

test("many processes, one shell: each gets the idle class, and one that ended is no matter", { skip: !linux || !has }, async () => {
  const real = deps.start;
  let starts = 0;
  let shell = null;
  deps.start = () => { starts++; return (shell = real()); };
  const kids = Array.from({ length: 5 }, () => spawn("sleep", ["30"], { stdio: "ignore" }));
  try {
    idleIo(kids[0].pid);
    idleIo(2 ** 22 - 1); // nobody
    for (const k of kids.slice(1)) idleIo(k.pid);
    assert.ok(await until(() => kids.every((k) => classOf(k.pid) === "idle")), kids.map((k) => classOf(k.pid)).join(", "));
    assert.equal(starts, 1);
    // the shell gone (killed by hand): the next one has another
    const gone = new Promise((r) => shell.once("exit", r));
    shell.kill("SIGKILL");
    await gone;
    const late = spawn("sleep", ["30"], { stdio: "ignore" });
    kids.push(late);
    idleIo(late.pid);
    assert.ok(await until(() => classOf(late.pid) === "idle"));
    assert.equal(starts, 2);
  } finally {
    deps.start = real;
    for (const k of kids) k.kill("SIGKILL");
  }
});

test("a server that ends takes the shell along, and is not kept alive by it", { skip: !linux || !has }, async () => {
  const code = `const { idleIo, _internals } = require(${JSON.stringify(require.resolve("../src/lib/idleio"))}); const s = _internals.deps.start; _internals.deps.start = () => { const c = s(); console.log(c.pid); return c; }; idleIo(process.pid);`;
  const pid = +execFileSync(process.execPath, ["-e", code], { encoding: "utf8", timeout: 20000 }).trim();
  assert.ok(pid > 0);
  assert.ok(await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } }));
});

test("elsewhere than on Linux nothing is started", () => {
  const { platform, start } = deps;
  let starts = 0;
  Object.assign(deps, { platform: "win32", start: () => { starts++; } });
  try { idleIo(1234); idleIo(undefined); } finally { Object.assign(deps, { platform, start }); }
  assert.equal(starts, 0);
});
