// "Something wrong with this one?": where it is offered, what one can say, and which copy Aurora takes
// instead. Pure. The rules of who may are the server's (src/media/replace.js); the words are the website's.
import {isEarly} from './releaseWords';

/** The player's line for it. */
export const WORDS = {entry: 'Problem with this copy?', entrySub: 'Get another version'} as const;

/** What can be wrong. `id`: the server's (badreleases.js). */
export const WRONG = [
  {id: 'picture', label: 'The picture is bad'},
  {id: 'sound', label: 'The sound is bad'},
  {id: 'burned', label: 'Subtitles are part of the picture'},
  {id: 'language', label: "It's in the wrong language"},
  {id: 'other', label: "It stops or won't play"},
];

/** What the admin reads when there is no better copy and the person tells them. */
export const copyReport = (label?: string | null): string => `Problem with this copy: ${label || 'something else'}`;

type Ended = {mine?: boolean; status?: string; title?: string | null; canceledBy?: string | null; replaces?: unknown};
/** Another copy that ended without the person: it failed, or the admin took it back. */
export const replaceEndedToast = (j: Ended, admin = 'the admin'): string | null => {
  if (!j.replaces || !j.mine) return null;
  const name = j.title || 'That title';
  if (j.status === 'error') return `${name}: the other copy didn't come through. Yours stays.`;
  if (j.status === 'declined') return `${name}: ${admin} said no to another copy. Yours stays.`;
  if (j.status === 'canceled' && j.canceledBy === 'admin') return `${name}: ${admin} stopped the other copy. Yours stays.`;
  return null;
};

/** Only on a copy that is in the library, for a grown-up, on a server that can fetch. */
export const replaceOffered = (o: {libraryId?: string | null; isTorrent?: boolean; kids?: {maxAge?: number} | boolean | null; torrentsOff?: boolean}): boolean =>
  !!o.libraryId && !o.isTorrent && !String(o.libraryId).startsWith('torrent|') && !o.kids && !o.torrentsOff;

/** Finished, and waiting for the old copy to be free. */
export const replaceJobLine = (j: {status?: string; replaceWait?: boolean | null}): string | null =>
  j.replaceWait && !['done', 'error', 'declined', 'canceled', 'removed'].includes(j.status || '') ? 'Ready. It takes over when nobody is watching the old one.' : null;

type Other = {
  recommended?: boolean | null;
  cam?: boolean | null;
  prerelease?: string | null;
  hardsub?: boolean | null;
  dubbed?: boolean | null;
  voiceOver?: boolean | null;
  langFit?: string | null;
  badHere?: unknown;
  tried?: unknown;
};
/** The copy Aurora takes instead by itself: the server's first choice, then its order. */
export const bestOther = <S extends Other>(streams: S[], reason: string): S | null => {
  const fits = (s: S) => !isEarly(s) && !s.badHere && !s.tried && !s.dubbed && !s.voiceOver && s.langFit !== 'other' && !(reason === 'burned' && s.hardsub);
  return streams.find(s => s.recommended && fits(s)) || streams.find(fits) || null;
};
