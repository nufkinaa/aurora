// Room on the line for 5.1 (streaming round 3).
//
// The server's copy and encodes keep the film's own 5.1 when the TV asks
// (`&snd=mc`, av.ts outputsMultichannel). 5.1 is 480k of sound where stereo is
// 192k: 288 kbit/s more. Measured on the Mi TV (a 2.9 Mbit/s film's copy from
// the TV's storage, paced): on a fast line 5.1 started as fast as stereo, but
// on 3 Mbit/s it started ~0.5 s later and stalled 5.2 s where stereo did not
// stall (3 plays each). So, as the website does it (public/js/sound.js
// lineRoom), 5.1 is asked for only when the line this TV last measured carries
// the film and the extra 288k twice over — or when no line has been measured
// yet (the household's median line is 14 Mbit/s).
//
// THE LINE is read from the player's own buffer (the real buffered position,
// round 3): while a source fills its buffer, the buffered edge moves at the
// line's rate divided by the film's. Edge growth per second × the film's
// rate (its size / its length) = the line, in kbit/s. A source whose buffer
// was already full by its first progress event is a fast line: a lower bound
// is kept (what was buffered, against the time since the source was handed
// over).
//
// PURE: Player.tsx feeds it progress events; the logic tests drive it.

export const SURROUND_EXTRA_KBPS = 288;
/** A film's rate when it is not known (kbit/s): a typical 1080p file. */
export const UNKNOWN_FILM_KBPS = 5000;
/** The buffer the player fills to before it pauses loading (BUFFER_CONFIG.minBufferMs, s), less a margin. */
export const FULL_AHEAD_S = 45;
/** A measurement window: at least this long (s), at most this long. */
export const MIN_SPAN_S = 3;
export const MAX_SPAN_S = 20;

/** Is there room for 5.1 on this line? `lineKbps` null = never measured. */
export const roomForSurround = (lineKbps: number | null, filmKbps: number | null): boolean => {
  if (lineKbps == null || !isFinite(lineKbps)) return true;
  const film = filmKbps && filmKbps > 0 ? filmKbps : UNKNOWN_FILM_KBPS;
  return lineKbps >= 2 * (film + SURROUND_EXTRA_KBPS);
};

/** A film's average rate (kbit/s) from its file size and length; 0 = unknown. */
export const filmKbpsOf = (it: {sizeBytes?: number | null; duration?: number | null} | null | undefined): number =>
  it && it.sizeBytes && it.sizeBytes > 0 && it.duration && it.duration > 0 ? (it.sizeBytes * 8) / 1000 / it.duration : 0;

/** One source's fill being watched. */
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
      const rate = i.edge / ((i.now - i.armedAt) / 1000);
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
