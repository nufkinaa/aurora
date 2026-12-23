// Aurora on the TV's own home screen (HomeScreenModule.kt): the launcher's
// "Continue watching" row carries what this profile stopped in the middle of,
// and a row of Aurora's own carries its recommendations. Each entry is a link
// back into the app — `aurora://open?a=play|detail&d=<the item, as JSON>` —
// which Home hears (useHomeScreenLinks) and opens.
//
// The item rides in the link itself, whole: a part-watched stream cannot be
// rebuilt from its id (openItem.ts), and a link that needed the server to
// say what it meant would be a spinner where a film should be.
import {isPhone} from './formFactor';
import {useEffect} from 'react';
import {Linking, NativeModules} from 'react-native';
import {api, assetUrl, getBaseUrl, getSession, getToken, HeroItem, HomeRow, MyDownload} from './api';
import {lyingPictures} from './cardArt';
import {registerProfileCache} from './profileScope';
import {isOpen} from './realtime';

type Native = {
  setWatchNext: (items: object[], base: string | null, session: string | null) => Promise<number>;
  setChannel: (name: string, items: object[], base: string | null, session: string | null) => Promise<number>;
  clear: () => Promise<boolean>;
  // 5.1.20+: who the background refresh job asks the server as, and a way to
  // run that job's work on demand. Optional — an older native build has neither.
  configure?: (base: string | null, session: string | null, profileId: string | null, profileToken: string | null) => Promise<boolean>;
  refreshNow?: () => Promise<string>;
  // 5.1.28+: "ready to watch" notifications (DownloadNotices.kt).
  announceDownload?: (jobJson: string, base: string | null, session: string | null) => Promise<boolean>;
  setDownloadNotices?: (on: boolean) => Promise<boolean>;
  askNotificationPermission?: (force: boolean) => Promise<boolean>;
};
const native = NativeModules.AuroraHomeScreen as Native | undefined;

const MAX_NEXT = 8;
const MAX_CHANNEL = 20;
// "New: …" entries: downloads that landed in the last week (HomeScreenRows MAX_NEW / NEW_MS)
const MAX_NEW = 6;
const NEW_MS = 7 * 24 * 60 * 60 * 1000;

// Only what opening the title needs — a link is not the place for a synopsis.
const KEEP: (keyof HeroItem)[] = [
  'id', 'type', 'title', 'year', 'cover', 'poster', 'backdrop', 'imdbId', 'inLibrary', 'source',
  'showId', 'showTitle', 'season', 'episode', 'progress', 'videoUrl', 'transcodeBase', 'infoHash', 'transcodeV', 'quality',
];
const slim = (item: HeroItem) => {
  const out: Record<string, unknown> = {};
  for (const k of KEEP) if (item[k] != null) out[k] = item[k];
  return out;
};
const linkFor = (action: 'play' | 'detail', item: HeroItem) =>
  `aurora://open?a=${action}&d=${encodeURIComponent(JSON.stringify(slim(item)))}`;

// (`away`: the next one of a series, not here yet. Its card is the show's, with the episode's name beside it.)
const isEpisode = (i: HeroItem) => !!i.showId && (i.type !== 'show' || !!i.away);
const episodeName = (i: HeroItem): string | null => {
  const name = i.away ? i.episodeTitle : i.title;
  return isEpisode(i) && name && !/^Episode \d+$/.test(name) ? name : null;
};

// A resume entry's picture is the app's own Continue Watching card's, but what the title itself has comes
// first: the launcher has no second choice when the catalogue knows no picture. An episode from /api/home
// often carries none at all: a frame of it then, as its entry had when it had just landed.
const resumeArt = (i: HeroItem): string | null => i.backdrop || lyingPictures(i)[0] || (i.showId ? `/img/still/${encodeURIComponent(i.id)}` : null);

let lastNext = '';
let lastChannel = '';
let lastConfig = '';
// What the row was last built from, so a download landing can rebuild it
// without waiting for Home to fetch again.
let lastRows: HomeRow[] | null = null;
let lastProfile: string | null = null;
// Every download of the household, up to 200, and when they were read. Too much to read at each return to Home;
// in between the socket says what landed, was opened or went (SessionWiring.tsx), as long as it is open.
const NO_JOBS = {all: [] as MyDownload[], at: 0};
let lastJobs = NO_JOBS;
const JOBS_MS = 10 * 60 * 1000;

