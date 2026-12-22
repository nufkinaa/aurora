// Where the film is and where the player is are two clocks. For the file itself they are one. A job made
// by the server starts somewhere: an encode exactly where it was asked to, but a repackaged copy keeps
// the file's own times and can only begin at the keyframe before that, and its answer says where
// (X-Aurora-Base). Taking the asked place for it puts the resume point and the subtitles seconds off.

export type Clock = {base: number; offset: number};

/** What the playlist's answer says about its beginning; null when it says nothing. */
export const clockFromHeaders = (get: (name: string) => string | null | undefined): Clock | null => {
  let base = NaN;
  let offset = NaN;
  try {
    base = parseFloat(String(get('X-Aurora-Base') ?? ''));
    offset = parseFloat(String(get('X-Aurora-Offset') ?? ''));
  } catch {
    return null;
  }
  if (!Number.isFinite(base) || base < 0) return null;
  return {base, offset: Number.isFinite(offset) && offset > 0 ? offset : 0};
};

/** A beginning further back than this is no keyframe of this job (a server that did not keep the times
 *  answers about 0): the asked place is the safer clock then. */
export const MAX_GOP_SEC = 60;

/** Content time at media position 0 for a job at `ss` with codec `v`. */
export const clockBaseFor = (ss: number, v: string, clock: Clock | null | undefined): number => {
  const s = Math.max(0, Math.floor(ss || 0));
  if (v !== 'copy' || s <= 0 || !clock) return s;
  const b = clock.base;
  if (!Number.isFinite(b) || b > s + 1 || b < s - MAX_GOP_SEC) return s;
  return b;
};

/** media → content */
export const toContent = (clockBase: number, mediaSec: number): number => clockBase + (Number.isFinite(mediaSec) ? mediaSec : 0);
/** content → media (what seek() takes) */
export const toMedia = (clockBase: number, contentSec: number): number => Math.max(0, contentSec - clockBase);
