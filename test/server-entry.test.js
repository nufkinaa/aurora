// server.js itself, as a real private instance (scripts/ui-test-server.js): the port
// before the library, and what the start may delete.
// Its library is made with ffmpeg; without ffmpeg this is skipped.
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { skip } = require("./support/media");
const until = require("./support/until");

const HASH = "a".repeat(40);
const RUNNING = "b".repeat(40);
const TWO_DAYS_AGO = (Date.now() - 48 * 3600 * 1000) / 1000;
// Runs in the instance before server.js: the leftovers get the age they would have after
// two days with the machine off, and the first listen() says what was loaded by then.
const PRELOAD = `
  const fs = require("fs"), net = require("net"), os = require("os"), path = require("path");
  for (const d of ["aurora-downloads/${HASH}", "webtorrent/old"]) fs.utimesSync(path.join(os.tmpdir(), d), ${TWO_DAYS_AGO}, ${TWO_DAYS_AGO});
  // the house server's two adapters: the first is not the one the system speaks from
  const v4 = (address) => [{ address, family: "IPv4", internal: false }];
  os.networkInterfaces = () => ({ weak: v4("192.168.77.9"), good: v4("192.168.77.20") });
  require("dgram").createSocket = () => ({ once() {}, close() {}, address: () => ({ address: "192.168.77.20" }), connect: (port, ip, cb) => setTimeout(cb, 5) });
  // the download engine: it says whether it was asked to stop, or just ended
  const cp = require("child_process"), spawn = cp.spawn;
  cp.spawn = (cmd, args, o) => ((args || []).some((x) => /^--rpc-secret=/.test(x)) ? spawn(cmd, [path.join(__dirname, "engine.js")], o) : spawn(cmd, args, o));
  const listen = net.Server.prototype.listen;
  net.Server.prototype.listen = function (...a) {
    if (a[0] && a[0].backlog === 4096) fs.writeFileSync(path.join(process.env.AURORA_HOME, "bound.json"), JSON.stringify(Object.keys(require.cache).map((f) => path.basename(f))));
    return listen.apply(this, a);
  };
`;

const ENGINE = `
  const fs = require("fs"), path = require("path"), home = process.env.AURORA_HOME;
  require("http").createServer((req, res) => {
    let b = "";
    req.on("data", (d) => (b += d)).on("end", () => {
      const { id, method } = JSON.parse(b);
      res.end(JSON.stringify({ id, result: method === "aria2.getVersion" ? { version: "1" } : "OK" }));
      if (method === "aria2.forceShutdown") { fs.writeFileSync(path.join(home, "resume-files"), ""); setTimeout(process.exit, 50); }
    });
  }).listen(JSON.parse(fs.readFileSync(path.join(home, "config.json"))).aria2Port, "127.0.0.1");
`;

