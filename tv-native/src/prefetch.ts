// Warm what the viewer is about to need, quietly (the site's prefetch.js).
//
//  • After Home paints, what the other sections open with — the first posters
//    of Movies and Shows, the genre lists, My List — so a nav press lands on a
//    page that is already here.
//  • A section the rail's focus rests on has its first pictures decoded, what
//    may have changed since read again, and then its page made (pageAhead.ts).
//  • A card that holds focus for a moment gets its title's page read, with its
//    picture, and then made (pageAhead.ts): OK finds it there, filled.
//
// Both wait for the remote to be at rest (settle.ts): a section's read starts
// only when focus has stopped moving, and a card's only after focus has held
// still on it — ANY focus move withdraws it, also one to something that is
// not a card (a hero button, the rail), which used to leave the card just
// left to be read anyway. (The answers are a few KB each; parsing one is far
// under a millisecond, so an answer that lands after the viewer has moved on
// costs nothing that shows.)
//
// Everything goes through api.ts's memo, so nothing here can make a screen
// show something different from what it would have fetched itself, and a
// warm that is never used costs one small request on an idle connection.
import {AppState} from 'react-native';
import {api, HeroItem} from './api';
import {artFirst} from './artPrefetch';
import {heroArt, logoArt, prefetchable} from './cardArt';
import {imdbOf, libraryIdOf} from './leadWords';
import {onListChanged} from './myList';
import type {NavSection} from './navSection';
import {registerProfileCache} from './profileScope';
import {isHeld, onLibraryNews} from './realtime';
import {onMove, SETTLE_MS, whenSettled} from './settle';
import {warmStart} from './playback/ahead';
import {refreshTuning} from './playback/tuning';
import {warmBrowse} from './useBrowse';
import {choiceAhead} from './useChoice';
import {listReady, warmMyList} from './useMyList';

let profileId: string | null = null;
export const setPrefetchProfile = (id: string | null) => {
  profileId = id;
  if (id) refreshTuning(); // (the first start of the evening knows it too)
};

// The posters a section's first screen shows.
const FIRST_SCREEN = 14;
const firstPictures = (items: HeroItem[] | null) => artFirst((items || []).slice(0, FIRST_SCREEN).map(i => prefetchable(i)));

// The rail's focus rests on a section: this long, then what it opens with is read.
const RAIL_DWELL_MS = 60;
// …and this long, then its page is made (not on the way through the menu, a press every 200-280 ms: a page is
// 150 ms of work, and the next name waits for it), or as soon as OK goes down on it. `there`: it has something to
// show, from the last time or from this read.
type Resting = {make: () => void; there: boolean; now: boolean; again: () => void; stop: (() => void)[]};
let resting: Resting | null = null;
const makePage = () => {
  if (resting?.now && resting.there) resting.make();
};
/** OK goes down on it: its page is made while the key is on its way up. */
export const pressSection = () => {
  if (resting) resting.now = true;
  makePage();
};
/** The menu is closed: nothing more is made for it. */
export const leaveSections = () => {
  resting?.stop.forEach(stop => stop());
  resting = null;
};
export const warmSection = <K extends NavSection | 'profile' | 'wrapped'>(key: K, page?: (key: K) => void) => {
  leaveSections();
  const me: Resting = {make: () => page?.(key), there: key === 'list' && listReady(), now: false, again: () => warmSection(key, page), stop: []};
  resting = me;
  const has = (there: unknown) => {
    me.there = me.there || !!there;
    if (resting === me) makePage();
  };
  const read = () => {
    if (!profileId) return;
    if (key === 'ai') return void choiceAhead(profileId).then(has, () => {});
    const items =
      key === 'movies' ? warmBrowse('movie')
      : key === 'shows' ? warmBrowse('show')
      : key === 'list' ? warmMyList(profileId)
      : key === 'search' ? api.popular(profileId).then(r => r.items || [])
      : null;
    items?.then(got => {
      firstPictures(got);
      has(key === 'list' ? listReady() : got?.length); // (an empty list has a page too)
    }).catch(() => {});
  };
  me.stop = [whenSettled(read, RAIL_DWELL_MS), whenSettled(pressSection, SETTLE_MS)];
};
// (what was made ahead is thrown away then, pageAhead.ts: made anew, if the menu still rests on it)
const anew = () => resting?.again();
onLibraryNews(anew);
AppState.addEventListener('change', s => s === 'active' && anew());
// The list was changed on a title's page: read again now, and My List opens with it.
let changed: (() => void) | null = null;
onListChanged(() => {
  changed?.();
  if (warmedSections) changed = whenSettled(() => void (profileId && warmMyList(profileId).catch(() => {})));
});

