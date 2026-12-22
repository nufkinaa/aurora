// lib/spawner.js `lower`: decoration (a title page's still frame, picture
// variants, blur-ups) starts below normal priority, so it does not take the
// CPU from the segment somebody is waiting to see.
//
// The child reads its own priority once its stdin closes. The spawner lowers
// the child right after it starts and only then writes the input and closes
// stdin, so by then the priority is set. No fixed delay and no kill deadline:
// under a full `npm test` a below-normal Node child can take more than 10 s
// just to start (the old 10 s deadline killed it: code null). The test's own
// timeout is the safety net.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const os = require("os");
const spawner = require("../src/lib/spawner");
require("./support/setup").realPriorities();

const own = ["-e", "process.stdin.resume(); process.stdin.on('end', () => console.log(require('os').getPriority()))"];
const go = Buffer.from("go");
const said = (r) => `code ${r.code}, signal ${r.signal}, timedOut ${r.timedOut}, stdout ${JSON.stringify(String(r.stdout))}, stderr ${JSON.stringify(r.stderr)}`;

test("a helper started with lower: true runs below normal priority", { timeout: 180000 }, async () => {
  const r = await spawner.run(process.execPath, own, { input: go, lower: true, name: "test" });
  assert.equal(r.code, 0, said(r));
  assert.equal(Number(String(r.stdout).trim()), os.constants.priority.PRIORITY_BELOW_NORMAL, said(r));
});

test("without it, at the server's own priority", { timeout: 180000 }, async () => {
  const r = await spawner.run(process.execPath, own, { input: go, name: "test" });
  assert.equal(r.code, 0, said(r));
  assert.equal(Number(String(r.stdout).trim()), os.getPriority(), said(r));
});