// ---- a landed download → what opens it. THE SAME RULES AS HomeScreenRows.landedItem (Kotlin). ----
const isLandedEpisode = (j: MyDownload) => j.type === 'show' && j.season != null && j.episode != null;
const landedName = (j: MyDownload) => {
  const t = j.title || j.label || 'A download';
  return isLandedEpisode(j) ? `${t} S${j.season} E${j.episode}` : t;
};
const landedEpisodeTitle = (j: MyDownload) =>
  isLandedEpisode(j) && j.epTitle && !/^Episode \d+$/.test(j.epTitle) ? j.epTitle : null;
// An episode opens straight in the player (openItem's episode case: no type,
// a showId); a film too (Home's openFromLauncher, action "play").
const landedItem = (j: MyDownload): HeroItem | null => {
  if (!j.libraryId) return null;
  const item: Record<string, unknown> = {id: j.libraryId};
  if (isLandedEpisode(j)) {
    item.title = j.epTitle || `Episode ${j.episode}`;
    if (j.poster) item.cover = j.poster;
    if (j.imdbId) item.imdbId = j.imdbId;
    item.inLibrary = true;
    if (j.showId) item.showId = j.showId;
    item.showTitle = j.title || '';
    item.season = j.season;
    item.episode = j.episode;
  } else {
    item.type = 'movie';
    item.title = j.title || j.label || '';
    if (j.poster) item.cover = j.poster;
    if (j.imdbId) item.imdbId = j.imdbId;
    item.inLibrary = true;
  }
  return item as unknown as HeroItem;
};
const doneMs = (j: MyDownload) => {
  const t = j.doneAt ? Date.parse(j.doneAt) : NaN;
  return Number.isFinite(t) ? t : 0;
};
// This profile's finished, unopened downloads of the last week, newest first.
// "This profile's" = the server's `mine`: what it asked for, and what its
// follows / smart downloads fetched (both are filed under the follower).
const landedEntries = (jobs: MyDownload[], skip: Set<string>) => {
  const now = Date.now();
  return jobs
    .filter(j => j.status === 'done' && j.mine && !j.seenAt && j.libraryId && !skip.has(j.libraryId))
    .filter(j => doneMs(j) > 0 && now - doneMs(j) <= NEW_MS)
    .sort((a, b) => doneMs(b) - doneMs(a))
    .slice(0, MAX_NEW)
    .map(j => {
      const item = landedItem(j)!;
      const ep = isLandedEpisode(j);
      const epTitle = landedEpisodeTitle(j);
      const wide = ep || !j.poster;
      return {
        id: `new-${j.id || j.libraryId}`,
        kind: ep ? 'show' : 'movie',
        title: `New: ${landedName(j)}` + (epTitle ? ` — ${epTitle}` : ''),
        description: 'Just downloaded — ready to watch',
        // an episode's own frame (wide); a film's poster when it has one
        art: assetUrl(wide ? `/img/still/${encodeURIComponent(j.libraryId!)}` : j.poster) || null,
        shape: wide ? 'wide' : 'poster',
        position: 0,
        duration: 0,
        link: linkFor('play', item),
      };
    });
};

// The rows are also refreshed natively every few hours while the app is closed
// (HomeScreenJob.kt). That job has no JS to ask, so the app tells the native
// side who it is — the same four things request() in api.ts works from: the
// server's address, the session (X-Session), the profile, and its unlock token
// (X-Profile-Token) when it has one. They are kept in the app's private
// storage and wiped by clearHomeScreen(). Only sent when one of them changed.
//
// THE MAPPING BELOW IS WRITTEN TWICE: here, and in Kotlin
// (HomeScreenRows.entriesFromHome) for that job. Change one, change the other
// — the link format and KEEP above all.
const configure = (profileId: string) => {
  if (!native?.configure) return;
  const cfg = [getBaseUrl() || null, getSession() || null, profileId, getToken() || null];
  const sig = JSON.stringify(cfg);
  if (sig === lastConfig) return;
  lastConfig = sig;
  native
    .configure(cfg[0], cfg[1], cfg[2], cfg[3])
    .then(ok => console.log('[homescreen] background refresh configured:', ok))
    .catch(() => {
      lastConfig = '';
    });
};

