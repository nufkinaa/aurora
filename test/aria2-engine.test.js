// The download engine's side of the conversation (media/aria2.js), with a made-up
// aria2: an RPC server in this process that writes down what it is asked.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("events");
const fs = require("fs");
const http = require("http");
const path = require("path");
const home = require("./support/home");

const HASH = (c) => c.repeat(40);
const MAGNET = (h) => `magnet:?xt=urn:btih:${h}`;
let aria2, server, children = [];
let asked = [];               // [method, params without the token]
let files = [];               // what the one download has, in aria2's own words
let told = {};                // more of its tellStatus answer
const ANSWERS = {
  "aria2.getVersion": () => ({ version: "1.37.0" }),
  "aria2.tellActive": () => [],
  "aria2.tellWaiting": () => [],
  "aria2.addUri": () => "gid1",
  "aria2.getFiles": () => files,
  "aria2.changeOption": () => "OK",
  "aria2.tellStatus": () => ({ gid: "gid1", status: "active", files, ...told }),
};
const count = (method) => asked.filter(([m]) => m === `aria2.${method}`).length;
const file = (index, completed, selected) => ({ index: String(index), path: `/x/ep${index}.mkv`, length: "1000", completedLength: String(completed), selected: String(selected), uris: [] });

before(async () => {
  const cp = require("child_process");
  cp.spawn = () => {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), exitCode: null, kill() {} });
    children.push(child);
    return child;
  };
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => { body += d; });
    req.on("end", () => {
      const { id, method, params } = JSON.parse(body);
      asked.push([method, params.slice(1)]);
      res.end(JSON.stringify({ id, jsonrpc: "2.0", result: ANSWERS[method](...params.slice(1)) }));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { S, config } = home();
  config.ARIA2 = "aria2c";
  config.ARIA2_PORT = server.address().port;
  aria2 = S("media/aria2");
});
after(() => { server.close(); server.closeAllConnections(); });

test("aria2 is told which files to fetch only when that changes (being told, it lets everybody go and starts over)", async () => {
  files = [file(1, 0, true), file(2, 0, false), file(3, 0, false)];
  asked = [];
  assert.equal(await aria2.add(MAGNET(HASH("a")), HASH("a"), 1), "gid1");
  assert.equal(count("changeOption"), 0, "it was added with that file");
  await aria2.select("gid1", 2, true);
  assert.deepEqual(asked.filter(([m]) => m === "aria2.changeOption").map(([, p]) => p), [["gid1", { "select-file": "1,2" }]], "a second episode");
  files = [file(1, 1000, true), file(2, 300, true), file(3, 0, false)];
  asked = [];
  await aria2.select("gid1", 1, false);
  assert.equal(count("changeOption"), 0, "the first one is complete: the second goes on undisturbed");
  await aria2.select("gid1", 3, false);
  assert.equal(count("changeOption"), 0, "it was not being fetched");
  files = [file(1, 400, true), file(2, 300, true), file(3, 0, false)];
  await aria2.select("gid1", 1, false);
  assert.deepEqual(asked.at(-1), ["aria2.changeOption", ["gid1", { "select-file": "2" }]], "taken back halfway: no more of it");
});

test("people connected and bytes on their way are seen before the first whole piece is in", async () => {
  files = [file(1, 0, true)];
  told = { numSeeders: "0", connections: "2", completedLength: "700", downloadSpeed: "50" };
  const st = await aria2.status("gid1");
  assert.equal(st.peers, 2);
  assert.equal(st.files[0].completed, 0);
  assert.equal(st.arrived, 700);
  assert.equal(st.checking, false);
  told = { numSeeders: "3", connections: "9", verifiedLength: "100" };
  assert.deepEqual([(await aria2.status("gid1")).peers, (await aria2.status("gid1")).checking], [3, true]);
  told = {};
});

test("a finished film without its resume file is checked and kept, not refused", async () => {
  const added = async (c, names) => {
    const dir = aria2.stagingDir(HASH(c));
    for (const n of names) { fs.mkdirSync(path.dirname(path.join(dir, n)), { recursive: true }); fs.writeFileSync(path.join(dir, n), "x"); }
    files = [file(1, 0, true)];
    asked = [];
    await aria2.add(MAGNET(HASH(c)), HASH(c), 1);
    fs.rmSync(dir, { recursive: true, force: true });
    return asked.find(([m]) => m === "aria2.addUri")[1][1]["check-integrity"];
  };
  assert.equal(await added("b", []), undefined, "a new download");
  assert.equal(await added("c", ["c.torrent", "Film/film.mkv", "Film.aria2"]), undefined, "half of it, with its resume file: goes on from there");
  assert.equal(await added("d", ["d.torrent", "Film/film.mkv"]), "true");
});

test("an engine that cannot be started is only that, and the next request tries again", async () => {
  aria2.shutdown();
  const was = children.length;
  await aria2.status("gid1");
  assert.equal(children.length, was + 1);
  children.at(-1).emit("error", Object.assign(new Error("spawn aria2c ENOENT"), { code: "ENOENT" }));
  assert.equal(aria2.running(), false);
  await aria2.status("gid1");
  assert.equal(children.length, was + 2);
});
