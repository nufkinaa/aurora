// Which app-wide sheet is up, and with what. The sheets themselves live in
// components/Overlays.tsx, mounted once above the navigator; screens only
// call open*(). One sheet at a time — a sheet over a sheet is never wanted.
import type * as React from 'react';
import {useEffect, useState} from 'react';
import type {HeroItem, XrayQuery} from './api';
import type {TitleLike} from './householdRecs';
import type {UpdateInfo} from './update';
import {registerProfileCache} from './profileScope';
import {trail} from './trail'; // [report trail]

type Overlay =
  | ({kind: 'peek'; item: HeroItem; onRemove?: (item: HeroItem) => void} & Peek)
  | {kind: 'report'; hint?: string}
  | {kind: 'join'}
  | {kind: 'childMode'} // Children mode's sheet (the phone app; the TV has its own page, screens/ChildMode.tsx)
  | {kind: 'update'; info: UpdateInfo}
  | {kind: 'updateReady'; info: UpdateInfo}
  | {kind: 'trailer'; ids: string[]; title: string; imdbId?: string | null; type: 'movie' | 'show'; year?: number | null}
  | {kind: 'actions'; title: string; sub?: string; body?: string; items: ActionItem[]}
  | ({kind: 'choose'} & Choose)
  | {kind: 'xray'; query: XrayQuery; title: string; onClose?: () => void}
  | {kind: 'replace'; libraryId: string; title: string; context?: Record<string, unknown>; onClose?: () => void}
  // [household] the person picker: who should see this title (components/RecommendSheet.tsx).
  // `imdbId`: the page's own IMDb id when the title carries none (Detail's lookups).
  | {kind: 'recommend'; title: TitleLike; imdbId?: string | null}
  | {kind: 'panel'; panel: React.ReactElement} // a page's own panel (a Sheet), drawn above everything
  | null;

export type Peek = {
  /** what onRemove is called there */
  removeLabel?: string;
  /** the title that carries the page: Play and Details stand beside the three dots; `listed`: My List does too */
  lead?: boolean;
  listed?: boolean;
  /** a suggestion: another one in its place, or never this one again */
  onAnother?: () => void;
  onDismiss?: () => void;
};

// One row of the actions sheet (an episode's long-press menu).
// (uiId: [analytics] which control the row is — "actions.pick" when absent)
export type ActionItem = {label: string; tag?: string; danger?: boolean; uiId?: string; onPress: () => void};

// One of several: a genre, an order, a person.
export type Choose = {title: string; sub?: string; options: {id: string; label: string; sub?: string; value?: string}[]; value: string; onPick: (id: string) => void};

let current: Overlay = null;
const subs = new Set<(o: Overlay) => void>();
const set = (o: Overlay) => {
  if (o) trail('sheet', {s: o.kind, on: true});
  else if (current) trail('sheet', {s: current.kind, on: false});
  current = o;
  for (const fn of subs) fn(o);
};

const openOverlay = (o: Exclude<Overlay, null>) => {
  if (current) return; // one at a time
  set(o);
};
export const closeOverlay = () => set(null);
// (a panel is about its person: it goes with them)
registerProfileCache('overlay', closeOverlay);
export const overlayOpen = () => current !== null;
/** Once: the panel that is up now, or is about to be, has gone. */
export const whenClosed = (then: () => void) => {
  const wait = (o: Overlay) => {
    if (o) return;
    subs.delete(wait);
    then();
  };
  subs.add(wait);
};

export const openPeek = (item: HeroItem, onRemove?: (item: HeroItem) => void, o?: Peek) =>
  openOverlay({kind: 'peek', item, onRemove, ...o});
export const openReport = (hint?: string) => openOverlay({kind: 'report', hint});
export const openJoinParty = () => openOverlay({kind: 'join'});
export const openChildMode = () => openOverlay({kind: 'childMode'});
// `ids` are the YouTube keys the page holds; the sheet asks the server first
// (Apple's trailer when there is one — trailers.ts), so the IMDb id matters.
export const openTrailer = (
  ids: string[],
  title: string,
  o: {imdbId?: string | null; type?: 'movie' | 'show' | 'series'; year?: number | null} = {},
) => {
  if (ids.length || o.imdbId)
    openOverlay({kind: 'trailer', ids, title, imdbId: o.imdbId, type: o.type === 'show' || o.type === 'series' ? 'show' : 'movie', year: o.year});
};
export const openUpdate = (info: UpdateInfo) => openOverlay({kind: 'update', info});
export const openUpdateReady = (info: UpdateInfo) => openOverlay({kind: 'updateReady', info});
export const openActions = (o: {title: string; sub?: string; body?: string; items: ActionItem[]}) => openOverlay({kind: 'actions', ...o});
export const openChoose = (o: Choose) => openOverlay({kind: 'choose', ...o});
export const openXray = (o: {query: XrayQuery; title: string; onClose?: () => void}) => openOverlay({kind: 'xray', ...o});
// "Problem with this copy? → Get another version" for one library copy (a
// film, or one episode) — components/ReplaceSheet.tsx.
export const openReplace = (o: {libraryId: string; title: string; context?: Record<string, unknown>; onClose?: () => void}) =>
  openOverlay({kind: 'replace', ...o});

export const openPanel = (panel: React.ReactElement) => openOverlay({kind: 'panel', panel});

// [household] "Recommend" — from the title page, the hold-OK sheet (which
// closes first: one sheet at a time) or the end of a film.
export const openRecommend = (title: TitleLike, imdbId?: string | null) => {
  if (current && current.kind === 'peek') set(null);
  openOverlay({kind: 'recommend', title, imdbId});
};

export const useOverlay = () => {
  const [o, setO] = useState<Overlay>(current);
  useEffect(() => {
    subs.add(setO);
    return () => {
      subs.delete(setO);
    };
  }, []);
  return o;
};
