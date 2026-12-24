// "Update and restart" when the new version's packages cannot be installed: with the
// real git and npm, on a small repository of its own instead of the server's.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const dir = fs.mkdtempSync(path.join(require("os").tmpdir(), "aurora-update-"));
const [github, server] = [path.join(dir, "github"), path.join(dir, "server")];
require("../src/config").ROOT = server;
process.env.npm_config_update_notifier = "false"; // (npm asks nobody whether there is a newer npm)
const updatecheck = require("../src/lib/updatecheck");
updatecheck.resetLock = async () => ""; // (it looks at the real folder)
const actions = require("../src/lib/adminactions");
const until = require("./support/until");

const git = (cwd, ...args) => execFileSync("git", ["-c", "user.email=t@example.invalid", "-c", "user.name=t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const version = (v, scripts) => {
  fs.writeFileSync(path.join(github, "package.json"), JSON.stringify({ name: "small", version: v, scripts }));
  git(github, "add", ".");
  git(github, "commit", "-q", "-m", v);
};

test("npm install fails: the old version is what a restart would start, and the button tries again", async () => {
  fs.mkdirSync(github);
  git(github, "init", "-q", "-b", "master");
  version("1.0.0", {});
  execFileSync("git", ["clone", "-q", github, server], { stdio: "ignore" });
  const before = git(server, "rev-parse", "HEAD");
  version("1.1.0", { preinstall: "node -e process.exit(1)" });
  for (const time of ["first", "second"]) {
    const { run } = actions.start("update-all");
    const done = await until(() => { const r = actions.getRun(run.id); return r.status !== "running" && r; }, `the ${time} update to end`, 240000); // (npm starts slowly on a busy PC)
    assert.equal(done.status, "failed", `${time}: ${done.output}`);
    assert.match(done.output, /npm install failed/);
    assert.equal(git(server, "rev-parse", "HEAD"), before);
    assert.match(fs.readFileSync(path.join(server, "package.json"), "utf8"), /1\.0\.0/);
  }
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});
