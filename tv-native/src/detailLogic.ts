// The title page's pure helpers, shared by the TV and the phone: how a resolution and an air date read, and
// how a library title is matched to its IMDb id and a catalogue title to a library copy.
import {api} from './api';
import {airDay} from './when';

/** Which of the site's three states an episode is in (ui.js resolveAirStates). */
export type Air = 'aired' | 'upcoming' | 'tba';
// By width OR height (the site's resTier): a 2.40:1 film is 1920x800, and by
// height alone it read as 720p — which is why nearly every film said 720p.
export const resBadge = (height?: number, width?: number) => {
  if (!height) return null;
  const w = width || 0;
  if (w >= 3200 || height >= 2000) return '4K';
  if (w >= 1600 || height >= 1000) return 'HD';
  if (w >= 1100 || height >= 700) return '720p';
  return 'SD';
};
// Cinemeta hands back HTML-escaped text — "Josh O&apos;Connor" rendered
// literally on the page. A browser decodes entities for free when it sets
// textContent; RN's <Text> does not, so the five that actually occur are decoded
// here. (A general decoder would be a parser for a problem this isn't.)
export const unescapeHtml = (t?: string) => (t && t.includes('&') ? decoded(t) : t || '');
const decoded = (t: string) =>
  t
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');

// Resolve a library title to its IMDb id, RETRYING WITHOUT THE YEAR.
//
// The year is a disambiguator, and when it disagrees with the catalogue's it
// excludes the only right answer instead of narrowing the field. Measured on the
// live server: `Disclosure Day` resolves to tt15047880 with no year and to
// nothing at all with &year=2020 — which is why Sources came up empty for it.
export const resolveImdb = async (
  kind: 'movie' | 'show',
  title: string,
  year?: number,
): Promise<string | null> => {
  try {
    if (year) {
      const withYear = await api.imdbFor(kind, title, year);
      if (withYear.imdbId) return withYear.imdbId;
    }
    const plain = await api.imdbFor(kind, title);
    return plain.imdbId || null;
  } catch {
    return null;
  }
};

// Find a library item for a STREAMED title — PURE. By its IMDb id, then the exact normalized title, then
// a prefix match with the year agreeing: folder names carry extra words, and a
// copy of Avatar (2009) sitting in a folder called "Avatar Movie" is still your
// copy. This is what lets a Discover card's page say "Play" instead of sending
// you to stream a film the server already holds on disk.
// (letters of every script: of a Hebrew name nothing was left, or only the number in it)
export const libNorm = (s?: string) => (s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
type InLibrary = {title: string; year?: number; type?: string; imdbId?: string | null};
// (a library's names are put in this shape once, not for every page)
const names = new WeakMap<object, string[]>();
const namesOf = (pool: InLibrary[]): string[] => {
  let all = names.get(pool);
  if (!all) names.set(pool, (all = pool.map(i => libNorm(i.title))));
  return all;
};
export const libMatch = <T extends InLibrary>(pool: T[], title: string, year?: number | null, imdbId?: string | null): T | null => {
  const own = imdbId && pool.find(i => i.imdbId === imdbId);
  if (own) return own;
  const want = libNorm(title);
  if (!want) return null;
  const have = namesOf(pool);
  // Another title of the same name: Dune of 1984 is not the Dune that is here. (A show's year in the
  // library may be a season's.)
  const other = (i: T) =>
    (!!imdbId && !!i.imdbId && i.imdbId !== imdbId) || (i.type !== 'show' && !!year && !!i.year && Math.abs(i.year - year) > 1);
  const exact = pool.find((i, n) => have[n] === want && !other(i));
  if (exact) return exact;
  return (
    pool.find((i, n) => {
      // STRICTER than the site's version, deliberately: on the site a wrong
      // prefix match only mislabels a button, but here it decides what the hero
      // Play button and the sources redirect actually PLAY. So the fuzzy branch
      // requires both years present and agreeing — "alien" must not bind to an
      // unyeared "Alien Resurrection" folder. A library folder without a year
      // can still exact-match above; it just doesn't get the fuzzy benefit.
      if (!year || !i.year || Math.abs(i.year - year) > 1 || other(i)) return false;
      if (Math.min(have[n].length, want.length) < 4) return false;
      return have[n].startsWith(want) || want.startsWith(have[n]);
    }) || null
  );
};
// With the socket open, the jobs list is still read this often while a card
// shows a job — the net under a missed download_update.
export const SLOW_READ_MS = 10000;
// ui.js fmtAirDate, ported — by hand rather than toLocaleDateString, so it does
// not depend on the TV's Intl data. Same-year dates drop the year.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const airTime = (released?: string | null) => (released ? Date.parse(released) : NaN);
export const fmtAirDate = (released?: string | null) => {
  if (!released || !Number.isFinite(airTime(released))) return '';
  const d = airDay(released);
  const year = d.getFullYear() === new Date().getFullYear() ? '' : ` ${d.getFullYear()}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${year}`;
};
// ui.js resolveAirStates, ported. Cinemeta lists episodes as soon as they are
// ANNOUNCED: a dated future episode is "upcoming", and a date-less one past the
// last dated episode of its season is "tba". A date-less episode in a season
// with no dates at all is simply aired — old shows carry no dates anywhere.
export const resolveAirStates = (eps: {episode: number; released?: string | null; local?: boolean}[]) => {
  const now = Date.now();
  let lastDated: number | null = null;
  for (const ep of eps) {
    if (Number.isFinite(airTime(ep.released))) lastDated = Math.max(lastDated ?? -Infinity, ep.episode || 0);
  }
  return eps.map((ep): Air => {
    if (ep.local) return 'aired';
    const t = airTime(ep.released);
    if (Number.isFinite(t)) return t > now ? 'upcoming' : 'aired';
    if (lastDated === null) return 'aired';
    return (ep.episode || 0) > lastDated ? 'tba' : 'aired';
  });
};
