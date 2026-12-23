// Is there room on the line for 5.1? It is 288 kbit/s more than stereo, and a thin line stalls on it. So
// it is asked for when the line carries the film and the extra twice over, was never measured, or the
// film is so big that the extra is a twentieth of it. The
// line is measured from the player's own buffer: how fast its edge moves, times the film's rate.

export const SURROUND_EXTRA_KBPS = 288;
/** …and as Dolby Digital. */
const DOLBY_EXTRA_KBPS = 448;
/** A film's rate when it is not known (kbit/s): a typical 1080p file. */
const UNKNOWN_FILM_KBPS = 5000;
/** The buffer the player fills to before it pauses loading, less a margin (s). */
const FULL_AHEAD_S = 45;
/** A measurement window: at least this long (s), at most this long. */
const MIN_SPAN_S = 3;
const MAX_SPAN_S = 20;

export const roomForSurround = (lineKbps: number | null, filmKbps: number | null, dolby = false): boolean => {
  if (lineKbps == null || !isFinite(lineKbps)) return true;
  const film = filmKbps && filmKbps > 0 ? filmKbps : UNKNOWN_FILM_KBPS;
  const extra = dolby ? DOLBY_EXTRA_KBPS : SURROUND_EXTRA_KBPS;
  return film >= 20 * extra || lineKbps >= 2 * (film + extra);
};

type Weight = {sizeBytes?: number | null; duration?: number | null} | null | undefined;
/** The file at this address: the title's own, or the one made of it overnight, which is as big as it is. */
export const fileAt = (uri: string | null, it: (Weight & {prepared?: {sizeBytes?: number}}) | null | undefined): Weight =>
  it?.prepared && uri?.includes('/stream/prepared/') ? {sizeBytes: it.prepared.sizeBytes, duration: it.duration} : it;

/** kbit/s; 0 = unknown. */
export const filmKbpsOf = (it: Weight): number =>
  it && it.sizeBytes && it.sizeBytes > 0 && it.duration && it.duration > 0 ? (it.sizeBytes * 8) / 1000 / it.duration : 0;

/** The lighter pictures are made to a ceiling of their own (the server's media/ladder.js). */
const LIGHT_KBPS: Record<string, number> = {'h264-720': 2200, 'h264-480': 1000};
/** …and so is the picture made anew, however heavy the film. */
const ENCODE_KBPS = 10000;
/** kbit/s of what the server sends in this form; 0 = unknown. */
export const streamKbpsOf = (codec: string, it: Weight): number =>
  LIGHT_KBPS[codec] || (codec === 'h264' ? Math.min(filmKbpsOf(it), ENCODE_KBPS) : filmKbpsOf(it));
/** The rate the line can be measured by; 0 = by none. An encode comes as fast as it is made, which says
 *  nothing of the line. (`codec` null: the file itself) */
export const fillKbpsOf = (codec: string | null, it: Weight): number => (codec && codec !== 'copy' ? 0 : filmKbpsOf(it));

export type Fill = {t0: number; e0: number; c0: number; done: boolean} | null;
export type FillIn = {
  now: number; // ms
  edge: number; // buffered position, content s
  cur: number; // playback position, content s
  armedAt: number; // ms: when the source was handed to the player
  filmKbps: number; // 0 = unknown (nothing is measured then)
};

/** A progress event: the next state, and a line measurement (kbit/s) when one is made. */
export const fillStep = (f: Fill, i: FillIn): {fill: Fill; kbps: number | null} => {
  if (!(i.filmKbps > 0) || !isFinite(i.edge) || !isFinite(i.cur)) return {fill: f, kbps: null};
  const ahead = i.edge - i.cur;
  if (!f) {
    // the first event of a source: already full = a fast line (a lower bound)
    if (ahead >= FULL_AHEAD_S && i.armedAt > 0 && i.now > i.armedAt) {
      const rate = ahead / ((i.now - i.armedAt) / 1000);
      return {fill: {t0: i.now, e0: i.edge, c0: i.cur, done: true}, kbps: Math.round(rate * i.filmKbps)};
    }
    return {fill: {t0: i.now, e0: i.edge, c0: i.cur, done: false}, kbps: null};
  }
  if (f.done) return {fill: f, kbps: null};
  // a seek (the edge went back, or the position jumped): start again from here
  const played = i.cur - f.c0;
  if (i.edge < f.e0 - 1 || played < -1 || played > (i.now - f.t0) / 1000 + 5) {
    return {fill: {t0: i.now, e0: i.edge, c0: i.cur, done: false}, kbps: null};
  }
  const span = (i.now - f.t0) / 1000;
  if (span < MIN_SPAN_S) return {fill: f, kbps: null};
  if (ahead >= FULL_AHEAD_S || span >= MAX_SPAN_S) {
    const rate = (i.edge - f.e0) / span;
    return {fill: {...f, done: true}, kbps: rate > 0 ? Math.round(rate * i.filmKbps) : null};
  }
  return {fill: f, kbps: null};
};
