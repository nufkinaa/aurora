// A page with a title's copies stays open for hours, and the list of library folders can
// change under it ("Stop using this drive" ends in the background): the copy that is
// deleted is the one that was pressed, through the real route (src/routes/admin.js).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const H = require("./support/home")({ adminPassword: "private-test-admin" });
const headers = { "X-Admin-Password": "private-test-admin", "Content-Type": "application/json" };

test("a library folder that leaves the list while the copies are on the screen: the copy pressed is deleted, not the one on the next drive", async () => {
  const [a, b, c] = ["A", "B", "C"].map((d) => path.join(H.root, d, "Movies"));
  const put = (dir, bytes) => {
    const file = path.join(dir, "Heat (1995)", "Heat (1995).mkv");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.alloc(bytes, 1));
    return file;
  };
  fs.mkdirSync(a, { recursive: true });
  const small = put(b, 1000);
  const large = put(c, 5000);
  H.config.LIBRARIES.movies.splice(0, 9, a, b, c);
  // (the small one came in as "another version" of a file with another name)
  H.S("media/idpins").pin(small, "0123456789ab", path.join(b, "Heat (1995)", "Heat (1995).avi"));
  const scanner = H.S("media/scanner");
  scanner.scan();
  const base = await H.listen("routes/admin");
  const copies = H.S("media/copies").view()[0].copies;
  const pressed = copies.find((x) => x.sizeBytes === 1000);
  assert.ok(pressed && copies.find((x) => x.sizeBytes === 5000), "both copies are listed");

  H.config.LIBRARIES.movies.splice(0, 1); // drive A is empty and let go of
  scanner.scan();
  const r = await fetch(`${base}/api/admin/library/copies/delete`, { method: "POST", headers, body: JSON.stringify({ ref: pressed.ref }) });

  assert.ok(fs.existsSync(large), "the good copy on the other drive is still there");
  assert.equal(r.status, 200);
  assert.ok(!fs.existsSync(small));
});
