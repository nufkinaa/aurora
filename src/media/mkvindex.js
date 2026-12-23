// MKV index reader (S7): the exact total duration and the keyframe map of a
// Matroska file, read from its own bytes — the head (EBML header, SeekHead,
// Info, Tracks) plus the Cues the SeekHead points at (usually the file's tail).
// This is what lets a still-downloading stream declare a COMPLETE, truthful
// VOD playlist up front: duration from Info, segment boundaries from Cues.
//
// ONLY the first video track's cues are returned. Cues index every track
// that asked for them — on a file with subtitle tracks most cue points are
// subtitle lines (Silo S3E1: 28,206 cue points, 618 of them video keyframes)
// — and a segment can only ever be cut on a VIDEO keyframe, so anything else
// in the list is a boundary that cannot exist.
//
// The reader is deliberately paranoid: any structural surprise returns null
// and the caller falls back to today's event-playlist behavior — failure
// can only ever mean "no better than before".
//
// I/O is abstracted as `readRange(start, length) -> Promise<Buffer>` so the
// same parser serves fs files (library) and webtorrent files (streams).

const EBML_HEADER = 0x1a45dfa3;
const SEGMENT = 0x18538067;
const SEEKHEAD = 0x114d9b74;
const INFO = 0x1549a966;
const CUES = 0x1c53bb6b;
const TRACKS = 0x1654ae6b;
const CLUSTER = 0x1f43b675;
const TRACK_ENTRY = 0xae;
const TRACK_NUMBER = 0xd7;
const TRACK_TYPE = 0x83;
const CODEC_ID = 0x86;
const TRACK_TYPE_VIDEO = 1;
const CUE_TRACK = 0xf7;
const SEEK = 0x4dbb;
const SEEK_ID = 0x53ab;
const SEEK_POSITION = 0x53ac;
const TIMESTAMP_SCALE = 0x2ad7b1;
const DURATION = 0x4489;
const CUE_POINT = 0xbb;
const CUE_TIME = 0xb3;
const CUE_TRACK_POSITIONS = 0xb7;
const CUE_CLUSTER_POSITION = 0xf1;

// EBML varint: its length in bytes (0: there is none here), and its value from the first byte
// as the caller wants it. IDs keep their marker bit; sizes strip it.
const vintLength = (buf, pos) => {
  const first = buf[pos];
  const len = first ? Math.clz32(first) - 23 : 0;
  return pos + len > buf.length ? 0 : len;
};
const vintValue = (buf, pos, len, first) => {
  let value = first;
  for (let i = 1; i < len; i++) value = value * 256 + buf[pos + i];
  return value;
};
const readVint = (buf, pos, keepMarker) => {
  const length = vintLength(buf, pos);
  return length ? { value: vintValue(buf, pos, length, keepMarker ? buf[pos] : buf[pos] & (0xff >> length)), length } : null;
};

// Walk children of a master element in `buf`, calling visit(id, start, size).
// visit returns false to stop early. (No object per element: a film with a dozen subtitle tracks
// has 28,000 cue points of eight each.)
const walk = (buf, from, to, visit) => {
  let pos = from;
  while (pos < to) {
    const idLen = vintLength(buf, pos);
    if (!idLen) return;
    const sizeAt = pos + idLen;
    const sizeLen = vintLength(buf, sizeAt);
    if (!sizeLen) return;
    const size = vintValue(buf, sizeAt, sizeLen, buf[sizeAt] & (0xff >> sizeLen));
    const dataStart = sizeAt + sizeLen;
    if (visit(vintValue(buf, pos, idLen, buf[pos]), dataStart, size) === false) return;
    pos = dataStart + size;
  }
};

const readFloat = (buf, start, size) =>
  size === 4 ? buf.readFloatBE(start) : size === 8 ? buf.readDoubleBE(start) : null;
const readUint = (buf, start, size) => {
  if (size > 8) return null; // (no number is longer: a damaged length, and counting to it would never end)
  let v = 0;
  for (let i = 0; i < size; i++) v = v * 256 + buf[start + i];
  return v;
};

const HEAD_BYTES = 64 * 1024;
const MAX_CUES_BYTES = 8 * 1024 * 1024; // Cues run ~0.1-2MB even on long films
const MAX_TRACKS_BYTES = 4 * 1024 * 1024; // Tracks is a few KB; codec-private blobs can bloat it

// The number of the FIRST video track (the one ffmpeg calls 0:v:0 — streams
// follow TrackEntry order), or null.
const firstVideoTrack = (buf, from, to) => {
  let found = null;
  walk(buf, from, to, (id, start, size) => {
    if (id !== TRACK_ENTRY || start + size > buf.length) return;
    let number = null;
    let type = null;
    let codec = "";
    walk(buf, start, start + size, (tid, tstart, tsize) => {
      if (tid === TRACK_NUMBER) number = readUint(buf, tstart, tsize);
      if (tid === TRACK_TYPE) type = readUint(buf, tstart, tsize);
      if (tid === CODEC_ID) codec = buf.toString("latin1", tstart, tstart + tsize);
    });
    if (type === TRACK_TYPE_VIDEO && number != null) {
      found = { number, avc: codec.startsWith("V_MPEG4/ISO/AVC") };
      return false;
    }
  });
  return found;
};

