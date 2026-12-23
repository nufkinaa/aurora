// lib/rowstore.js: a large cache on disk with only a part of it in memory.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { RowStore, FILE, closeAll } = require("../src/lib/rowstore");
const sqlite = require("../src/lib/sqlitestore").loadEngine();

const dirs = [];
const folder = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-rows-")); dirs.push(d); return d; };
test.after(() => { closeAll(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const big = (i, n = 2000) => ({ at: i, title: `Film ${i} — עברית`, text: "x".repeat(n) });

test("what was set is there after a restart, deletions too", () => {
  const dir = folder();
  let s = new RowStore("films", { dir });
  for (let i = 0; i < 50; i++) s.set(`k${i}`, big(i));
  s.set("k3", { changed: true });
  s.delete("k4");
  assert.deepEqual(s.get("k3"), { changed: true }, "before it is on the disk as well");
  closeAll();
  s = new RowStore("films", { dir });
  assert.equal(s.size, 49);
  assert.deepEqual(s.get("k3"), { changed: true });
  assert.equal(s.get("k4"), undefined);
  assert.deepEqual(s.get("k7"), big(7));
  assert.equal([...s.keys()].length, 49);
});

test("memory is bounded by bytes and the number of rows by max, the oldest going first", { skip: !sqlite && "no node:sqlite" }, () => {
  const s = new RowStore("films", { dir: folder(), max: 100, keepBytes: 20000, note: (v) => ({ at: v.at }) });
  for (let i = 0; i < 150; i++) s.set(`k${i}`, big(i));
  s.flush();
  assert.equal(s.size, 100);
  assert.equal(s.has("k0"), false);
  assert.ok(s.hotBytes <= 20000, `${s.hotBytes} bytes in memory`);
  // what is not in memory is read; what is noted needs no read
  const reads = s.reads;
  assert.deepEqual(s.note("k60"), { at: 60 });
  assert.equal(s.reads, reads);
  assert.equal(s.get("k60").at, 60);
  assert.equal(s.reads, reads + 1);
  assert.equal(s.get("k60").at, 60);
  assert.equal(s.reads, reads + 1, "the second time from memory");
  for (let i = 60; i < 140; i++) { s.get(`k${i}`); s.set(`k${i}`, big(i, 1500)); s.delete(`k${i - 1}`); }
  s.flush();
  s.drop();
  assert.equal(s.hotBytes, 0, "the count of bytes comes back to nothing");
});

test("an older build's JSON file is moved in once, and again when that build wrote it since", { skip: !sqlite && "no node:sqlite" }, () => {
  const dir = folder();
  const file = path.join(dir, "films.json");
  const legacy = { file, rows: (d) => d.rows };
  fs.writeFileSync(file, JSON.stringify({ rows: { a: { n: 1 }, b: { n: 2 } } }));
  let s = new RowStore("films", { dir, legacy });
  assert.equal(s.get("a").n, 1);
  s.set("a", { n: 10 });
  closeAll();
  s = new RowStore("films", { dir, legacy });
  assert.equal(s.get("a").n, 10, "not taken from the old file a second time");
  closeAll();
  fs.writeFileSync(file, JSON.stringify({ rows: { a: { n: 100 } } }));
  const later = new Date(Date.now() + 60000);
  fs.utimesSync(file, later, later);
  s = new RowStore("films", { dir, legacy });
  assert.equal(s.get("a").n, 100);
  assert.equal(s.get("b").n, 2);
  closeAll();
  // a new shape of the rows: what is there is no use
  s = new RowStore("films", { dir, version: 2 });
  assert.equal(s.size, 0);
});

test("a damaged file is started again and the server goes on", { skip: !sqlite && "no node:sqlite" }, () => {
  const dir = folder();
  let s = new RowStore("films", { dir });
  for (let i = 0; i < 200; i++) s.set(`k${i}`, big(i));
  closeAll();
  for (const ext of ["-wal", "-shm"]) fs.rmSync(path.join(dir, FILE + ext), { force: true });
  fs.writeFileSync(path.join(dir, FILE), Buffer.alloc(8192, 7));
  const warn = console.warn;
  console.warn = () => {};
  try { s = new RowStore("films", { dir }); } finally { console.warn = warn; }
  assert.equal(s.size, 0);
  s.set("a", { n: 1 });
  closeAll();
  assert.equal(new RowStore("films", { dir }).get("a").n, 1);
});

test("without SQLite: the same store, in memory and one JSON file", () => {
  const dir = folder();
  process.env.AURORA_SQLITE = "0";
  try {
    let s = new RowStore("films", { dir, max: 3, note: (v) => ({ at: v.at }) });
    for (let i = 0; i < 5; i++) s.set(`k${i}`, big(i, 10));
    assert.equal(s.get("k4").at, 4);
    assert.deepEqual([...s.keys()], ["k2", "k3", "k4"]);
    s.flush();
    s.json.flush();
    closeAll();
    assert.equal(fs.existsSync(path.join(dir, FILE)), false);
    s = new RowStore("films", { dir });
    assert.equal(s.size, 3);
    assert.equal(s.get("k2").at, 2);
  } finally { delete process.env.AURORA_SQLITE; }
});

for (const how of ["with", "without"]) test(`rows of another version are dropped at the start, ${how} SQLite`, { skip: how === "with" && !sqlite && "no node:sqlite" }, () => {
  const dir = path.join(folder(), "cache");
  if (how === "without") process.env.AURORA_SQLITE = "0";
  const start = (version) => { closeAll(); return new RowStore("films", { dir, version }); };
  const stop = (s) => { s.flush(); if (s.json) s.json.flush(); };
  try {
    let s = start(1);
    s.set("a", { shape: 1 });
    stop(s);
    s = start(1);
    assert.deepEqual(s.get("a"), { shape: 1 });
    s = start(2); // (the update)
    assert.equal(s.size, 0);
    s.set("a", { shape: 2 });
    stop(s);
    s = start(2);
    assert.deepEqual(s.get("a"), { shape: 2 });
    s = start(3);
    assert.equal(s.size, 0);
    s.set("a", { shape: 3 });
    stop(s);
    closeAll();
    if (how === "without") assert.deepEqual(fs.readdirSync(dir), ["films-rows-3.json"], "the files of older versions are gone");
  } finally { delete process.env.AURORA_SQLITE; }
});

test("pages that never reached the disk (a power cut): the file is started again, the stores already open keep what they have, the server starts", { skip: !sqlite && "no node:sqlite" }, () => {
  const dir = folder();
  const note = (v) => ({ at: v.at });
  let s = new RowStore("films", { dir, note });
  for (let i = 0; i < 1500; i++) s.set(`k${i}`, big(i, 700));
  closeAll();
  for (const ext of ["-wal", "-shm"]) fs.rmSync(path.join(dir, FILE + ext), { force: true });
  const bytes = fs.readFileSync(path.join(dir, FILE));
  for (let p = 60; p < bytes.length / 4096; p += 3) bytes.fill(0, p * 4096, (p + 1) * 4096);
  fs.writeFileSync(path.join(dir, FILE), bytes);
  const warn = console.warn;
  console.warn = () => {};
  try {
    const first = new RowStore("first", { dir, version: 3 }); // (its own pages are whole)
    first.set("a", { n: 1 });
    s = new RowStore("films", { dir, note });
    assert.equal(s.size, 0);
    s.set("k1", { at: 1 });
    assert.deepEqual(first.get("a"), { n: 1 });
    closeAll();
    assert.deepEqual(new RowStore("films", { dir }).get("k1"), { at: 1 });
    assert.deepEqual(new RowStore("first", { dir, version: 3 }).get("a"), { n: 1 });
    closeAll();
    assert.equal(new RowStore("first", { dir, version: 4 }).size, 0, "rows of another version are still known as such");
  } finally { console.warn = warn; }
});