describe("server.js", { skip }, () => {
  let srv, dir;
  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-entry-"));
    fs.writeFileSync(path.join(dir, "preload.js"), PRELOAD);
    fs.writeFileSync(path.join(dir, "engine.js"), ENGINE);
    srv = await require("../scripts/ui-test-server").start({
      waitForLibrary: false,
      preload: [path.join(dir, "preload.js")],
      config: { aria2Path: process.execPath },
      env: { AURORA_SUPERVISED: "1" },
      seed: {
        "downloads.json": [
          { id: "j1", type: "movie", title: "Half Done", status: "pending", infoHash: HASH, requestedAt: Date.now() },
          { id: "j2", type: "movie", title: "Coming In", status: "downloading", infoHash: RUNNING, fileIdx: 0, magnet: `magnet:?xt=urn:btih:${RUNNING}`, requestedAt: Date.now(), startedAt: Date.now() },
        ],
        [`../tmp/aurora-downloads/${HASH}/half.mkv`]: "the first half",
        "../tmp/webtorrent/old/piece": "x",
      },
    });
  });
  after(async () => {
    if (srv) await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("answers, and names the address of the good adapter in its first lines", async () => {
    assert.equal((await fetch(srv.url + "/api/ping")).status, 200);
    assert.equal((await fetch(srv.url + "/")).status, 200, "the page itself");
    const line = await until(() => srv.log().find((l) => /Network {2}http/.test(l)), "the first lines");
    assert.match(line, /192\.168\.77\.20:/);
  });

  it("answers an address that cannot be read with 400, and nothing about itself", async () => {
    for (const path of ["/%c0%ae", "/download/%E0%A4%A/latest"]) {
      const [status, body] = await new Promise((resolve, reject) => require("http").get({ host: "127.0.0.1", port: srv.port, path }, (res) => {
        let b = "";
        res.on("data", (d) => (b += d)).on("end", () => resolve([res.statusCode, b]));
      }).on("error", reject));
      assert.equal(status, 400, path);
      assert.doesNotMatch(body, /node_modules|router/);
    }
    assert.deepEqual(srv.log().filter((l) => /URIError/.test(l)), [], "and no stack in the log for each");
  });

  it("keeps an unfinished download that waited for two days, and drops old streaming leftovers", () => {
    const tmp = path.join(srv.root, "tmp");
    assert.equal(fs.readFileSync(path.join(tmp, "aurora-downloads", HASH, "half.mkv"), "utf8"), "the first half");
    assert.ok(!fs.existsSync(path.join(tmp, "webtorrent", "old")));
  });

  it("has the port before it reads the library and the stores: who comes during a restart waits, and is not turned away", () => {
    const loaded = JSON.parse(fs.readFileSync(path.join(srv.root, "bound.json"), "utf8"));
    assert.ok(loaded.includes("config.js"));
    assert.deepEqual(loaded.filter((f) => ["scanner.js", "realtime.js", "jsonstore.js", "profiles.js", "express.js"].includes(f)), []);
  });

  // (the last one: it ends the server)
  it("a restart lets the download engine write its resume files", async () => {
    await until(() => srv.log().some((l) => /\[aria2\] ready/.test(l)), "the engine");
    const r = await fetch(srv.url + "/api/admin/update/restart", { method: "POST", headers: { "X-Admin-Password": srv.adminPassword } });
    assert.equal(r.status, 200);
    await until(() => srv.log().some((l) => /EXITED BY ITSELF \(code 75/.test(l)), "the server to go");
    assert.ok(fs.existsSync(path.join(srv.root, "resume-files")));
  });
});

describe("server.js on another day", { skip, concurrency: true }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-entry-"));
  after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const start = (name, preload) => {
    fs.writeFileSync(path.join(dir, name), preload);
    return require("../scripts/ui-test-server").start({ waitForLibrary: false, preload: [path.join(dir, name)] });
  };

  it("on a rented server, its folders on a share that hangs, the server before it still leaving: it starts, and says that the internet can see it", async () => {
    const srv = await start("rented.js", `
      if (require("worker_threads").isMainThread) {
        const fs = require("fs"), net = require("net"), os = require("os"), path = require("path");
        os.networkInterfaces = () => ({ eth0: [{ address: "93.184.216.34", family: "IPv4", internal: false }] });
        const movies = JSON.parse(fs.readFileSync(path.join(process.env.AURORA_HOME, "config.json"))).libraries.movies[0];
        const { statSync } = fs, { stat } = fs.promises;
        fs.promises.stat = (p, ...r) => (String(p).startsWith(movies) ? new Promise(() => {}) : stat(p, ...r));
        fs.statSync = (p, ...r) => { if (p === movies) console.log("[test] everybody waits for the share"); return statSync(p, ...r); };
        const { listen } = net.Server.prototype;
        let before = 0;
        net.Server.prototype.listen = function (...a) {
          if (!a[0] || a[0].backlog !== 4096 || before++) return listen.apply(this, a);
          const old = net.createServer();
          listen.call(old, a[0].port);
          listen.apply(this, a);
          return old.close();
        };
      }
    `);
    try {
      await until(() => srv.log().some((l) => /is not a private LAN address/.test(l)), "the first lines");
      const said = srv.log(), first = said.findIndex((l) => /Network {2}http:\/\/93\.184\.216\.34:/.test(l));
      assert.ok(first > 0);
      assert.ok(said.some((l) => /93\.184\.216\.34 is not a private LAN address and sign-in is not required/.test(l)));
      assert.deepEqual(said.slice(0, first).filter((l) => /everybody waits/.test(l)), []);
    } finally { await srv.stop(); }
  });

  it("with a module missing (an update without npm install) it ends, for its supervisor to see, instead of holding the port with half a server", async () => {
    await assert.rejects(start("missing.js", `
      const Module = require("module"), { _load } = Module;
      Module._load = function (name, ...r) { if (name === "compression") throw new Error("Cannot find module 'compression'"); return _load.call(this, name, ...r); };
    `), /exited \(1\) before it was up[^]*Cannot find module 'compression'/);
  });
});
