// Films for the tests, made with ffmpeg once and kept in the temp folder
// (aurora-test-media, by what they were made with), and what ffprobe says of
// the segments cut from them. A test never changes a film it gets here: copy
// it first.
const { execFileSync, execFile } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const config = require("../../src/config");

// (beside this run's own folder: made once, kept for the next run)
const DIR = path.join(process.env.AURORA_TEST_ROOT ? path.dirname(process.env.AURORA_TEST_ROOT) : os.tmpdir(), "aurora-test-media");
const skip = !config.ffmpegAvailable && "no ffmpeg on this machine";
const ff = (args, opts) => execFileSync(config.FFMPEG, ["-v", "error", "-y", ...args], { stdio: ["ignore", "ignore", "pipe"], windowsHide: true, ...opts });

// film("a.mkv", [...ffmpeg's arguments], { "subs.srt": "text" }): the inputs
// are written beside it while it is made, and named by their plain names.
const film = (name, args, inputs = {}) => {
  const file = path.join(DIR, `${crypto.createHash("sha1").update(JSON.stringify([args, inputs])).digest("hex").slice(0, 12)}-${name}`);
  if (fs.existsSync(file)) return file;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-test-film-"));
  try {
    for (const [f, text] of Object.entries(inputs)) fs.writeFileSync(path.join(work, f), text);
    ff([...args, name], { cwd: work });
    fs.mkdirSync(DIR, { recursive: true });
    try { fs.renameSync(path.join(work, name), file); } catch (e) { if (!fs.existsSync(file)) throw e; } // (another test made it meanwhile)
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
  return file;
};

const picture = (seconds, size = "160x90", rate = "24", src = "testsrc") => ["-f", "lavfi", "-i", `${src}=duration=${seconds}:size=${size}:rate=${rate}`];
const tone = (seconds, hz = 440) => ["-f", "lavfi", "-i", `sine=frequency=${hz}:duration=${seconds}:sample_rate=48000`];
const x264 = (gop, bf = 2) => ["-c:v", "libx264", "-preset", "ultrafast", "-bf", String(bf), "-g", String(gop), "-keyint_min", String(gop), "-sc_threshold", "0", "-pix_fmt", "yuv420p"];
const AC3 = ["-c:a", "ac3", "-b:a", "96k"];

// 90 s, a keyframe every 3 s: 15 segments of 6 s
const steady = () => film("steady.mkv", [...picture(90), ...tone(90), "-map", "0:v", "-map", "1:a", ...x264(72), ...AC3]);

// The same film with the keyframes between those (3 s, 9 s...) named 0.3 s late in its index: only
// the finer cut meets them. (A 2-byte CueTime: B3 82 and milliseconds.)
const crooked = () => {
  const buf = Buffer.from(fs.readFileSync(steady()));
  for (let ms = 3000; ms < 65000; ms += 6000) buf.writeUInt16BE(ms + 300, buf.lastIndexOf(Buffer.from([0xb3, 0x82, ms >> 8, ms & 255])) + 2);
  return buf;
};

// a minute at 320x180 with AAC sound, a keyframe every 2 s
const minute = () => film("minute.mkv", [...picture(60, "320x180", "24", "testsrc2"), ...tone(60), ...x264(48), "-c:a", "aac"]);

// 44 s, keyframes at irregular times (some closer together than a segment,
// some further apart), two sound tracks of different pitch, and a line of
// subtitles every second (their cue points are in the index too)
const KEYS = [0, 1.5, 2.75, 7, 8.25, 9.5, 13, 20.5, 22, 23.25, 27, 28.5, 33, 34.25, 35.5, 40, 41.25];
const stamp = (s) => `00:00:${String(Math.floor(s)).padStart(2, "0")},${String(Math.round((s % 1) * 1000)).padStart(3, "0")}`;
const irregular = (size = "160x90") => film("irregular.mkv",
  [...picture(44, size, "24", "testsrc2"), ...tone(44, 440), ...tone(44, 880), "-i", "s.srt", "-map", "0:v", "-map", "1:a", "-map", "2:a", "-map", "3:s",
    ...x264(9999), "-force_key_frames", KEYS.join(","), ...AC3, "-c:s", "srt"],
  { "s.srt": Array.from({ length: 40 }, (_, i) => `${i + 1}\n${stamp(i + 0.3)} --> ${stamp(i + 0.9)}\nline ${i + 1}\n`).join("\n") });

// a byte-range reader over a whole file in memory, as the index readers want one
const rangeOf = (buf) => async (start, length) => buf.subarray(start, start + length);

const probe = (args, opts) => new Promise((resolve, reject) => execFile(config.FFPROBE, ["-v", "error", ...args], { maxBuffer: 1 << 26, windowsHide: true, ...opts }, (e, out) => (e ? reject(e) : resolve(String(out)))));
// a segment's packets: [{ type, pts, size, key }] (read once, however often they are asked for)
const read = new Map();
const packets = (file) => {
  if (!read.has(file)) {
    const input = file.endsWith(".m4s") ? `concat:init.mp4|${path.basename(file)}` : path.basename(file);
    read.set(file, probe(["-show_entries", "packet=codec_type,pts_time,size,flags", "-of", "csv=p=0", input], { cwd: path.dirname(file) }).then((out) =>
      out.split(/\r?\n/).filter((l) => /^(video|audio),/.test(l)).map((l) => {
        const [type, pts, size, flags] = l.split(",");
        return { type, pts: parseFloat(pts), size: Number(size), key: /K/.test(flags || "") };
      })));
  }
  return read.get(file);
};

// A stopped ffmpeg keeps its files open until it has really exited.
const remove = (dir) => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 40, retryDelay: 50 });

module.exports = { skip, ff, film, picture, tone, x264, AC3, steady, minute, crooked, irregular, KEYS, rangeOf, probe, packets, remove };
