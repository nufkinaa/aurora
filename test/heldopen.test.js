// lib/heldopen.js: a film is deleted without the server standing still while the disk gives
// its space back (Linux frees it when the last one who has it open lets go).
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { deleteVideoFile } = require("../src/lib/libfiles");

test("a deleted film's space is given back off the event loop, and who measures the disk can wait for it", { skip: process.platform !== "linux" }, async (t) => {
  const { close } = fs;
  fs.close = (fd, done) => setTimeout(() => close(fd, done), 50); // (a disk that takes its time)
  t.after(() => { fs.close = close; });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-held-"));
  const vid = path.join(root, "Film", "Film.mkv");
  fs.mkdirSync(path.dirname(vid));
  fs.writeFileSync(vid, Buffer.alloc(1 << 20));
  const heldYet = () => fs.readdirSync("/proc/self/fd").some((n) => { try { return fs.readlinkSync(`/proc/self/fd/${n}`) === `${vid} (deleted)`; } catch { return false; } });
  assert.deepEqual(deleteVideoFile(vid, [root]).deleted, ["Film.mkv"]);
  assert.equal(fs.existsSync(path.dirname(vid)), false, "gone, with its folder");
  assert.equal(heldYet(), true, "its space is not given back while the server stands still for it");
  await require("../src/lib/heldopen").spaceBack();
  assert.equal(heldYet(), false);
  // one that cannot be deleted is let go of all the same
  assert.throws(() => deleteVideoFile(path.join(root, "No", "Such.mkv"), [root]), /ENOENT/);
  assert.throws(() => deleteVideoFile("/etc/hostname", [root]), /outside the library/);
  await require("../src/lib/heldopen").spaceBack();
  assert.equal(fs.readdirSync("/proc/self/fd").some((n) => { try { return fs.readlinkSync(`/proc/self/fd/${n}`) === "/etc/hostname"; } catch { return false; } }), false);
  fs.rmSync(root, { recursive: true, force: true });
});

// What NFS, SMB and FUSE do with a file that is deleted while somebody has it open.
test("a film deleted on a network drive takes its folder with it", { skip: process.platform !== "linux" }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-held-"));
  const vid = path.join(root, "Film", "Film.mkv");
  fs.mkdirSync(path.dirname(vid));
  fs.writeFileSync(vid, "film");
  const { openSync, unlinkSync, statfsSync } = fs;
  t.after(() => { Object.assign(fs, { openSync, unlinkSync, statfsSync }); fs.rmSync(root, { recursive: true, force: true }); });
  let open = false;
  fs.statfsSync = (p) => ({ ...statfsSync(p), type: 0x6969 });
  fs.openSync = (p, ...more) => { open = open || p === vid; return openSync(p, ...more); };
  fs.unlinkSync = (p) => (open && p === vid ? fs.renameSync(p, path.join(path.dirname(p), ".nfs0001")) : unlinkSync(p));
  deleteVideoFile(vid, [root]);
  await require("../src/lib/heldopen").spaceBack();
  assert.deepEqual(fs.readdirSync(root), []);
});