/** Publish this profile's rows to the launcher. Cheap to call: it only writes
 *  when a list has actually changed. */
export function syncHomeScreen(rows: HomeRow[] | undefined, profileId?: string) {
  if (!native || !rows) {
    if (!native) console.log('[homescreen] no native module');
    return;
  }
  if (profileId) configure(profileId); // (the background job also says what is ready to watch: a phone needs that half)
  if (isPhone()) return; // a phone's launcher has no rows for us
  const cont = (rows.find(r => r.id === 'continue')?.items || []).slice(0, MAX_NEXT);
  const next = cont.map(i => ({
    id: i.id,
    title: isEpisode(i) ? i.showTitle || i.title : i.title,
    episodeTitle: episodeName(i),
    season: isEpisode(i) ? i.season ?? null : null,
    episode: isEpisode(i) ? i.episode ?? null : null,
    art: assetUrl(i.backdrop || i.cover || i.poster || resumeArt(i)) || null,
    position: i.progress?.position || 0,
    duration: i.progress?.duration || 0,
    link: linkFor('play', i),
  }));
  // (the picture and the name too: a download gets both after its first evening)
  const sigNext = JSON.stringify(next.map(n => [n.id, Math.round(n.position / 30), n.title, n.episodeTitle, n.art]));
  if (sigNext !== lastNext) {
    lastNext = sigNext;
    native
      .setWatchNext(next, getBaseUrl() || null, getSession() || null)
      .then(n => console.log('[homescreen] continue watching:', n, 'of', next.length))
      .catch(e => {
        lastNext = '';
        console.log('[homescreen] continue watching failed:', (e as Error)?.message);
      });
  }

  // another profile's downloads never stand in for this one's
  if (profileId && profileId !== lastProfile) lastJobs = NO_JOBS;
  lastRows = rows;
  lastProfile = profileId || lastProfile;
  // The row waits for this profile's downloads (its "New: …" entries); if they
  // cannot be read, the last list known stands in.
  const pid = lastProfile;
  if (!pid) return writeChannel(rows, cont);
  if (isOpen() && Date.now() - lastJobs.at < JOBS_MS) return writeChannel(rows, cont);
  api
    .myDownloads(pid)
    .then(jobs => {
      if (Array.isArray(jobs) && lastProfile === pid) lastJobs = {all: jobs, at: Date.now()};
    })
    .catch(() => {})
    .then(() => {
      if (lastRows === rows) writeChannel(rows, cont);
    });
}

function writeChannel(rows: HomeRow[], cont: HeroItem[]) {
  if (!native) return;
  // Aurora's own row. Measured on the Mi TV (Google TV home, 2026-10-08): the
  // launcher shows this row, with pictures, but keeps its own "Continue
  // watching" for partner apps — so what the viewer is part-way through leads
  // the row here, with its progress, and the recommendations follow. The
  // launcher draws wide tiles, so wide art is asked for first.
  const rec = rows.find(r => r.id === 'recommended') || rows.find(r => /recommend|for you/i.test(r.title));
  const resume = cont.map(i => ({
    id: `resume-${i.id}`,
    kind: isEpisode(i) ? 'show' : i.type === 'show' ? 'show' : 'movie',
    title: isEpisode(i) ? `${i.showTitle || i.title} · S${i.season} E${i.episode}` : i.title,
    description: episodeName(i) || 'Continue watching',
    art: assetUrl(resumeArt(i)) || null,
    shape: 'wide',
    position: i.progress?.position || 0,
    duration: i.progress?.duration || 0,
    link: linkFor('play', i),
  }));
  const picks = (rec?.items || []).slice(0, MAX_CHANNEL).map(i => ({
    id: i.imdbId || i.id,
    kind: i.type === 'show' ? 'show' : 'movie',
    title: i.title,
    description: i.synopsis || null,
    art: assetUrl(i.backdrop || i.cover || i.poster) || null,
    shape: i.backdrop ? 'wide' : 'poster',
    position: 0,
    duration: 0,
    link: linkFor('detail', i),
  }));
  // what the viewer is part-way through, then what just landed, then picks
  const landed = landedEntries(lastJobs.all, new Set(cont.map(i => i.id)));
  const row = [...resume, ...landed, ...picks];
  // what is read and seen too: an entry learns its episode's name, or gets its picture, after indexing
  const sigChannel = JSON.stringify(row.map(p => [p.id, Math.round(p.position / 30), p.title, p.description, p.art]));
  // (an empty one too: the film that was finished, or the titles of before Children mode, would stay there)
  if (sigChannel !== lastChannel) {
    lastChannel = sigChannel;
    native
      .setChannel('Aurora', row, getBaseUrl() || null, getSession() || null)
      .then(n => console.log('[homescreen] row:', n, 'of', row.length))
      .catch(e => {
        lastChannel = '';
        console.log('[homescreen] row failed:', (e as Error)?.message);
      });
  }
}

