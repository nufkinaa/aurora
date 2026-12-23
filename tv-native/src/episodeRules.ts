// The small rules about a show's episodes that the website and the TV must
// agree on. PURE — no imports (the logic tests run it as it is). Each rule
// names the website's lines it mirrors; change one side, change the other.

/** Position past which a title "resumes" rather than "plays" (both clients,
 *  everywhere: the film's Resume, the show's Continue, the player's resume). */
const RESUME_AFTER_SEC = 10;
/** …and how close to the end is "finished, start again" (player.js :1526). */
const RESUME_BEFORE_END_SEC = 20;
/** A little before where it was left, to hear the line one stopped in; left more than a day ago, far
 *  enough to find the way in (the website's stepBack, player/start.js). */
const DAY_MS = 24 * 3600 * 1000;
const stepBack = (saved: {position: number; updatedAt?: number}, now = Date.now()) =>
  Math.max(0, Math.floor(saved.position) - (saved.updatedAt && now - saved.updatedAt > DAY_MS ? 20 : 4));

/** Where to start, given the saved position (null: from the beginning). */
export const resumePoint = (
  saved: {position: number; finished?: boolean; updatedAt?: number} | null | undefined,
  duration: number | null | undefined,
): number | null => {
  if (!saved || saved.finished) return null;
  if (!(saved.position > RESUME_AFTER_SEC)) return null;
  if (duration && saved.position >= duration - RESUME_BEFORE_END_SEC) return null;
  return stepBack(saved);
};

/** The skip steps on repeated presses (player.js :59). The TV's last step was
 *  300 under a comment that said "ported verbatim". */
export const SKIP_STEPS = [10, 10, 10, 30, 60, 60, 120, 180];

/** The episodes of a season, each once. The library lists every file, so one that is here in two versions
 *  is there twice: the one named first in `first` (what plays, then what was chosen), else the best,
 *  which the server puts first (the title's page: title/data.ts). */
export const oneOfEach = <E extends {id: string; episode: number}>(files: E[], first: string[]): E[] => {
  const place = (e: E) => first.indexOf(e.id) + 1 || Infinity;
  const out = new Map<number, E>();
  for (const e of files) {
    const was = out.get(e.episode);
    if (!was || place(e) < place(was)) out.set(e.episode, e);
  }
  return [...out.values()];
};
