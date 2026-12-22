// bash for the tests of the production server's scripts (scripts/nufurora).
// They run on Linux, so on GitHub's machines. On Windows every command of a
// script takes Git Bash about a tenth of a second (minutes in all): skipped
// there unless AURORA_BASH_TESTS=1.
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const WIN = process.platform === "win32";
const find = () => {
  const places = WIN
    ? [path.join(process.env.ProgramFiles || "C:\\Program Files", "Git", "bin", "bash.exe")] // never System32\bash.exe: that is WSL
    : ["/bin/bash", "/usr/bin/bash"];
  return places.find((p) => fs.existsSync(p)) || null;
};
const works = (cmd) => { try { execFileSync(cmd, ["--version"], { stdio: "ignore" }); return true; } catch { return false; } };

const wanted = !WIN || process.env.AURORA_BASH_TESTS === "1";
const BASH = wanted ? find() : null;
const SKIP = !wanted ? "a Linux script: runs on GitHub (or AURORA_BASH_TESTS=1)" : !BASH ? "no bash" : !works("git") ? "no git" : false;
// the helpers refuse their test mode as root, by design
const SKIP_AS_ROOT = SKIP || (process.getuid && process.getuid() === 0 ? "running as root" : false);
// a path as bash sees it (Git Bash: /c/Users/...)
const bashPath = (p) => (WIN ? p.replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`).replace(/\\/g, "/") : p);

module.exports = { BASH, SKIP, SKIP_AS_ROOT, bashPath };