/**
 * The socket said a download is done (SessionWiring.tsx): the row is rebuilt
 * with it, and — when it is this profile's and new — the TV posts "… is ready
 * to watch". Which downloads get a notification, and the record of which
 * already did, is the native side's (DownloadNotices.kt), shared with the
 * background job so nothing is announced twice.
 */
export function onDownloadLanded(job: MyDownload) {
  if (!job || job.status !== 'done') return;
  if (noticesOn && job.mine && job.libraryId && native?.announceDownload) {
    native
      .announceDownload(JSON.stringify(job), getBaseUrl() || null, getSession() || null)
      .then(ok => ok && console.log('[homescreen] announced:', landedName(job)))
      .catch(() => {});
  }
  if (!lastRows) return;
  const {all} = lastJobs;
  known(all.some(j => j.id === job.id) ? all.map(j => (j.id === job.id ? job : j)) : [job, ...all]);
}
const known = (all: MyDownload[]) => {
  lastJobs = {...lastJobs, all};
  if (lastRows) writeChannel(lastRows, (lastRows.find(r => r.id === 'continue')?.items || []).slice(0, MAX_NEXT));
};
/** …and that this one is gone: its file, or its line in the list. */
export function onDownloadGone(id: string) {
  const left = lastJobs.all.filter(j => j.id !== id);
  if (left.length < lastJobs.all.length) known(left);
}
/** Something may have changed that was not said: the socket only opened now, or the library changed (a landed film's
 *  file was deleted). The next return to Home reads the list. */
export const downloadsUnsure = () => {
  lastJobs = {...lastJobs, at: 0};
};

// The Settings switch "Tell me when a download lands" (storage.ts downloadNotices,
// this box's) AND the person's "Tell me when it's ready" (personPrefs.ts
// readyNotice, follows them): a TV / phone notification only with both on.
let deviceNotices = true;
let personNotices = true;
let noticesOn = true;
const applyNotices = () => {
  noticesOn = deviceNotices && personNotices;
  native?.setDownloadNotices?.(noticesOn).catch(() => {});
};
/** The Settings switch: kept here for the socket path, and mirrored natively for the background job. */
export const setDownloadNotices = (on: boolean) => {
  deviceNotices = on;
  applyNotices();
};
/** The person's "Tell me when it's ready" (SessionWiring.tsx, from personSync). */
export const setPersonReadyNotice = (on: boolean) => {
  if (personNotices === on) return;
  personNotices = on;
  applyNotices();
};

/** Android 13+: ask once (or again when `force`) to post notifications. Resolves whether they are allowed. */
export const askNotificationPermission = (force: boolean): Promise<boolean> =>
  native?.askNotificationPermission ? native.askNotificationPermission(force).catch(() => false) : Promise.resolve(false);

/** Somebody has just asked for a download: now the question has a reason. Android asks it once. */
export const askWithDownload = () => {
  if (noticesOn) askNotificationPermission(false);
};

/** A profile leaves this TV: its rows leave the launcher with it. */
export function clearHomeScreen() {
  lastNext = '';
  lastChannel = '';
  lastConfig = '';
  lastRows = null;
  lastProfile = null;
  lastJobs = NO_JOBS;
  // the person's "Tell me when it's ready" leaves with them (the next one's
  // arrives with their settings: SessionWiring.tsx)
  if (!personNotices) {
    personNotices = true;
    applyNotices();
  }
  // native clear() also forgets what configure() stored and cancels the job
  native?.clear().catch(() => {});
}
// (also part of what every profile change runs — profileScope.ts)
registerProfileCache('homeScreen', clearHomeScreen);

