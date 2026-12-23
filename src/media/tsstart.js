// When each stream of an MPEG-TS segment begins: the first time stamp of each, read from the
// segment itself. (ffprobe says the same, but is a process of its own: a tenth of a second of
// every start and every jump of a copied stream.)
//   startsOf(file) → seconds[] (one for each stream that has a packet), or null: not a file this knows
"use strict";
const fs = require("fs");

const PACKET = 188;
const READ_BYTES = PACKET * 2048;
const MAX_BYTES = 48 * READ_BYTES; // 18 MB: the largest picture there is, and its sound behind it
const LATE = 2 ** 32; // a clock this far on may have gone round (33 bits): left to ffprobe

// A table's section (PAT, PMT) in one packet, or null.
const section = (b, at, end, id) => {
  const s = at + 1 + b[at];
  if (s + 12 > end || b[s] !== id) return null;
  const to = s + 3 + (((b[s + 1] & 15) << 8) | b[s + 2]) - 4;
  return to <= end ? { s, to } : null;
};
const pid13 = (b, at) => ((b[at] & 31) << 8) | b[at + 1];

const startsOf = async (file) => {
  const fh = await fs.promises.open(file, "r");
  try {
    const starts = new Map(); // pid -> its first time stamp
    let pmt = null;
    let streams = null;
    const b = Buffer.allocUnsafe(READ_BYTES);
    for (let pos = 0; pos < MAX_BYTES; pos += READ_BYTES) {
      const { bytesRead } = await fh.read(b, 0, READ_BYTES, pos);
      for (let p = 0; p + PACKET <= bytesRead; p += PACKET) {
        if (b[p] !== 0x47) return null;
        if (!(b[p + 1] & 0x40) || !(b[p + 3] & 0x10)) continue; // nothing begins here
        const pid = pid13(b, p + 1);
        const end = p + PACKET;
        const at = p + 4 + (b[p + 3] & 0x20 ? 1 + b[p + 4] : 0);
        if (pid === 0 && pmt == null) {
          const t = section(b, at, end, 0);
          if (!t) return null;
          pmt = pid13(b, t.s + 10);
        } else if (pid === pmt && !streams) {
          const t = section(b, at, end, 2);
          if (!t) return null;
          streams = [];
          for (let q = t.s + 12 + (((b[t.s + 10] & 15) << 8) | b[t.s + 11]); q + 5 <= t.to; q += 5 + (((b[q + 3] & 15) << 8) | b[q + 4])) streams.push(pid13(b, q + 1));
        } else if (streams && streams.includes(pid) && !starts.has(pid)) {
          // a PES packet: 00 00 01, its kind, …, "a time stamp follows", the stamp in 5 bytes
          if (at + 14 > end || b.readUIntBE(at, 3) !== 1 || !(b[at + 7] & 0x80)) continue;
          const pts = ((b[at + 9] >> 1) & 7) * 2 ** 30 + ((b[at + 10] << 22) | ((b[at + 11] >> 1) << 15) | (b[at + 12] << 7) | (b[at + 13] >> 1));
          if (pts >= LATE) return null;
          starts.set(pid, Math.round(pts / 0.09) / 1e6);
          if (starts.size === streams.length) return [...starts.values()];
        }
      }
      if (bytesRead < READ_BYTES) return starts.size ? [...starts.values()] : null;
    }
    return null;
  } finally {
    await fh.close().catch(() => {});
  }
};

module.exports = { startsOf };
