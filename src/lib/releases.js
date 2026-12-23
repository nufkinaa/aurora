// Every Aurora release there is, in one list: what /install offers
// (lib/installpage.js) and what /download/<id>/latest hands over (server.js). Adding
// a platform is one entry here:
//   id        a short word; a file's download is /download/<id>/latest
//   name      what the page calls it
//   family    tv | phone | computer | web
//   kind      "file"  a download: `file` (under the repo), its version read
//                     as `read` says, `filename` its name on the visitor's disk
//             "web"   no file: `href` opens it (the website)
//   read      "apk"      versionName out of the APK itself (lib/apkinfo.js)
//             "sidecar"  { "version", "date" } from the JSON at `meta`
//             "package"  package.json's version (the website)
//   meta      a JSON beside the file whose `date` dates it (phone-version.json)
//   dated     "changelog": the CHANGELOG release that shipped it dates it
//             (the caller's `dateFor`), else `meta`'s date, else the file's
//   door      the short address that hands it over too (/download, /download/phone)
//   planned   true: not made yet (the page's "Later" line)
//
// State: a file is "available" once it exists and reads, "soon" until then; a web
// entry is always available; a planned one is "planned".
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const apkinfo = require("./apkinfo");
const { readJson } = require("./util");

const ROOT = path.join(__dirname, "..", "..");

const RELEASES = [
  { id: "tv", name: "Android TV", family: "tv", kind: "file", file: "public/aurora-tv.apk", read: "apk", dated: "changelog", filename: "Aurora-TV-{version}.apk", door: "/download" },
  { id: "phone", name: "Android phone", family: "phone", kind: "file", file: "public/aurora-phone.apk", read: "apk", meta: "public/phone-version.json", filename: "Aurora-Phone-{version}.apk", door: "/download/phone" },
  { id: "web", name: "Website", family: "web", kind: "web", href: "/", read: "package" }, // (an iPhone's app too: the website on its Home Screen)
  // not made yet
  { id: "windows", name: "Windows", family: "computer", planned: true },
  { id: "macos", name: "macOS", family: "computer", planned: true },
  { id: "linux", name: "Linux", family: "computer", planned: true },
  { id: "firetv", name: "Fire TV", family: "tv", planned: true },
  { id: "samsung", name: "Samsung TV", family: "tv", planned: true },
  { id: "lg", name: "LG TV", family: "tv", planned: true },
  { id: "appletv", name: "Apple TV", family: "tv", planned: true },
];

const isoDay = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : null);
const abs = (rel, root) => path.join(root, rel);
// a version as it may appear in a file name
const safeVersion = (v) => String(v || "").replace(/[^\w.+-]/g, "").slice(0, 40);
const fileName = (entry, version) => entry.filename.replace("{version}", safeVersion(version) || "latest");

// ---------- the checksum ----------
// SHA-256 of each published file, as a stream and kept per size + mtime. The first
// page after a new build may not have it yet: that page is not kept (installpage
// `complete`), the next one has it.
const hashes = new Map(); // abs path -> { key, hex }
const sha256 = (file, st, known) => {
  const key = `${st.size}|${Math.floor(st.mtimeMs)}`;
  const had = hashes.get(file);
  if (had && had.key === key) return had.hex;
  if (known) { hashes.set(file, { key, hex: known }); return known; }
  const slot = { key, hex: null };
  hashes.set(file, slot);
  const h = crypto.createHash("sha256");
  fs.createReadStream(file)
    .on("data", (d) => h.update(d))
    .on("end", () => { slot.hex = h.digest("hex"); })
    .on("error", () => { if (hashes.get(file) === slot) hashes.delete(file); });
  return null;
};

// The checksum of any published file by its path: the hex once it is known, null
// while it is being worked out (or the file is missing). lib/tvapp.js puts it in
// /phone-version.json, so the phone can check the update it downloaded.
const checksumOf = (file) => {
  let st;
  try { st = fs.statSync(file); } catch { return null; }
  return sha256(file, st, null);
};

// ---------- one entry's facts ----------
const resolve = (entry, { root = ROOT, dateFor = null, pkg = null } = {}) => {
  const out = {
    id: entry.id, name: entry.name, family: entry.family, kind: entry.kind || null,
    state: "planned", version: null, sizeBytes: null, date: null, sha256: null, href: null, filename: null,
  };
  if (entry.planned) return out;
  if (entry.kind === "web") {
    const p = pkg || readJson(path.join(root, "package.json")) || {};
    out.state = "available";
    out.href = entry.href;
    out.version = p.version || null;
    if (dateFor && out.version) out.date = dateFor(entry, out.version) || null;
    return out;
  }
  // a file
  const file = abs(entry.file, root);
  let st;
  try { st = fs.statSync(file); } catch { out.state = "soon"; return out; }
  let version = null;
  let known = null;
  if (entry.read === "apk") {
    const info = apkinfo.read(file, { hash: false });
    if (info.error) { out.state = "soon"; return out; }
    version = info.versionName;
    known = info.sha256 || null; // (read with its hash elsewhere already: lib/tvapp.js)
  } else if (entry.read === "sidecar") {
    const j = readJson(abs(entry.meta, root));
    version = j && j.version;
    if (!version) { out.state = "soon"; return out; }
  }
  const meta = entry.meta ? readJson(abs(entry.meta, root)) || {} : {};
  out.state = "available";
  out.version = version;
  out.sizeBytes = st.size;
  out.date = (entry.dated === "changelog" && dateFor && dateFor(entry, version)) || (typeof meta.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(meta.date) ? meta.date : null) || isoDay(st.mtimeMs);
  out.href = `/download/${entry.id}/latest`;
  out.filename = fileName(entry, version);
  out.sha256 = sha256(file, st, known);
  return out;
};

// Every entry, resolved, in the list's order.
const list = (opts = {}) => {
  const root = opts.root || ROOT;
  const pkg = readJson(path.join(root, "package.json")) || {};
  return (opts.releases || RELEASES).map((e) => resolve(e, { ...opts, root, pkg }));
};

// ---------- /download/<id>/latest ----------
// What Express says when it could not send one: only "there is no file" means that nothing is published.
// (wget -c on a file that is whole already asks past its end: 416, "you have all of it")
const notSent = (res, text) => (err) => {
  if (!err || res.headersSent) return;
  if (err.status === 404) return res.status(404).type("text/plain").send(text);
  res.removeHeader("Content-Disposition");
  res.status(err.status || 500).send(""); // (not end(): the file's length may be on it already, and that much would be waited for)
};

// The file itself as an attachment, named for what it is (Aurora-TV-5.8.1.apk).
// "latest" moves with every build, so a cache must ask again each time. Open in
// every sign-in mode, like /download.
const sendLatest = (opts = {}) => (req, res) => {
  const root = opts.root || ROOT;
  const entry = (opts.releases || RELEASES).find((e) => e.id === req.params.id && e.kind === "file" && !e.planned);
  if (!entry) return res.status(404).type("text/plain").send("There is no such download.");
  const r = resolve(entry, { root });
  if (r.state !== "available") {
    return res.status(404).type("text/plain").send(`No ${entry.name} build has been published yet.`);
  }
  res.download(abs(entry.file, root), r.filename, { headers: { "Cache-Control": "no-cache" } }, notSent(res, `No ${entry.name} build has been published yet.`));
};

// Work out the checksums once the server is up, so the first visitor's page
// already has them.
const warm = (opts = {}) => { try { list(opts); } catch {} };

module.exports = { RELEASES, list, resolve, sendLatest, notSent, warm, fileName, checksumOf, _internals: { hashes, safeVersion } };
