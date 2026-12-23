// A helper PROCESS for introdetect.js: decodes a stretch of an episode's sound with
// ffmpeg and fingerprints it, so neither passes through the server's event loop. The
// pool gives it the lowest CPU priority and ffmpeg inherits it.
//   message { id, file, start, length, ffmpeg, timeoutMs }  ->  { id, codes, valid, level } | { id, error }
//   (codes / valid as Buffers of the typed arrays; null when nothing could be read)
"use strict";
const { execFile } = require("child_process");
const introprint = require("./introprint");

const SR = introprint.SR;

// -> Int16Array | null: what there is of a file that ends early, or is damaged; nothing
// of one that was cut off here (its time ran out), or an intro after the cut would be
// "not there" for good. (SIGKILL: waiting for a drive or a network, ffmpeg goes on
// waiting after a SIGTERM, on Linux.)
const decode = (ffmpeg, file, start, length, timeoutMs, onChild = null) =>
  new Promise((resolve) => {
    const args = ["-v", "error", "-nostdin", "-threads", "1"];
    if (start > 0) args.push("-ss", String(start));
    args.push("-i", file, "-t", String(length), "-vn");
    // sound that begins after the picture, or has a hole in it, is filled up with silence,
    // or every time after it is early by that much (after a seek ffmpeg minds the start
    // itself; filled there, a .ts would be late by its own start time)
    if (!(start > 0)) args.push("-af", "aresample=async=1:first_pts=0");
    args.push("-ac", "1", "-ar", String(SR), "-f", "s16le", "-");
    const child = execFile(ffmpeg, args, { encoding: "buffer", maxBuffer: Math.ceil(length * SR * 2 + 4 * 1024 * 1024), windowsHide: true, timeout: timeoutMs, killSignal: "SIGKILL" }, (err, stdout) => {
      if ((err && (err.killed || err.signal)) || !stdout || stdout.length <= introprint.N * 4) return resolve(null);
      resolve(new Int16Array(stdout.buffer, stdout.byteOffset, Math.floor(stdout.length / 2)));
    });
    if (onChild) onChild(child);
  });
module.exports = { decode };

if (require.main === module) {
  process.on("message", async (m) => {
    if (!m || m.id == null) return;
    try {
      const pcm = await decode(m.ffmpeg, m.file, m.start || 0, m.length, m.timeoutMs);
      if (!pcm) return process.send({ id: m.id, codes: null, valid: null });
      const fp = introprint.fingerprint(pcm);
      process.send({ id: m.id, codes: Buffer.from(fp.codes.buffer), valid: Buffer.from(fp.valid.buffer), level: Buffer.from(fp.level.buffer) });
    } catch (e) {
      process.send({ id: m.id, error: (e && e.message) || String(e) });
    }
  });
  process.on("disconnect", () => process.exit(0));
}
