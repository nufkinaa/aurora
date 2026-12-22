// A private Aurora for one test file: its own config.json, data/ and media/
// folders in a temp folder (AURORA_HOME, test/support/setup.js), the server's
// own modules on top of them, and no network but this machine's.
//
//   const H = require("./support/home")({ adminPassword: "x" });   // more config.json keys
//   const profiles = H.S("profiles");                              // a module of src/
//   const base = await H.listen("routes/profiles", "routes/admin"); // real routes on a free port
//
// Call it before anything of src/ is required: the config is read once.
require("./setup");
const assert = require("node:assert/strict");
const fs = require("fs");
const http = require("http");
const path = require("path");
const { after } = require("node:test");

const SRC = path.join(__dirname, "..", "..", "src");
const realFetch = global.fetch;
const servers = [];

// (here, not inside home(): a hook made inside a before() belongs to that hook)
after(() => {
  global.fetch = realFetch;
  for (const s of servers) { s.close(); s.closeAllConnections(); }
  // the server's modules hold timers of their own: the scanner, the stores
  setTimeout(() => process.exit(process.exitCode || 0), 50).unref();
});

module.exports = (config = {}) => {
  const root = process.env.AURORA_HOME;
  const movies = path.join(root, "media", "movies");
  const shows = path.join(root, "media", "shows");
  for (const dir of [movies, shows, path.join(root, "data", "cache")]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(root, "config.json"), JSON.stringify({
    port: 0, libraries: { movies: [movies], shows: [shows] }, authMode: "open",
    onlineMetadata: false, skipDatabases: false, prewarmStreams: false, autoOcrSubtitles: false,
    preconvert: false, notifications: {}, downloadMinFreePercent: 0, ...config,
  }));
  delete process.env.TMDB_API_KEY;

  global.fetch = async (url, ...rest) => {
    if (String(url).startsWith("http://127.0.0.1:")) return realFetch(url, ...rest);
    throw new Error("network is not allowed in this test");
  };

  const S = (name) => require(path.join(SRC, name));
  assert.equal(S("config").HOME, path.resolve(root), "src/config was already read, for another folder");

  const listen = async (...names) => {
    const express = require("express");
    const app = express();
    app.use(express.json());
    for (const n of names) app.use(typeof n === "string" ? S(n) : n);
    const server = http.createServer(app);
    servers.push(server);
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    return `http://127.0.0.1:${server.address().port}`;
  };

  return { root, movies, shows, staging: path.join(root, "staging"), S, config: S("config"), listen };
};
