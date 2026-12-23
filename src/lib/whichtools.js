// Where the helper programs live (ffmpeg, ffprobe, tesseract, aria2c, python): the
// first match on PATH, as `where NAME.exe` on Windows and `command -v NAME` elsewhere
// answer. The folders are looked through here, not by a child process: starting
// `where` once held up every boot for 0.1 s on an idle machine and 0.55 s on a busy one.
const fs = require("fs");
const path = require("path");

const isWindows = process.platform === "win32";
const SAFE_NAME = /^[A-Za-z0-9._-]+$/;

// The folders of PATH in their order. `where` looks in the current folder first.
const folders = () => {
  const list = String(process.env.PATH || process.env.Path || "").split(path.delimiter).map((d) => d.trim().replace(/^"(.*)"$/, "$1")).filter(Boolean);
  return isWindows ? [process.cwd(), ...list] : list;
};

const isProgram = (file) => {
  try {
    // (lstat: a program from the Microsoft Store is a link that cannot be followed)
    if (isWindows) return !fs.lstatSync(file).isDirectory();
    if (!fs.statSync(file).isFile()) return false;
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

// [names] -> { name: path | null }. Never throws.
const locate = (names) => {
  const out = Object.fromEntries(names.map((n) => [n, null]));
  const list = [...new Set(names)].filter((n) => SAFE_NAME.test(n));
  if (!list.length) return out;
  // (already looked up by the process that started this one: `npm test` asks
  // once for its few hundred test files — test/support/setup.js)
  if (process.env.AURORA_TOOLS) {
    try {
      const known = JSON.parse(process.env.AURORA_TOOLS);
      if (list.every((n) => n in known)) return { ...out, ...Object.fromEntries(list.map((n) => [n, known[n]])) };
    } catch {}
  }
  for (const dir of folders()) {
    for (const n of list) {
      if (out[n]) continue;
      const file = path.join(dir, isWindows ? `${n}.exe` : n);
      if (isProgram(file)) out[n] = file;
    }
    if (list.every((n) => out[n])) break;
  }
  return out;
};

module.exports = { locate };