let idleTimer: ReturnType<typeof setTimeout> | null = null;
let idleRest: (() => void) | null = null;
let warmedSections = false;
const FILM_ON_MS = 5000;
export const warmSections = () => {
  if (warmedSections || !profileId) return;
  warmedSections = true;
  // Well after Home's own paint, one at a time — never in front of a keypress.
  const steps: (() => Promise<unknown>)[] = [
    () => warmBrowse('movie').then(firstPictures),
    () => api.catalogGenres('movie'),
    () => warmBrowse('show').then(firstPictures),
    () => api.catalogGenres('show'),
    () => (profileId ? warmMyList(profileId) : Promise.resolve()),
    // the player's start-up tuning, so the first film of the evening has it
    () => Promise.resolve(refreshTuning()),
  ];
  let i = 0;
  const next = () => {
    idleRest = null;
    if (i >= steps.length) return;
    // (a film started meanwhile has the line and the processor to itself; they go on after it)
    if (isHeld()) {
      idleTimer = setTimeout(rested, FILM_ON_MS);
      return;
    }
    const step = steps[i++];
    let here = true;
    idleRest = () => void (here = false); // (the person left while it was read)
    step().catch(() => {}).finally(() => {
      if (here) idleTimer = setTimeout(rested, 700);
    });
  };
  // each read STARTS at rest: the gap has passed AND focus is not moving
  // (a big library's list is work to read: never mid-run)
  const rested = () => {
    idleTimer = null;
    idleRest = whenSettled(next);
  };
  idleTimer = setTimeout(rested, 2500);
};

// A card held under focus this long: what its title's page opens with is read.
export const DWELL_MS = 300;
// …and this long after that, its page is made.
const CARD_PAGE_MS = 180;
let dwell: (() => void) | null = null;
// Focus moved: the card it left is not warmed. (A card's own handler runs
// after this — Focusable notes the move, then reports the focus — and asks
// again for the card it landed on.)
let onCard: HeroItem | null = null;
onMove(() => {
  dwell?.();
  dwell = onCard = null;
});
const STATE_NEW_MS = 15000;
/** What a press on it needs, read into api.ts's memo: its page's reads, or the start of its film. */
const read = (item: HeroItem): Promise<unknown> => {
  const kind = item.type === 'show' ? 'series' : 'movie';
  const reads: Promise<unknown>[] = [];
  if (item.imdbId) reads.push(api.discoverMeta(kind, item.imdbId));
  const id = libraryIdOf(item);
  // (an episode, and a film to go on with, start right from their card)
  const plays = item.type ? item.type === 'movie' && !!item.progress : !!item.showId;
  if (id && plays && profileId) {
    warmStart(id, profileId, item.progress);
    // (the player asks where it was left, unless that has just been read)
    if (!api.stateIfFresh(profileId, STATE_NEW_MS)) api.state(profileId).catch(() => {});
  } else if (id) reads.push(api.item(id, profileId || undefined));
  return Promise.all(reads);
};
/** The same at once: a finger is on it. */
export const warmTouch = (item: HeroItem) => {
  read(item).catch(() => {});
};
/** `page` makes the title's page (openItem.ts pageOf), where a press on the card opens it. */
export const warmItem = (item: HeroItem | null, page?: (item: HeroItem) => void) => {
  dwell?.();
  dwell = null;
  onCard = item;
  if (!item) return;
  dwell = whenSettled(() => {
    dwell = null;
    // (its page opens with this picture and this name)
    artFirst([heroArt(item), logoArt(imdbOf(item))]);
    const make = () => {
      if (page && onCard === item) dwell = whenSettled(() => page(item), CARD_PAGE_MS);
    };
    // (made of what was read: one that could not be is not made)
    read(item).then(make, () => {});
  }, DWELL_MS);
};

export const stopPrefetch = () => {
  if (idleTimer) clearTimeout(idleTimer);
  idleRest?.();
  dwell?.();
  changed?.();
  leaveSections();
  idleTimer = idleRest = dwell = changed = resting = onCard = null;
};

// A profile is left: nothing is warmed for it any more — and the next one
// gets its own warm-up (`warmedSections` used to stay true for the whole run,
// so only the first profile of a run ever had its sections warmed).
registerProfileCache('prefetch', () => {
  stopPrefetch();
  warmedSections = false;
  profileId = null;
});
