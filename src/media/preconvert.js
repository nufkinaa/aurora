// Play-ready copies, made ahead of time, but only where they will be used: a file
// whose video a device can't decode starts slowly when it is re-encoded while it
// plays (remux.js). A copy is the film again on a small disk, so one is made only
// when ALL of this holds:
//   - the download just landed (this runs once, from the download queue);
//   - its video is not plain 8-bit H.264 (which every device plays as it is);
//   - this household has used the live-encode path in the last month;
//   - the copies folder is under three quarters of its cap, and the disk has room.
// It lives with the phone copies (offline.js) for six days. `"preconvert": false` in
// config.json turns it off.
const fs = require("fs");
const path = require("path");
const readline = require("readline");
const config = require("../config");

const KEEP_MS = 6 * 24 * 3600 * 1000;
const QUALITY = "1080";
const MAX_TRIES = 12; // the probe runs after the scan: give it up to ~12 minutes
const RETRY_MS = 60 * 1000;

// Pure: should a copy be made? → { make: bool, why }
const decide = ({ enabled, ffmpeg, video, liveEncodes, folderBytes, capBytes }) => {
  if (!enabled) return { make: false, why: "turned off in config" };
  if (!ffmpeg) return { make: false, why: "no ffmpeg" };
  if (!video || !video.codec) return { make: false, why: "not probed yet", retry: true };
  const plain = video.codec === "h264" && !(video.bitDepth > 8);
  if (plain) return { make: false, why: "plain H.264 plays everywhere as it is" };
  if (!(liveEncodes > 0)) return { make: false, why: "no device here has needed a live encode this month" };
  if (folderBytes > capBytes * 0.75) return { make: false, why: "the copies folder is nearly full" };
  return { make: true, why: `${video.codec}${video.bitDepth > 8 ? " 10-bit" : ""} and ${liveEncodes} live encode${liveEncodes === 1 ? "" : "s"} this month` };
};

const liveEncodesThisMonth = () => {
  try {
    const plays = require("../lib/usage").summary().plays || [];
    return plays.filter((p) => /^library\/h264/.test(p.path)).reduce((n, p) => n + p.n, 0);
  } catch {
    return 0;
  }
};

// (the usage numbers begin anew with every calendar month: in its first days the last
// month's file says what the devices here need)
const liveEncodesBefore = async (now = Date.now()) => {
  const last = new Date(now);
  last.setUTCDate(0);
  const file = path.join(require("../lib/usage").DIR, `events-${last.toISOString().slice(0, 7)}.jsonl`);
  let n = 0;
  try {
    for await (const line of readline.createInterface({ input: fs.createReadStream(file) })) {
      if (!line.includes('"path":"h264')) continue;
      n += JSON.parse(line).events.filter((e) => e.n === "play" && e.p.kind === "library" && /^h264/.test(e.p.path) && now - e.t < 31 * 24 * 3600 * 1000).length;
    }
  } catch {}
  return n;
};

const folderBytes = (dir) => {
  let total = 0;
  try { for (const f of fs.readdirSync(dir)) { try { total += fs.statSync(path.join(dir, f)).size; } catch {} } } catch {}
  return total;
};

// Called when a download has landed in the library. Fire-and-forget.
const consider = async (libraryId, tries = 0) => {
  try {
    const scanner = require("./scanner");
    const metadata = require("./metadata");
    const offline = require("./offline");
    const entry = scanner.resolve(libraryId);
    if (!entry || entry.kind !== "video") return;
    const meta = metadata.getCached(entry.path);
    const facts = {
      enabled: config.preconvert !== false,
      ffmpeg: !!config.ffmpegAvailable,
      video: meta && meta.video,
      liveEncodes: liveEncodesThisMonth(),
      folderBytes: folderBytes(offline.DIR),
      capBytes: offline.MAX_BYTES,
    };
    if (!facts.liveEncodes && decide({ ...facts, liveEncodes: 1 }).make) facts.liveEncodes = await liveEncodesBefore();
    const d = decide(facts);
    if (d.retry && tries < MAX_TRIES) {
      setTimeout(() => consider(libraryId, tries + 1), RETRY_MS).unref();
      return;
    }
    if (!d.make) return void console.log(`[preconvert] ${libraryId}: not making a copy — ${d.why}`);
    const st = offline.prepare(libraryId, QUALITY, {}, { keepMs: KEEP_MS });
    console.log(`[preconvert] ${libraryId}: ${st.state === "error" ? `could not start — ${st.error}` : `making a play-ready copy (${d.why})`}`);
  } catch (e) {
    console.warn(`[preconvert] ${libraryId}: ${e.message}`);
  }
};

module.exports = { consider, _internals: { decide } };