const parse = (url: string | null): {action: 'play' | 'detail'; item: HeroItem} | null => {
  if (!url || !url.startsWith('aurora://open')) return null;
  try {
    const q = url.split('?')[1] || '';
    const get = (k: string) => {
      const m = q.split('&').find(p => p.startsWith(`${k}=`));
      return m ? decodeURIComponent(m.slice(k.length + 1)) : null;
    };
    const d = get('d');
    if (!d) return null;
    const item = JSON.parse(d) as HeroItem;
    if (!item || typeof item.id !== 'string' || typeof item.title !== 'string') return null;
    return {action: get('a') === 'play' ? 'play' : 'detail', item};
  } catch {
    return null;
  }
};

// The link the app was opened with is opened once — not again when Home is
// mounted again in the same run (a profile switch). It used to be a flag for
// the whole PROCESS: Back from Home ends the Activity but keeps the process,
// so the next title picked in the launcher's Aurora row opened a new Activity
// with its link and Home ignored it — the app came up on Home, not on the
// title (Mi TV, 2026-10-18). Now once per RUN of the app's root (App.tsx
// noteAppRun: a new Activity mounts it again; a profile switch does not).
let appRun = 0;
/** App.tsx, once per mount of the root (before any screen mounts). */
export const noteAppRun = () => ++appRun;
type Heard = {last: string | null; run: number};
const launch: Heard = {last: null, run: 0};
/** This link is being opened: not a second time in this run by whoever keeps `st`. */
export const linkHeard = (url: string, st: Heard) => {
  st.last = url;
  st.run = appRun;
};
/** The link the app was opened with, when `st` has not had it in this run. (A link that arrives later takes its
 *  place, MainActivity.onNewIntent: one that came while the faces were up is there when Home comes.) */
export const linkToOpen = async (st: Heard): Promise<string | null> => {
  const u = await Linking.getInitialURL();
  return shouldOpenInitial(u, st, appRun) ? u : null;
};

/** PURE: is the link the app was opened with one to open now? Not the one
 *  this run already opened; any link in a new run. */
export const shouldOpenInitial = (url: string | null, st: {last: string | null; run: number}, run: number): boolean =>
  !!url && (url !== st.last || run !== st.run);

/** How long after Home's first frame the link the app was opened with is
 *  pushed. It was a fixed 600 ms from Home's mount ("a breath, so the
 *  navigator under Home is ready to take a push") — Home is itself a screen
 *  of that navigator, mounted, so it takes a push as soon as it has drawn
 *  once; the 600 ms was half a second of every start from the launcher's row
 *  (Mi TV, streaming round 2: launcher press to picture 4.4-4.7 s). */
export const LINK_OPEN_AFTER_FRAME_MS = 50;

/** Home listens for the launcher's links: the one the app was opened with
 *  (shouldOpenInitial), and any that arrive while it is already open.
 *  `warm` is told at once, before the push, so what the title's first
 *  screen asks for is already on its way (Home: the item, for the player). */
export function useHomeScreenLinks(
  open: (action: 'play' | 'detail', item: HeroItem) => void,
  warm?: (action: 'play' | 'detail', item: HeroItem) => void,
) {
  useEffect(() => {
    let on = true;
    {
      linkToOpen(launch)
        .then(u => {
          if (!u) return;
          linkHeard(u, launch);
          const p = parse(u);
          if (!on || !p) return;
          try {
            warm?.(p.action, p.item);
          } catch {}
          // after Home has drawn once (see LINK_OPEN_AFTER_FRAME_MS)
          requestAnimationFrame(() => setTimeout(() => on && open(p.action, p.item), LINK_OPEN_AFTER_FRAME_MS));
        })
        .catch(() => {});
    }
    const sub = Linking.addEventListener('url', e => {
      const p = parse(e.url);
      if (!p) return;
      linkHeard(e.url, launch);
      try {
        warm?.(p.action, p.item);
      } catch {}
      open(p.action, p.item);
    });
    return () => {
      on = false;
      sub.remove();
    };
  }, [open, warm]);
}
