// The two orders of a franchise are named by the server alone
// (src/media/franchises/logic.js), so every client calls them the same.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

test("the order labels are the server's alone — no client spells them", () => {
  const { ORDER_LABELS } = require("../src/media/franchises/logic");
  assert.deepEqual(ORDER_LABELS, { release: "Release order", story: "Story order" });
  for (const f of ["public/js/screens/franchise.js", "tv-native/src/screens/Franchise.tsx", "tv-native/src/phone/screens/Franchise.tsx"]) {
    const code = read(f).split(/\r?\n/).filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join(" "); // (comments may name them)
    assert.doesNotMatch(code, /Release order|Story order/, `${f} shows the server's labels, not its own`);
  }
});
