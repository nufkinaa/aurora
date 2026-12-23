// The library walk's worker (media/scanworker.js), when a drive stops answering in the
// middle of a walk: that walk is given up after its time, and the next one has a worker of
// its own. The old thread cannot be stopped while the drive holds it: it ends when the drive
// lets go, in the middle of the new walk.
"use strict";
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("events");
const threads = require("worker_threads");

const alive = setInterval(() => {}, 1000); // (a real worker holds the process while it walks)
after(() => clearInterval(alive));

const made = [];
threads.Worker = class extends EventEmitter {
  constructor() { super(); this.asked = []; made.push(this); }
  postMessage(m) { this.asked.push(m); }
  ref() {}
  unref() {}
  async terminate() {} // (stuck in the drive: it ends later)
};
let onMainThread = 0;
require("../src/media/scanwalk").walk = () => { onMainThread++; return { hash: "main" }; };
const { walk } = require("../src/media/scanworker");

test("the end of a walk that was given up is nothing to the next one", async () => {
  await assert.rejects(walk({}, { timeoutMs: 20 }), /did not finish/);
  const next = walk({}, { timeoutMs: 5000 });
  const [old, now] = made;
  assert.ok(now, "a worker of its own");
  old.emit("exit", 1); // the drive answers again
  now.emit("message", { id: now.asked[0].id, snap: { hash: "worker" } });
  assert.equal((await next).hash, "worker");
  assert.equal(onMainThread, 0, "the library was not read on the thread that serves everybody");
});

test("a worker that dies in the middle of its own walk: that walk is still done", async () => {
  const p = walk({}, { timeoutMs: 5000 });
  made[made.length - 1].emit("exit", 1);
  assert.equal((await p).hash, "main");
});
