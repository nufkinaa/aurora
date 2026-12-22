// "Pick a few you loved": which posters stand on the page, and somebody new's one stop before Home. The
// website's twin is public/js/screens/taste.js.
export const MANY = 12;
export type TasteCard = {
  imdbId: string;
  id?: string;
  type: 'movie' | 'show';
  title: string;
  year?: number | null;
  poster?: string | null;
  genres?: string[];
  line?: string;
};
export type Verdict = 'love' | 'nope' | 'skip';
export type Said = {id?: string; imdbId?: string; title: string; poster?: string | null; cover?: string | null};
export const saidKey = (t: Said) => t.imdbId || t.id || t.title;

/** The twelve after "Show me others": the loved ones stay where they are, unless they have filled the page. */
export const dealTwelve = <T extends Said>(now: T[], fresh: T[], loved: (t: T) => boolean): T[] => {
  if (now.filter(t => !loved(t)).length < 6) return fresh.slice(0, MANY);
  const left = [...fresh];
  return now.map(t => (loved(t) || !left.length ? t : left.shift()!));
};
