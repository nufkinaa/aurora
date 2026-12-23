// A Matroska film that starts at once, without touching the file.
//
// Its index (the Cues) lies at the END, and names every line of every subtitle beside the
// whole pictures: up to 1.7 MB, which a player takes apart in tiny steps before the first
// picture. Asked for with ?pk=1 (media/packed.js), the film is served with an index of its
// whole pictures alone, in front:
//
//   on disk     EBML | Segment( SeekHead  Info  Tracks  …  | Cluster … Cluster | Cues  … )
//   as served   EBML | Segment( Info  Tracks  Cues'        | Cluster … Cluster | Cues  … )
//
// From the first cluster on it is the file, byte for byte. (The old index at its end stays:
// a player that has one reads no further one.)
"use strict";
const { parseMkvIndex, ebml } = require("./mkvindex");

const { readVint, EBML_HEADER, SEGMENT, INFO, TRACKS, CLUSTER } = ebml;
const MAX_PART_BYTES = 4 * 1024 * 1024; // Info and Tracks are a few KB
const MAX_PARTS = 40;
/** A place to jump to, and not more often than this. */
const LEAST_S = 1;

const refuse = (why) => { throw Object.assign(new Error(why), { refused: true }); };

/** `v` in `n` bytes, the length bits of an element's size put on top when `size` says so. */
const bytes = (v, n, size = false) => {
  const b = Buffer.alloc(n);
  let x = v;
  for (let i = n - 1; i >= 0; i--) {
    b[i] = x % 256;
    x = Math.floor(x / 256);
  }
  if (size) b[0] |= 0x80 >> (n - 1);
  return b;
};

const build = async (readRange, fileSize) => {
  // ---- what stands before the first cluster ----
  const at = async (pos) => {
    const h = await readRange(pos, Math.min(16, fileSize - pos));
    const id = readVint(h, 0, true);
    const size = id && readVint(h, id.length, false);
    return size ? { id: id.value, pos, data: pos + id.length + size.length, size: size.value } : refuse("not a Matroska file");
  };
  const first = await at(0);
  if (first.id !== EBML_HEADER || first.size > 4096) refuse("not a Matroska file");
  const segment = await at(first.data + first.size);
  if (segment.id !== SEGMENT) refuse("not a Matroska file");
  const parts = [await readRange(0, segment.pos)];
  const kept = {};
  let film = null;
  for (let pos = segment.data, n = 0; pos < fileSize; n++) {
    const x = await at(pos);
    if (x.id === CLUSTER) {
      film = pos;
      break;
    }
    if (n > MAX_PARTS) refuse("a head this does not know");
    if (x.id === INFO || x.id === TRACKS) {
      if (kept[x.id] || x.size > MAX_PART_BYTES) refuse("a head this does not know");
      kept[x.id] = await readRange(pos, x.data + x.size - pos);
    }
    pos = x.data + x.size;
  }
  if (film == null || !kept[INFO] || !kept[TRACKS]) refuse("a head this does not know");

  const index = await parseMkvIndex(readRange, fileSize);
  if (!index) refuse("no index");
  const cues = index.cues.filter((c) => c.offset >= film && c.offset < fileSize);
  if (cues.length !== index.cues.length) refuse("an index that points elsewhere");
  const points = [];
  for (const c of cues) {
    const last = points[points.length - 1];
    if (!last || (c.t - last.t >= LEAST_S && c.offset > last.offset)) points.push(c);
  }

  // ---- the index in front: CuePoint( CueTime, CueTrackPositions( CueTrack, CueClusterPosition ) ) ----
  const TIME = 5;
  const PLACE = 6;
  const TRACK = 2;
  const positions = 2 + TRACK + 2 + PLACE;
  const point = 2 + TIME + 2 + positions;
  const cuesHead = Buffer.concat([bytes(0x1c53bb6b, 4), bytes(points.length * (2 + point), 4, true)]);
  const fixed = kept[INFO].length + kept[TRACKS].length;
  // where the first cluster comes to lie, counted from the segment's first byte
  const lead = fixed + cuesHead.length + points.length * (2 + point);
  const list = points.map((c) => Buffer.concat([
    Buffer.from([0xbb, 0x80 | point, 0xb3, 0x80 | TIME]), bytes(Math.round((c.t * 1e9) / index.timescale), TIME),
    Buffer.from([0xb7, 0x80 | positions, 0xf7, 0x80 | TRACK]), bytes(index.videoTrack, TRACK),
    Buffer.from([0xf1, 0x80 | PLACE]), bytes(lead + c.offset - film, PLACE),
  ]));
  const segmentHead = Buffer.concat([bytes(SEGMENT, 4), bytes(lead + fileSize - film, 8, true)]);
  const head = Buffer.concat([...parts, segmentHead, kept[INFO], kept[TRACKS], cuesHead, ...list]);
  const size = head.length + fileSize - film;
  return {
    size, head,
    cuts: Float64Array.of(film, fileSize),
    pack: Buffer.alloc(0),
    packAt: Float64Array.of(0, 0),
    starts: Float64Array.of(head.length, size),
    places: { t: points.map((c) => c.t), at: points.map((c) => head.length + c.offset - film) },
  };
};

module.exports = { build };