const parseMkvIndex = async (readRange, fileSize) => {
  try {
    const head = await readRange(0, Math.min(HEAD_BYTES, fileSize));

    // EBML header, then the Segment.
    const ebml = readVint(head, 0, true);
    if (!ebml || ebml.value !== EBML_HEADER) return null;
    const ebmlSize = readVint(head, ebml.length, false);
    if (!ebmlSize) return null;
    let pos = ebml.length + ebmlSize.length + ebmlSize.value;
    const seg = readVint(head, pos, true);
    if (!seg || seg.value !== SEGMENT) return null;
    const segSize = readVint(head, pos + seg.length, false);
    if (!segSize) return null;
    // All SeekPosition values are relative to the segment DATA start.
    const segStart = pos + seg.length + segSize.length;

    let timescale = 1_000_000; // MKV default: timestamps in ms
    let durationTicks = null;
    let cuesOffset = null; // absolute file offset of the Cues element
    let tracksOffset = null; // …and of Tracks, when the SeekHead names it
    let videoTrack = null;

    walk(head, segStart, head.length, (id, start, size) => {
      if (id === SEEKHEAD && start + size <= head.length) {
        walk(head, start, start + size, (sid, sstart, ssize) => {
          if (sid !== SEEK) return;
          let targetId = null;
          let targetPos = null;
          walk(head, sstart, sstart + ssize, (eid, estart, esize) => {
            if (eid === SEEK_ID) targetId = readUint(head, estart, esize);
            if (eid === SEEK_POSITION) targetPos = readUint(head, estart, esize);
          });
          if (targetId === CUES && targetPos != null) cuesOffset = segStart + targetPos;
          if (targetId === TRACKS && targetPos != null) tracksOffset = segStart + targetPos;
        });
      } else if (id === INFO && start + size <= head.length) {
        walk(head, start, start + size, (iid, istart, isize) => {
          if (iid === TIMESTAMP_SCALE) timescale = readUint(head, istart, isize);
          if (iid === DURATION) durationTicks = readFloat(head, istart, isize) ?? readUint(head, istart, isize);
        });
      } else if (id === TRACKS && start + size <= head.length) {
        videoTrack = firstVideoTrack(head, start, start + size);
      }
      // Clusters begin: nothing else useful lives in the head past them.
      return id !== CLUSTER;
    });

    // Tracks larger than the head read (many tracks, fat codec-private
    // data): fetch exactly that element through the SeekHead's pointer.
    if (videoTrack == null && tracksOffset != null && tracksOffset < fileSize) {
      const th = await readRange(tracksOffset, Math.min(16, fileSize - tracksOffset));
      const tid = readVint(th, 0, true);
      const tsize = tid && tid.value === TRACKS ? readVint(th, tid.length, false) : null;
      if (tsize && tsize.value <= MAX_TRACKS_BYTES) {
        const tracks = await readRange(tracksOffset + tid.length + tsize.length, tsize.value);
        videoTrack = firstVideoTrack(tracks, 0, tracks.length);
      }
    }
    // No video track identified → no way to tell keyframes from subtitle
    // lines in the Cues → no usable index.
    if (videoTrack == null) return null;

    if (durationTicks == null || cuesOffset == null || cuesOffset >= fileSize) return null;
    const durationSec = (durationTicks * timescale) / 1e9;
    if (!(durationSec > 0)) return null;

    // The Cues element: ID + size live at cuesOffset.
    const cuesHead = await readRange(cuesOffset, Math.min(64, fileSize - cuesOffset));
    const cid = readVint(cuesHead, 0, true);
    if (!cid || cid.value !== CUES) return null;
    const csize = readVint(cuesHead, cid.length, false);
    if (!csize || csize.value > MAX_CUES_BYTES) return null;
    const cuesDataStart = cuesOffset + cid.length + csize.length;
    const cues = await readRange(cuesDataStart, csize.value);

    // A CuePoint is one time with one CueTrackPositions per track that has
    // something there. Keep the point only when the video track is among
    // them (a CueTrackPositions with no CueTrack is malformed → skipped).
    const points = [];
    let cuePoints = 0;
    walk(cues, 0, cues.length, (id, start, size) => {
      if (id !== CUE_POINT) return;
      cuePoints++;
      let t = null;
      let cluster = null;
      walk(cues, start, start + size, (pid, pstart, psize) => {
        if (pid === CUE_TIME) t = readUint(cues, pstart, psize);
        if (pid === CUE_TRACK_POSITIONS) {
          let track = null;
          let pos = null;
          walk(cues, pstart, pstart + psize, (tid, tstart, tsize) => {
            if (tid === CUE_TRACK) track = readUint(cues, tstart, tsize);
            if (tid === CUE_CLUSTER_POSITION) pos = readUint(cues, tstart, tsize);
          });
          if (track === videoTrack.number && pos != null) cluster = pos;
        }
      });
      if (t != null && cluster != null) {
        points.push({ t: (t * timescale) / 1e9, offset: segStart + cluster });
      }
    });
    if (points.length < 2) return null;
    points.sort((a, b) => a.t - b.t);
    // one entry per distinct time (a muxer may repeat a cue point)
    const unique = points.filter((p, i) => i === 0 || p.t > points[i - 1].t);
    if (unique.length < 2) return null;
    return { durationSec, timescale, cues: unique, videoTrack: videoTrack.number, avc: videoTrack.avc, cuePoints, cuesAt: [cuesOffset, cuesDataStart + csize.value] };
  } catch {
    return null;
  }
};

module.exports = { parseMkvIndex, ebml: { readVint, readUint, walk, EBML_HEADER, SEGMENT, SEEKHEAD, INFO, TRACKS, CUES, CLUSTER } };
