// Aurora TV API client — the single place that talks to the Aurora server.
// The base URL is set once from storage/setup; the profile token (when a
// protected profile is unlocked) rides on every request as X-Profile-Token,
// mirroring the web client.
import {PixelRatio} from 'react-native';
import {httpFailed} from './telemetry'; // [analytics] (telemetry.ts imports nothing of the app's)
import {trailRequest} from './trail'; // [report trail] (imports nothing of the app's)
import {takeBlur} from './blur';
import {registerProfileCache} from './profileScope';
import {tooManyWait, TOO_MANY_RETRIES} from './serverManners';
import {pickServerPatiently} from './serverPick';
import type {TasteCard, Verdict} from './tasteTwelve';
import type {ResyncAnswer, ResyncBody, SubTiming} from './playback/resync';
// what this box can play, and the server's decision from it (TV round 2026-10-19)
import type {Play, Prepared} from './avCaps';
import type {ReleaseStatus} from './releaseWords';
import {currentCapsId} from './av';
import {isPhone} from './formFactor';
import {retryableSave, withSaveRetry} from './progressRetry';

declare const __DEV__: boolean;
declare const performance: {now: () => number};

let baseUrl = '';
let token: string | null = null;

// WHERE THE SERVER IS. In code, deliberately — there is no setup screen and the
// viewer is never asked. Tried IN THIS ORDER (serverPick.ts): nufurora.com
// first, and the house server only when nufurora.com does not answer (elia,
// 2026-10-10: "we should have nufurora.com right away and home server only
// after if we don't find nufurora"). With the house address first, a TV away
// from home sat on a black screen for 4 s on every launch waiting for an
// address it could never reach.
//
// A QA build puts its own address FIRST — one line inserted right under the
// `[`, tagged with the QA-variant marker and removed again by deleting the
// lines that carry the marker (which is why the marker is not spelled out in
// this comment). The first entry is always the one tried first, so that line
// still decides where a QA build goes.
export const SERVER_CANDIDATES = [
  'https://nufurora.com',
  "http://10.0.0.1:4000",
];

// A development bundle (Metro) reaches only this computer's test address, whatever the list says.
const DEV_SERVER = 'http://127.0.0.1:4000';
const devOnly = typeof __DEV__ !== 'undefined' && __DEV__;
if (devOnly) SERVER_CANDIDATES.splice(0, SERVER_CANDIDATES.length, DEV_SERVER);

export const setBaseUrl = (url: string) => {
  // normalize: no trailing slash
  baseUrl = devOnly && url ? DEV_SERVER : url.replace(/\/+$/, '');
};
export const getBaseUrl = () => baseUrl;
export const setToken = (t: string | null) => {
  token = t || null;
  shut = null;
};
// The signed-in session id (prompt 10, account = profile). Sent as X-Session on
// every request — including images and video, which closed mode also gates.
let session: string | null = null;
export const setSession = (s: string | null) => {
  session = s || null;
};
export const getSession = () => session;
// WHICH PROFILE THIS TV IS IN, said on every request as X-Profile — the JSON
// ones, and the <Image> and <Video> ones too (imgSrc / mediaHeaders below).
// It exists for kids profiles: the server's age gate has to know a request
// belongs to one, and nothing else on the TV tells it reliably. The site is
// held by a cookie the browser attaches to everything; here the picture and
// video loaders are not the JS fetch, and the unlock token (which only rode
// the JSON requests anyway) dies with every server restart. A NAME needs no
// proof — it can only restrict — so the server believes it and a kids profile
// stays filtered whatever else is missing. For any other profile it changes
// nothing. Set by App.tsx just before a profile's screens mount.
let activeProfile: string | null = null;
export const setActiveProfile = (id: string | null) => {
  activeProfile = id || null;
};
export const getActiveProfile = () => activeProfile;
// WHOM EACH PROFILE'S ANSWERS ARE FILTERED FOR, as the server said this run:
// "kids:<age>" when it filtered them (its kids gate sends X-Aurora-Kids on
// every answer it filters — src/lib/kids.js), "all" when it did not. Read
// off any answer the gate covers (everything under /api/ but the admin,
// sign-in and kids routes, and /api/me, which says it in words), for the
// profile the request named (in its path, else the X-Profile it was sent
// with). Home's snapshot (homeSnapshot.ts) is only painted for the
// audience the profile has now. Keyed by profile: never read for another.
const audiences = new Map<string, string>();
const PROFILE_PATH = /^\/api\/profiles\/([^/?]+)/;
function noteAudience(who: string, kids: string | null) {
  const said = kids ? `kids:${kids}` : 'all';
  const was = audiences.get(who);
  audiences.set(who, said);
  // (children mode: an answer for the profile this app is in that is
  // filtered differently from the last one — the account went into or out
  // of children mode while the socket was not listening; childMode.ts asks)
  if (was !== undefined && was !== said && who === activeProfile && audienceCb) {
    try { audienceCb(who, said); } catch {}
  }
}
function readAudience(path: string, res: Response, sentAs: string | null) {
  try {
    if (!path.startsWith('/api/') || /^\/api\/(admin|auth|kids|me)(\/|$|\?)/.test(path)) return;
    const m = PROFILE_PATH.exec(path);
    const who = m ? decodeURIComponent(m[1]) : sentAs;
    if (who) noteAudience(who, res.headers && typeof res.headers.get === 'function' ? res.headers.get('x-aurora-kids') : null);
  } catch {}
}
let audienceCb: ((profileId: string, said: string) => void) | null = null;
/** Told when the active profile's answers start coming back filtered for another audience. */
export const onAudienceChange = (cb: ((profileId: string, said: string) => void) | null) => {
  audienceCb = cb;
};
/** What the server last said about whom `profileId`'s answers are filtered for (undefined: nothing yet). */
export const audienceOf = (profileId: string | null): string | undefined => (profileId ? audiences.get(profileId) : undefined);
// The profile's unlock token, for the one caller outside this file that must
// send it itself: the home-screen row's native refresh (homeScreen.ts).
export const getToken = () => token;
// The auth mode the last successful ping reported: 'open' | 'transition' |
// 'closed'. Boot reads it to pick gate-vs-login; it is advisory anywhere else
// (the server enforces per request). Every later answer that names it counts too: a TV runs for weeks, and the
// owner may change it meanwhile.
let authMode = 'open';
export const getAuthMode = () => authMode;
const sayingMode = async <T extends {authMode?: string}>(path: string): Promise<T> => {
  const from = baseUrl;
  const r = await request<T>(path);
  if (r.authMode && from === baseUrl) authMode = r.authMode;
  return r;
};
// The app-level reaction to a 401 {signinRequired:true} — App.tsx registers
// "clear credentials, show the login screen". One hook, so no screen has to
// remember; fired at most once per burst. `signedOut`: the server said the
// credential this TV presented was ENDED by the admin (a kick, a forced
// reset) — it says so in every sign-in mode, so where the TV goes next is
// the profile wall (open / transition) or the sign-in screen (closed).
let signinRequiredCb: ((o: {signedOut: boolean}) => void) | null = null;
let signinFiredAt = 0;
export const onSigninRequired = (cb: ((o: {signedOut: boolean}) => void) | null) => {
  signinRequiredCb = cb;
};
// The same, for a request refused with {passwordResetRequired:true} (the
// server's lib/resetgate.js: this credential is a must-reset profile's, and
// everything but the way to a new password is refused): App.tsx puts the
// "pick a new password" screen up. Once per burst. `profileId`: whose.
let resetRequiredCb: ((profileId: string | null) => void) | null = null;
let resetFiredAt = 0;
export const onPasswordResetRequired = (cb: ((profileId: string | null) => void) | null) => {
  resetRequiredCb = cb;
};

// The profile this device is in is shut to it. One with a password and no sign-in is open by its unlock token
// alone, and the server keeps those in memory: started again, it answers 401 "locked" to everything of that profile.
// So it does (403) for one the admin locked, and one that was deleted from another device (`gone`) is not found.
let lockedOutCb: ((profileId: string, gone: boolean) => void) | null = null;
export const onLockedOut = (cb: typeof lockedOutCb) => {
  lockedOutCb = cb;
};
const isShut = (status: number, error: string | undefined, path: string) =>
  (status === 401 && error === 'locked' && !!token) ||
  (status === 403 && error === 'locked by admin') ||
  (status === 404 && error === 'Not found' && path.endsWith('/state'));
// A film goes on over it, and the ones after that. What was known of the history then is all there is to know
// (stateIfFresh), and the last place of each title waits until its owner is in again.
let shut: {of: string; gone: boolean} | null = null;
type Place = {itemId: string; position: number; duration: number; item?: Record<string, unknown>; at?: number; undo?: boolean};
const refused = new Map<string, {of: string; place: Place}>();
const keepRefused = (of: string, place: Place) => refused.set(`${of}|${place.itemId}`, {of, place: {at: Date.now(), ...place}});
export const sendRefused = (profileId: string) => {
  for (const [key, {of, place: p}] of [...refused])
    if (of === profileId && refused.delete(key)) api.saveProgress(of, p.itemId, p.position, p.duration, p.item, {at: p.at, sentAt: Date.now(), undo: p.undo}).catch(() => {});
};

// The signed-in account card (prompt 10; profiles.signinPub). ACCOUNT =
// PROFILE: `profileId` is the profile this account IS.
export type SigninUser = {
  profileId: string;
  username?: string | null;
  email?: string | null;
  name?: string;
  hasGoogle?: boolean;
};
// The full success payload login / pairing / google all share.
export type SigninResult = {
  ok?: boolean;
  user: SigninUser;
  profile: Profile;
  profileToken: string;
  session: string;
  // The admin asked for a new password at the next sign-in (People → Reset
  // password). A note to the client: the session works in full; the app asks
  // for a new password before going on (screens/NewPassword.tsx).
  mustReset?: boolean;
  // [auth-round] with mustReset: the profile signs in with Google only and has
  // no password yet. The client says "Set a password" instead of "Choose a new
  // password", and saves it with POST /api/auth/password {newPassword}.
  passwordSetup?: boolean;
};

// [auth-round] What a finished Google step can be (web-finish, app-finish, poll).
export type GoogleOutcome = Partial<SigninResult> & {
  pending?: boolean;
  signup?: {email?: string | null; name?: string | null};
  pollId?: string;
  reset?: {token: string; name: string};
  linkable?: boolean;
};
// [auth-round] The ways to reset a password this server offers (the same answer for everyone).
export type ResetOptions = {google: boolean; email: boolean; admin: boolean; adminName?: string; codeLength?: number};
type ResetStatus = {status: 'pending' | 'approved' | 'declined' | 'expired' | 'used'; token?: string; name?: string};

export type Profile = {
  id: string;
  name: string;
  color: string;
  avatar: string;
  // A processed photo under /avatars/, or null. Kept SEPARATE from `avatar`
  // (which stays an emoji, the universal fallback) by the server, precisely so
  // clients that render `avatar` as text never print a path.
  avatarImage?: string | null;
  hasPassword: boolean;
  locked?: boolean; // admin lockdown — can't be entered at all
  // Small switches that follow the profile to every device (profiles.js pub).
  // The player reads and writes two of them, so the TV and the site agree:
  // `audioLang` — the language tag of the dub last picked ("eng", "heb");
  // `subPick`   — the subtitle last picked: "off", or a language / a label.
  prefs?: {audioLang?: string; subPick?: string} & Record<string, unknown>;
  // A kids profile: only titles rated at or under maxAge reach it (the server
  // filters; lib/kids.js). null / absent for everyone else. Since 2026-11-11
  // the mirror of CHILDREN MODE on the account (childMode.ts).
  kids?: {maxAge: number} | null;
  // Children mode on the account: the age, and since when (null: off). Servers
  // from before children mode do not send it — `kids` says the same.
  childMode?: {maxAge: number; since: number | null} | null;
};

// GET /api/profiles/:id/child-mode — how children mode stands on the account.
export type ChildModeView = {
  on: boolean;
  maxAge: number | null;
  since: number | null;
  passcodeSet: boolean;
  ages: number[];
  // what "Forgot the passcode?" can use on this account
  forgot?: {password: boolean; google: boolean};
};

// A title somebody said something about.
export type SaidTitle = {id?: string; imdbId?: string; title: string; type?: 'movie' | 'show'; poster?: string | null};
// One line of "What you've watched".
export type WatchedTitle = {
  key: string;
  type: 'movie' | 'show';
  title: string;
  year: number | null;
  cover: string | null;
  libraryId: string | null;
  imdbId: string | null;
  episodes: number;
  finished: boolean;
  at: number;
};
export type HeroItem = {
  id: string;
  // Optional because Continue Watching sends EPISODES, and an episode row from
  // /api/home carries no `type` at all — it identifies itself with showId +
  // season + episode. Typing this as required made `item.type === 'show'` look
  // exhaustive when it wasn't, so episodes fell through to the movie layout.
  type?: 'movie' | 'show';
  title: string;
  year?: number;
  cover?: string | null;
  backdrop?: string | null;
  synopsis?: string;
  // The line that says why it is suggested, when the server gives one.
  why?: string;
  rating?: number | null;
  genres?: string[];
  source?: 'stream' | 'downloaded';
  imdbId?: string;
  // Discover/catalog/search items only: the LIBRARY id of the copy on disk, set
  // server-side by a normalized-title match (src/media/discover.js markLibrary).
  // Detail uses it as a fast path before doing its own library match.
  inLibrary?: string | null;
  poster?: string | null; // discover/trending items use `poster`, library uses `cover`
  // Episode fields, present on Continue Watching entries.
  showId?: string;
  showTitle?: string;
  season?: number;
  episode?: number;
  // Continue Watching entries carry the saved position as an OBJECT, not a
  // fraction — the bar has to divide it out, same as the web's card does.
  progress?: Progress;
  // Present on a saved `torrent|…` entry: its play URLs cannot be rebuilt from
  // the id, so they ride along on the item itself (see openItem.ts).
  videoUrl?: string;
  transcodeBase?: string;
  infoHash?: string;
  transcodeV?: 'copy' | 'h264';
  // Stored with the play-item; carried back on every save so resuming never
  // strips it from the entry (profiles.setProgress replaces the item wholesale).
  quality?: string;
  // When it landed in the library — the "Recently added" sort reads this.
  addedAt?: number;
  // Runtime in seconds; My List's "Longest" sort is the only reader.
  duration?: number;
  // Set by the server (src/profiles.js) on the "next episode to watch" entry it
  // synthesises for Continue Watching. The site labels those cards even when
  // they aren't in a wide row, so the card needs to see it.
  upNext?: boolean;
  // …and that episode is not here yet: `type` is 'show', `season` and `episode` say which one Play fetches.
  away?: boolean;
  episodeTitle?: string | null;
  // Continue Watching (cw-fix, 2026-11-19): the card's SERIES ("s:tt…") or
  // film ("f:…") — what Home's merge and the shelf's focus pin know it by, so
  // E3 becoming E4 is the same card taking new data, never a second one.
  seriesKey?: string;
  // [household] A card of "From people you know" (Home's row and the
  // Show all page): `meta` is the line it prints ("From Dana and Avi"), `hh`
  // who recommended it and the newest note (routes/household.js recCard).
  meta?: string;
  hh?: HouseholdHh;
  // [household] Not a title: the trailing "Show all recommended" tile of the
  // household row (householdRecs.ts showAllTile). No peek, no kind tag.
  cta?: boolean;
};

// [household] what a recommended card carries
type HouseholdFrom = {id: string; name: string; note?: string; at: number};
type HouseholdHh = {key: string; from: HouseholdFrom[]; count?: number; at?: number; unseen?: boolean; note?: string; noteBy?: string};
type HouseholdSentTo = {loved?: boolean; id: string; name: string; status: string; at: number; note?: string};
export type HouseholdSentCard = HeroItem & {hh: {key: string; to: HouseholdSentTo[]; at: number}};
export type HouseholdPerson = {
  id: string;
  name: string;
  avatar?: string | null;
  avatarImage?: string | null;
  color?: string | null;
  kids?: boolean;
  state: string;
  line?: string;
  waitMin?: number;
  note?: string;
  /** might love it, a guess: 0 to 0.1, lower is surer */
  might?: number;
};
export type HouseholdSettings = {
  on: boolean;
  people: {id: string; name: string; avatar?: string | null; avatarImage?: string | null; color?: string | null; muted: boolean}[];
};

// `sub`: the row's quiet line ("2 new", the household row); `total` / `more`:
// how many there are in all, and whether there are more than the row shows.
export type HomeRow = { id: string; title: string; items: HeroItem[]; sub?: string; total?: number; more?: boolean };
export type Home = { hero: HeroItem[]; rows: HomeRow[] };

export type SubtitleTrack = {
  // The name to show. From 2026-10-17 the server makes it final, human and
  // unique per title ("Hebrew", "English (SDH)", "English (Forced)",
  // "Spanish (Latin America)", "English 2"); an older server can still send
  // "Track 4" or "Subtitles" (playback/subTracks.ts subLabel reads `lang`
  // for those).
  label: string;
  url: string;
  // ISO 639-1 ("he", "en", "fr") when known, else a 3-letter code; absent
  // when nobody knows.
  lang?: string;
  // Set by the scanner (src/media/scanner.js) on tracks pulled out of the video
  // file itself. The site tags these in its subtitle menu.
  embedded?: boolean;
  // only the foreign / signs lines; for the deaf and hard of hearing (lang.ts
  // trackRank ranks them after a full track)
  forced?: boolean;
  sdh?: boolean;
  // The server's ★ (2026-10-17, src/media/scanner.js starBest): at most one
  // track per language, the one that matches THIS release by its audio. The
  // menu marks it ("Matches this release") and the auto pick prefers it
  // among equals (lang.ts bestTrackIndex).
  star?: boolean;
  starWhy?: string;
  // The Hebrew track the server translated with AI for a title that had none
  // (src/media/subai.js), labelled "עברית (AI)" everywhere.
  ai?: boolean;
  // What the server knows about the track's timing against this file
  // (playback/resync.ts SubTiming): "in-time" | "moved" | "parts" |
  // "unmatched" | "original", by the audio or the track, in words.
  timing?: SubTiming;
};
export type Progress = {
  position: number;
  duration: number;
  finished?: boolean;
  // ticked by hand, not watched
  marked?: boolean;
  // when it was last touched
  updatedAt?: number;
};
export type MarkEntry = {
  itemId: string;
  watched: boolean;
  duration?: number;
  item?: Record<string, unknown>;
};
export type How = 'loved' | 'good' | 'notforme';
export type ProfileState = {
  progress: Record<string, Progress>;
  // The two maps a downloaded-only `progress` lookup misses entirely
  // (`profiles.js:138-139`): streamed EPISODES keyed `imdbId:season:episode`,
  // and streamed FILMS keyed by imdbId.
  episodeProgress?: Record<string, Progress>;
  streamProgress?: Record<string, Progress>;
  // The genres this profile said it likes; Home's server-side ranking uses them
  // and the Settings screen edits them.
  likedGenres?: string[];
  // Your rating, 1–5, by IMDb id or library id.
  ratings?: Record<string, number>;
};

export type Episode = {
  id: string;
  season: number;
  episode: number;
  title?: string;
  duration?: number;
  sizeBytes?: number;
  // The scanner attaches these per episode (src/media/scanner.js), external and
  // embedded together. The episode list uses their presence for its CC badge.
  subtitles?: SubtitleTrack[];
};
// `number`, not `season` — /api/item really does key it that way (same shape as
// DiscoverSeason below). This type said `season` for a long time, and because
// nothing else referenced it TypeScript happily type-checked two reads of a
// field the server never sends: every season came back undefined, so Detail's
// pills all compared equal and all rendered as selected at once.
export type Season = { number: number; episodes: Episode[] };

// A library detail item. Movies/episodes carry videoUrl/subtitles/duration;
// shows carry seasons.
// What the scanner recorded about the actual media streams. `compatible` is the
// server's own verdict on whether the audio can be played as-is.
type AudioInfo = { codec?: string; channels?: number; compatible?: boolean; profile?: string; atmos?: boolean; dtsx?: boolean };
// One audio stream of a multi-dub file (scanner audioTracksOf; only when there
// are two or more). `original` = in the title's own language (TMDB), set by
// /api/item — the track every player starts on.
export type AudioTrack = {
  index: number;
  language?: string | null;
  title?: string | null;
  // the name to show ("English", "English · Commentary"), from a server that
  // sends one (2026-10-17); playback/subTracks.ts audioLabel is the fallback
  label?: string | null;
  codec?: string | null;
  channels?: number;
  original?: boolean;
  /** the film with somebody talking over it, or its music alone */
  side?: boolean;
  /** "Dolby Atmos 5.1" */
  sound?: string;
};
type VideoInfo = { codec?: string; bitDepth?: number; hdr?: string | null; fps?: number | null; profile?: string };

/** One file of a title: what tells it from another. */
export type Copy = Partial<Pick<Item, 'width' | 'height' | 'video' | 'audio' | 'duration' | 'sizeBytes'>> & {id: string; fileName?: string | null};

export type Item = HeroItem & {
  /** from what age it is (null: nobody says; older servers send nothing) */
  age?: number | null;
  videoUrl?: string;
  // Set by the server when the title's file is on a storage drive that is not
  // answering (server lib/drives): `message` is the one sentence every app shows.
  unavailable?: {code: string; message: string};
  downloadUrl?: string;
  transcodeBase?: string;
  // What the scanner recorded about the FILE. The detail page shows all three —
  // they are what tell you which copy you actually have (ui.js resBadge/fmtBytes).
  width?: number;
  height?: number;
  sizeBytes?: number;
  certificate?: string;
  audio?: AudioInfo;
  video?: VideoInfo;
  container?: string;
  duration?: number;
  subtitles?: SubtitleTrack[];
  audioTracks?: AudioTrack[];
  originalLanguage?: string | null;
  seasons?: Season[];
  // The files there are of this film or episode (only when more than one; the server's media/versions.js).
  // The item itself is the one this person chose, or the best.
  versions?: Copy[];
  // A show: the ids chosen among the episodes there are several files of.
  chosenVersions?: string[];
  showId?: string;
  showTitle?: string;
  season?: number;
  episode?: number;
  // how this file plays on THIS box, by the server's table (sent when the read
  // carried ?caps= — avCaps.ts armPlan): direct / remux / transcode, the frame
  // rate (refresh-rate matching), every reason
  play?: Play;
  // a file made overnight that THIS box plays as it is, where the title's own
  // would be converted live (src/media/prepared.js — avCaps.ts preparedFor)
  prepared?: Prepared;
};

// The toast for an add — the site's LIST_ADDED (public/js/ui.js), to the
// letter. An add only adds to the list: it never starts a download (elia
// 2026-10-26; the old My List downloads are gone).
export const LIST_ADDED = 'Added to My List';

// Stream ref for watchlist toggles on non-library (Discover) titles. Genres
// and rating ride along because this ref is all My List ever knows about the
// title — without them its genre filter and rating sort skip stream entries.
export type StreamRef = {
  imdbId: string;
  type: 'movie' | 'show';
  title: string;
  poster?: string | null;
  year?: number | null;
  genres?: string[];
  rating?: number | null;
};

// A torrent source as ranked by the server (BEST/CAM/dubbed decided there).
export type Stream = {
  infoHash: string;
  fileIdx: number;
  filename: string;
  release: string;
  provider: string | null;
  quality: string; // "2160p" | "1080p" | "720p" | "480p" | "SD"
  qualityLabel: string;
  tags: string[];
  // the picture and sound formats the release name says, as badges —
  // "Dolby Vision", "HDR10+", "Dolby Atmos", "DTS:X"… (src/media/formats.js;
  // an older server sends none)
  formats?: string[] | null;
  // any copy made before the film is out at home (CAM, TS, TC, screener, HC);
  // which kind; subtitles burned into the picture; and the words the row
  // shows for them ("CAM", "CAM — filmed in a cinema") — src/media/releasekind.js.
  // (An older server sends `cam` only.)
  cam: boolean;
  prerelease?: string | null;
  hardsub?: boolean;
  badge?: string | null;
  warning?: string | null;
  dubbed: boolean;
  seeders: number;
  sizeString: string | null;
  sizeBytes: number;
  languages: string[];
  recommended?: boolean;
  // a release somebody here reported bad ("Get another version":
  // src/media/badreleases.js) — listed last, never picked for anyone
  badHere?: {reason: string; label: string} | null;
  // how this source plays on THIS box, by the server's table (sent when the
  // read carried ?caps= — avCaps.ts streamPlan)
  play?: Play;
};

// A ready-to-play torrent item handed to the Player via nav params (avoids the
// /api/item "torrent|…" stub round-trip). videoUrl/transcodeBase are the
// server stream routes; season/episode/type/imdbId let the player fetch the
// matching OpenSubtitles tracks asynchronously.
export type TorrentPlayItem = {
  id: string; // `torrent|<infoHash>|<fileIdx>`
  // The next sources, best first: the player moves on to them by itself when
  // this one has nobody sharing it (playerRules.ts deadSource) — the site's rule.
  alts?: TorrentPlayItem[];
  title: string;
  videoUrl: string;
  transcodeBase: string;
  // Ported straight from the browser client, which
  // solves both torrent playback problems without probing anything:
  //
  //   duration — the title's TRUE runtime from metadata. ExoPlayer cannot derive
  //     a duration for a file still downloading, so the scrubber was dead and the
  //     Streamer stamped a red LIVE chip on the picture. The web floors its
  //     scrubber on this exact value for the same reason.
  //   needsTranscode / transcodeV — decided from the release TAGS the server
  //     already ranks with, so a DTS/TrueHD/DD+ source starts on the remux
  //     instead of walking into a passthrough AudioTrack failure first.
  duration?: number;
  needsTranscode?: boolean;
  transcodeV?: 'copy' | 'h264';
  infoHash: string;
  fileIdx: number;
  isTorrent: true;
  type: 'movie' | 'show';
  imdbId?: string;
  season?: number;
  episode?: number;
  // The release's own name (the torrent's file name): the server ranks the
  // providers' subtitles timed for it first (src/media/websubs.js rank).
  release?: string;
  // Card metadata, carried purely so the player can hand it back to the server
  // with the saved position (Player's streamMeta / the web's streamMeta). A
  // `torrent|…` id is not in the library scanner, so profiles.setProgress needs
  // the play-item to be able to draw — and later resume — a Continue Watching
  // card at all. Without these the card would be a blank tile.
  year?: number | null;
  cover?: string | null;
  backdrop?: string | null;
  quality?: string;
};

// A download-to-server job, as /api/downloads reports it (src/media/downloads.js
// publicJob). Only the fields the TV actually renders are typed here.
// X-Ray (media/xray.js): who is in this, who made it, what people thought.
// `id`: who this is to /api/person ("tmdb:525") — only some sources give one;
// everyone else is asked for by name (components/PersonSheet.tsx).
export type XrayPerson = {name: string; role?: string | null; job?: string | null; photo?: string | null; id?: string | null};
type XrayRating = {source: string; value: number | string; scale?: number; votes?: number};
type XrayEpisode = {
  season: number;
  episode: number;
  title: string;
  overview?: string;
  still?: string | null;
  aired?: string | null;
  runtime?: string | null;
  rating?: XrayRating | null;
  guests?: XrayPerson[];
  directors?: string | string[] | null;
  writers?: string | string[] | null;
};
export type XrayData = {
  title?: string;
  cast?: XrayPerson[];
  crew?: XrayPerson[];
  ratings?: XrayRating[];
  facts?: {label: string; value: string}[];
  anthology?: boolean;
  episode?: XrayEpisode | null;
  error?: string;
  // the title this answer is about, as the server resolved it
  imdbId?: string | null;
  type?: 'movie' | 'series';
};

// A person (the server's media/person.js): portraits of them and what they
// made, each title marked for the asking profile. `photos[].url` is an
// address the image proxy sizes (artSrc); `credits` arrive grouped by `dept`,
// the person's own department first.
export type PersonCredit = {
  key: string;
  imdbId: string;
  type: 'movie' | 'show';
  title: string;
  year?: number | null;
  role?: string;
  dept: string;
  deptLabel?: string;
  poster?: string | null;
  rating?: number | null;
  genres?: string[];
  certificate?: string | null;
  inLibrary?: string | null;
  inList?: boolean;
  watched?: boolean;
  progress?: number;
};
export type PersonData = {
  id: string;
  imdbId?: string | null;
  name: string;
  knownFor?: string | null;
  born?: string | null;
  died?: string | null;
  place?: string | null;
  bio?: string | null;
  photos: {url: string; thumb?: string; full?: string}[];
  credits: PersonCredit[];
  partial?: boolean;
  kids?: boolean;
  error?: string;
};
export type XrayQuery = {itemId?: string; type?: 'movie' | 'series'; imdbId?: string | null; season?: number | null; episode?: number | null};

export type DownloadJob = {
  // this viewer's own request (the list asked for with ?profile=, or their session)
  mine?: boolean;
  release?: string | null;
  id: string;
  infoHash: string;
  fileIdx: number;
  status: 'pending' | 'approved' | 'downloading' | 'done' | 'error' | string;
  // While downloading, the engine reports which stage it is in: 'finding' means
  // it hasn't located the file in the swarm yet, 'copying' means it is moving the
  // finished file into the library.
  phase?: string | null;
  progress?: number; // 0..1
  copyProgress?: number | null; // 0..1
  downloadSpeed?: number;
  error?: string | null;
  // Which title and episode the job is for (publicJob), so an episode card
  // can show its own download.
  imdbId?: string | null;
  season?: number | null;
  episode?: number | null;
  title?: string;
  label?: string;
  at?: number;
  // when it finished (publicJob's doneAt): an ISO string, null until then
  doneAt?: string | number | null;
};

type TorrentStatus = {
  ready: boolean;
  peers: number;
  progress: number;
  downloadSpeed: number;
  subtitles?: SubtitleTrack[];
};

// Stream-show metadata from Cinemeta (episodes have no library id — they are
// played by (season, episode) through the Sources screen).
type DiscoverEpisode = {
  season: number;
  episode: number;
  title?: string;
  overview?: string;
  thumbnail?: string | null;
  released?: string | null;
};
type DiscoverSeason = { number: number; episodes: DiscoverEpisode[] };
export type DiscoverMeta = HeroItem & {
  // "152 min" / "1h 52min" as Cinemeta reports it. Needed for the torrent
  // scrubber's total length (see TorrentPlayItem.duration).
  runtime?: string | number | null;
  seasons?: DiscoverSeason[] | null;
  episodeCount?: number | null;
  cast?: string[];
  // Age rating ("16+"). Comes from TMDB via the server, so it is present for
  // streamable titles too, not just the ones we hold on disk.
  certificate?: string | null;
  // YouTube ids, trailers first (src/media/discover.js) — the Trailer button
  // and the home billboard's trailer read these.
  trailers?: string[];
  director?: string | null;
};

// A download job as /api/downloads lists it for the asker (publicJob + mine).
// [android-phone] the server's offline copies (src/media/offline.js)
type OfflineOption = {quality: string; label: string; detail?: string; sizeBytes: number; estimated?: boolean; instant?: boolean; note?: string; ready?: boolean; whole?: boolean};
// One sound of a file, as /api/offline/options lists them (only when there are several).
type OfflineSound = {index: number; language?: string | null; title?: string | null; codec?: string | null; channels?: number; commentary?: boolean};
// A wish (docs/downloads.md): this device waits for a title the library does not hold yet.
export type OfflineWish = {
  id: string;
  profileId?: string;
  deviceId: string;
  deviceName?: string | null;
  scope: 'title' | 'season' | 'show';
  type: 'movie' | 'show';
  imdbId?: string | null;
  jobId?: string | null;
  season?: number | null;
  episode?: number | null;
  title?: string | null;
  showTitle?: string | null;
  poster?: string | null;
  quality: string;
  hevc?: boolean;
  state: 'waiting' | 'ready' | 'failed';
  libraryId?: string | null;
  readyQuality?: string | null;
  copy?: {state: string; progress?: number; sizeBytes?: number | null; error?: string | null} | null;
  note?: string | null;
  error?: string | null;
  parentId?: string | null;
  createdAt?: number;
  updatedAt?: number;
  readyAt?: number | null;
};
type OfflineWishBody = {
  deviceId: string;
  deviceName?: string;
  scope: 'title' | 'season' | 'show';
  type: 'movie' | 'show';
  imdbId?: string;
  jobId?: string;
  season?: number;
  episode?: number;
  title?: string;
  showTitle?: string;
  poster?: string;
  quality: string;
  hevc?: boolean;
  caps?: string | null;
};
/** What a copy is asked for with: does this phone play HEVC, and its whole report (av.ts). */
export type SaveDevice = {hevc: boolean; caps: string | null};
const deviceQ = (d: SaveDevice) => `${d.hevc ? '&hevc=1' : ''}${d.caps ? `&caps=${d.caps}` : ''}`;
const soundQ = (a: number) => (a > 0 ? `&a=${a}` : '');
/** The film's own file is the copy: what is in it. */
export type WholeFile = {ext: string; video?: VideoInfo | null; tracks: AudioTrack[]; play: unknown};
type OfflineStatus = {
  state: 'idle' | 'queued' | 'working' | 'ready' | 'error' | 'unavailable' | string;
  quality?: string;
  progress?: number;
  error?: string | null;
  url?: string;
  sizeBytes?: number;
  audio?: number;
  direct?: boolean;
  whole?: WholeFile;
  wait?: {reason: string; text: string; before?: number} | null;
};
export type MyDownload = DownloadJob & {
  /** waiting only because this account already has this many downloads running (server 1.7.2) */
  accountLimit?: number | null;
  title?: string;
  label?: string;
  season?: number | null;
  episode?: number | null;
  mine?: boolean;
  // Who started it, by display NAME only (publicJob `by`, server 1.6.99);
  // null when the server cannot say, absent on an older server.
  by?: string | null;
  smart?: boolean;
  libraryId?: string | null;
  sizeBytes?: number;
  seenAt?: string | null;
  doneAt?: string | null;
  at?: string;
  holdReason?: string | null;
  /** waits for room on the drive, not for a yes */
  diskFull?: boolean;
  poster?: string | null;
  quality?: string;
  imdbId?: string | null;
  type?: string;
  provider?: string | null;
  // A finished episode: its show's library id and the episode's own name
  // (server publicJobFor) — the home-screen row and the TV notification.
  showId?: string;
  epTitle?: string | null;
  // "Get another version": the library copy this download
  // replaces — when done, its libraryId IS that copy's id — and `replaceWait`:
  // finished, waiting for nobody to be playing the old copy.
  replaces?: {id: string; libraryId: string; reason: string; reasonLabel: string | null} | null;
  replaceWait?: boolean;
  // who cancelled it: the person who asked, or the admin (null on older jobs)
  canceledBy?: 'self' | 'admin' | null;
  // downloads v2 (server docs/downloads.md): the plain sentence about what
  // is happening ("No one is sharing this copy right now — trying another"),
  // when a waiting job tries again, and the time left at its recent speed
  note?: string | null;
  retryAt?: string | null;
  heldBack?: {since: string; for: string} | null;
  etaSec?: number | null;
  // "Tell me when it's ready" (readyNotice.ts): what is said when it lands,
  // and what the language check found — the server's sentences, the same as
  // the website's (null / absent on an older server)
  readyLine?: string | null;
  langLine?: string | null;
};

// "Problem with this copy? → Get another version" (src/routes/replace.js).
type Replacement = {
  id: string | null;
  libraryId: string | null;
  reason: string;
  reasonLabel: string;
  status: 'pending' | 'approved' | 'downloading' | string;
  phase: string | null;
  progress: number; // 0..1
  waiting: boolean; // finished, waiting for nobody to be playing the old copy
  jobId: string | null;
  by: string | null; // who asked, by name
  mine: boolean;
  at: number | null;
  quality: string | null;
  sizeBytes: number;
  release: string | null;
};
type ReplaceCopy = {
  infoHash: string | null;
  release: string | null;
  provider: string | null;
  quality: string | null;
  sizeBytes: number;
  fileName: string;
};
export type ReplaceView = {
  item: {id: string; type: 'movie' | 'episode'; title: string; display: string; season: number | null; episode: number | null; showId: string | null; imdbId: string | null};
  current: ReplaceCopy;
  active: Replacement | null;
  // the last try, when it ended without replacing anything (`line`: the server's words)
  last?: {
    status: string;
    reason: string;
    reasonLabel: string;
    canceledBy: 'self' | 'admin' | null;
    why: string | null;
    release: string | null;
    quality: string | null;
    line: string;
  } | null;
  can: boolean;
  why: string | null;
  code: string | null;
  reasons: {id: string; label: string}[];
};
// A source of the same title, ranked by the server (the copy being replaced
// left out); `badHere`: somebody here already replaced that release; `langFit` /
// `langLabel`: how it fits a "Wrong language" request; `tried`: the last try's source.
export type ReplaceStream = Stream & {
  pack?: boolean;
  badHere?: {reason: string; label: string} | null;
  langFit?: 'right' | 'unknown' | 'other' | null;
  langLabel?: string | null;
  tried?: {status: string; label: string} | null;
};

// A watch party as the server describes it (src/lib/party.js publicParty).
type PartyMember = {
  id: string;
  name: string;
  avatar?: string | null;
  avatarImage?: string | null;
  color?: string | null;
  profileId?: string | null;
  away?: boolean; // the socket is gone; the place is kept for a while
};
export type PartyItem = Record<string, unknown> & {
  id: string;
  title?: string;
  showTitle?: string;
  season?: number;
  episode?: number;
  cover?: string | null;
};
export type Party = {
  code: string;
  host: PartyMember | null;
  item: PartyItem;
  members: PartyMember[];
  state: {playing: boolean; position: number; at: number};
  now: number;
  createdAt: number;
  you?: string; // this member's id (person + device)
  waiting?: string[]; // who the party is waiting for, if anyone
};
export type PartySummary = {
  code: string;
  host: string;
  title: string;
  cover?: string | null;
  members: number;
  /** This person is in it, on some device of theirs. */
  mine?: boolean;
};

/** The same parties, as the hero band draws them (so a list that arrives
 *  unchanged — every return to Home asks — is not a new state). */
export const sameParties = (a: PartySummary[], b: PartySummary[]) =>
  a === b ||
  (a.length === b.length &&
    a.every((p, i) => {
      const q = b[i];
      return p.code === q.code && p.host === q.host && p.title === q.title && p.members === q.members && !p.mine === !q.mine && (p.cover || null) === (q.cover || null);
    }));

// What the server knows about an episode's skippable parts (both
// /api/intro/auto/:id and /api/segments answer this shape).
export type Segments = {
  intro: {start: number; end: number} | null;
  recap?: {start: number; end: number} | null;
  credits: {start: number; end?: number | null; scene?: boolean} | null;
  source?: string | null;
  /** the server is reading this episode now: ask again (AUTO_ASK_MS) */
  pending?: boolean;
};
type TrailerAnswer =
  | {source: 'apple'; hls: string; id: string; quality?: number}
  | {source: 'youtube'; ids: string[]}
  | {source: 'none'; why?: string};
export type Library = { movies: Item[]; shows: Item[] };
type Discover = { movies: HeroItem[]; shows: HeroItem[] };

// /api/search?v=2 (src/media/search.js): one ranked list — library and
// catalogue together — then a related tail. `key` identifies a card across
// the two answers of one search; `meta` says why a card is there when its
// title is not what matched ("S2 E5 · Pine Barrens", "With Tom Hardy").
// One result: how well it fits what was typed (the server's media/search.js) and, when that is not its
// name, why it is here.
export type SearchItem = HeroItem & {key?: string; match?: {tier: number; kind?: string}; why?: string};
export type SearchPerson = {id?: string | null; name: string; photo?: string | null; dept?: string | null; first?: boolean; count?: number; items?: SearchItem[]};
// "breaking bad s2e5"
export type SearchEpisode = {key?: string; season: number; episode?: number | null; title?: string | null; play?: {id: string} | null};
export type SearchAnswer = {
  results: SearchItem[];
  related: SearchItem[];
  relatedLabel: string | null;
  relatedKind?: string | null;
  person?: SearchPerson | null;
  episode?: SearchEpisode | null;
  pending: boolean;
  catalogFailed?: boolean;
  // what was searched for — with `voice`, the tidied words (media/spoken.js:
  // "search for the movie inception" → "inception"), which then stand in the field
  q?: string;
  spoken?: {heard: string; q: string; season: number | null; episode: number | null; via: string | null};
};
// /api/search/suggest?v=2: a title, a person or a genre.
export type SearchSuggestion = {
  kind: 'title' | 'person' | 'genre';
  id?: string;
  imdbId?: string;
  type?: 'movie' | 'show';
  title?: string;
  year?: number | null;
  cover?: string | null;
  inLibrary?: boolean;
  name?: string;
  count?: number;
};

class ApiError extends Error {
  status: number;
  // Set when the server's error body carried {signinRequired:true} — the
  // closed-mode "you need a session" answer, distinct from a plain 401.
  signinRequired?: boolean;
  // {pinRequired:true}: the household PIN is wanted (leaving a kids profile,
  // or opening a profile that has no password) — or the one sent was wrong.
  pinRequired?: boolean;
  // {passwordResetRequired:true}: the admin forced a new password and this
  // credential is held back until one is set (screens/NewPassword.tsx). It
  // arrives as a 401 that ALSO says signinRequired (for clients that do not
  // know it): this flag is read first, and `signinRequired` is then not set.
  passwordResetRequired?: boolean;
  // {signedOut:true} beside signinRequired: the credential was ended by the admin.
  signedOut?: boolean;
  // The server's machine word for a refusal, when it has one (the password
  // route: "same" = that is the old password, "needed" = one is required).
  code?: string;
  // [auth-round] which input the refusal belongs to ("identifier", "password",
  // "newPassword", "name", "username", "email", "code"), so a form can put the
  // words next to that field; and on a 429, how many seconds to wait.
  field?: string;
  retryAfter?: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// How long a call may take before the app gives up on it. Generous on
// purpose: a 0.9 Mbit line was measured delivering the library list in well
// over twenty seconds, and a slow answer that is still coming is not a dead
// one. Small reads 45 s; the big lists (home, library, a catalogue page) and
// the calls that think (the recommender, a source lookup, a search) 90 s;
// writes 30 s.
const BIG_PATHS = /^\/api\/(ai\/recommend|torrents\/sources|replace\/[^/?]+\/sources|discover\/(search|catalog)|catalog|xray|home|library|browse)/;
const requestLimitMs = (path: string, options: RequestInit = {}) => {
  if (BIG_PATHS.test(path)) return 90000;
  const m = String(options.method || 'GET').toUpperCase();
  return m === 'GET' ? 45000 : 30000;
};

// A fetch that gives up on a DEAD connection, not a slow one. The limit is
// for the first byte; after that the answer may take as long as it takes
// while bytes keep arriving, and only a silence of IDLE_MS ends it. (A fixed
// limit on the whole answer turned a congested-but-working line into "the
// server took too long" on every list — measured on a 0.9 Mbit line while
// twenty pictures shared it, 2026-10-08.) XMLHttpRequest, because it is the
// one network API here that reports progress.
const IDLE_MS = 30000;
// The long answers (40 KB to over a megabyte). As text React Native hands them over 8 KB at a time, each piece
// a turn of the thread the keys are answered on, only to put it behind the ones before: thirty for a long watch
// history. As a blob they come over whole, once; progress still says that they are on their way.
const LONG = /^\/api\/(home|library|search|profiles\/[^/?]+\/(state|watchlist(?!\?has)|calendar|watch-history))(\?|$)/;
const fetchBounded = (url: string, init: RequestInit, firstByteMs: number, long: boolean): Promise<Response> =>
  new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let done = false;
    const fail = (why: string) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      try {
        xhr.abort();
      } catch {}
      reject(new ApiError(0, why));
    };
    const arm = (ms: number, why: string) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => fail(why), ms);
    };
    xhr.open(String(init.method || 'GET').toUpperCase(), url, true);
    for (const [k, v] of Object.entries((init.headers as Record<string, string>) || {})) xhr.setRequestHeader(k, v);
    xhr.responseType = long ? 'blob' : 'text';
    xhr.onprogress = () => arm(IDLE_MS, 'The connection went quiet');
    xhr.onreadystatechange = () => {
      if (xhr.readyState === 2) arm(IDLE_MS, 'The connection went quiet'); // headers in: the first byte
    };
    xhr.onerror = () => fail('Cannot reach server');
    xhr.onabort = () => fail('The request was cancelled');
    xhr.onload = () => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      const h = new Headers();
      for (const line of (xhr.getAllResponseHeaders() || '').split(/[\r\n]+/)) {
        const i = line.indexOf(':');
        if (i > 0) h.append(line.slice(0, i).trim(), line.slice(i + 1).trim());
      }
      // (a 304 has no body by definition — and a Response that follows the
      // standard refuses to be built with one, even an empty string)
      const answer = (body: string | null) => resolve(new Response(body, {status: xhr.status, statusText: xhr.statusText, headers: h}));
      const got = xhr.response as string | (Blob & {close: () => void});
      if (typeof got === 'string') return answer(xhr.status === 304 ? null : got);
      const text: Promise<string | null> = xhr.status === 304 ? Promise.resolve(null) : new Response(got).text();
      text.then(answer, () => reject(new ApiError(0, 'Cannot reach server'))).finally(() => got.close()); // (its bytes, held on the native side)
    };
    arm(firstByteMs, 'The server took too long to answer');
    // Nobody waits for it any more: it is taken off the line, and nothing is heard of it (it did not fail).
    const drop = () => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      xhr.abort();
    };
    if (init.signal?.aborted) return drop();
    init.signal?.addEventListener('abort', drop);
    xhr.send(init.body == null ? null : (init.body as string));
  });

const UNREADABLE = 'The server sent an answer the app could not read';

// The request itself, up to an answer that is not an error. `allow304` lets a
// conditional read (If-None-Match) have its "nothing changed" answer back.
// PLAY MARKS SENT DURING AN OUTAGE (the device pass: they were dropped for
// good — and an outage is exactly when the stall and error marks matter).
// One that could not reach the server (status 0) is held, at most
// MARKS_HELD_MAX of them (the oldest give way) and none older than
// MARKS_HELD_MAX_AGE_MS, and sent, in order, by the next request the server
// answers. Each says how long it waited (`queued`, seconds). A mark the
// server refuses (4xx/5xx) is not held: sending it again changes nothing.
export const MARKS_HELD_MAX = 30;
const MARKS_HELD_MAX_AGE_MS = 6 * 3600 * 1000;
type HeldMark = {itemId: string; body: Record<string, unknown>; at: number};
let heldMarks: HeldMark[] = [];
let flushingMarks = false;
const holdMark = (m: HeldMark) => {
  heldMarks.push(m);
  if (heldMarks.length > MARKS_HELD_MAX) heldMarks = heldMarks.slice(-MARKS_HELD_MAX);
};
export const heldMarkCount = () => heldMarks.length;
export const flushHeldMarks = async (): Promise<void> => {
  if (flushingMarks || !heldMarks.length) return;
  flushingMarks = true;
  try {
    while (heldMarks.length) {
      const m = heldMarks[0];
      if (Date.now() - m.at > MARKS_HELD_MAX_AGE_MS) {
        heldMarks.shift();
        continue;
      }
      try {
        await request<unknown>(`/api/play-mark/${encodeURIComponent(m.itemId)}`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({...m.body, queued: Math.round((Date.now() - m.at) / 1000)}),
        });
      } catch (e) {
        if (e instanceof ApiError && e.status === 0) return; // still away: keep them all
        // refused: drop this one, go on
      }
      heldMarks = heldMarks.filter(x => x !== m); // (not "the first": the list may have moved on while it was sent)
    }
  } finally {
    flushingMarks = false;
  }
};
/** (tests) */
export const __resetHeldMarks = () => {
  heldMarks = [];
  flushingMarks = false;
};

// `quietSignin`: a 401 {signinRequired} is the caller's own answer, not "the wall went
// up" — the phone's "Sign in this TV?" asks for a sign-in itself (PairTv.tsx) instead
// of being signed out of the profile it is in. Every other call: unchanged.
async function send(path: string, options: RequestInit = {}, allow304 = false, quietSignin = false): Promise<Response> {
  if (!baseUrl) throw new ApiError(0, 'No server configured');
  // (Home is refused to nobody. For a profile that is shut it comes without anything of theirs, and is not wanted.)
  if (shut && shut.of === activeProfile && path.startsWith('/api/home')) {
    lockedOutCb?.(shut.of, shut.gone);
    throw new ApiError(401, 'locked');
  }
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string>),
  };
  const [sentToken, sentSession] = [token, session];
  if (token) headers['X-Profile-Token'] = token;
  if (session) headers['X-Session'] = session;
  const sentAs = activeProfile;
  if (sentAs) headers['X-Profile'] = sentAs;
  // [auth-round] which app is asking: the server keeps it on a new session
  // (a TV session never changes a password without the old one).
  headers['X-Aurora-App'] = isPhone() ? 'phone' : 'tv';
  // Reads say they can take blur-up placeholders beside the answer (the
  // server's lib/blurup.js; blur.ts keeps them, Card.tsx draws them).
  if (!options.method || String(options.method).toUpperCase() === 'GET') headers['X-Blur'] = '1';
  let res: Response;
  const t0 = Date.now(); // [report trail]
  for (let again = 0; ; again++) {
    try {
      // Bounded. A request with no limit could wait on a stalled Wi-Fi link
      // for minutes, and the screen behind it sat there "not responding" (a
      // viewer's report, 2026-10-08) — nothing was wrong with the box. The
      // timer is raced rather than relied on through AbortController (see
      // pingUrl for why); a late answer after the race is simply dropped.
      res = await fetchBounded(baseUrl + path, {...options, headers}, requestLimitMs(path, options), LONG.test(path));
    } catch (e) {
      // Nobody answered (fetchBounded says why): counted and noted like a refusal is.
      httpFailed(options.method, path, 0); // [analytics] by its shape, never the address
      trailRequest(options.method, path, 0, Date.now() - t0); // [report trail]
      if (e instanceof ApiError) throw e;
      throw new ApiError(0, 'Cannot reach server');
    }
    // "Too many requests at once" (server 1.6.93: more than a few heavy reads
    // — Home, the library, a search — in hand from one device). Not an error
    // to show: the read waits as long as the server said, plus a random
    // moment, and is asked again — twice at most (serverManners.ts). A write
    // is never repeated, and a limiter that says "minutes" is the answer.
    if (res.status === 429) {
      const wait = tooManyWait(options.method, again, res.headers.get('retry-after'));
      if (wait != null) {
        console.log(`[api] 429: asking again in ${wait} ms (${again + 1}/${TOO_MANY_RETRIES})`);
        await new Promise<void>(r => setTimeout(r, wait));
        continue;
      }
    }
    break;
  }
  trailRequest(options.method, path, res.status, Date.now() - t0); // [report trail]
  // the server answers again: the play marks held while it did not go now
  // (304 is an answer too: at rest on Home there is hardly another)
  if ((res.ok || res.status === 304) && heldMarks.length) setTimeout(flushHeldMarks, 0);
  if (res.ok || res.status === 304) readAudience(path, res, sentAs); // (at rest most answers are a 304)
  if (!res.ok && !(allow304 && res.status === 304)) {
    httpFailed(options.method, path, res.status); // [analytics] "GET /api/item/:id → 404", counted
    // The server writes its error bodies for viewers ("too many attempts —
    // try again in a few minutes") — surface them instead of a status line.
    let body: {error?: string; signinRequired?: boolean; pinRequired?: boolean; passwordResetRequired?: boolean; signedOut?: boolean; profileId?: string; code?: string; field?: string; retryAfter?: number} = {};
    try {
      body = await res.json();
    } catch {}
    // Without a word from Aurora: what stands before it (Caddy) says that nobody is there, as it does while
    // the server starts again. That is no answer, not a refusal: waited for, held and said like one.
    if (!body.error && res.status >= 502 && res.status <= 504) throw new ApiError(0, 'Cannot reach server');
    const err = new ApiError(res.status, body.error || `${res.status} ${path}`);
    if (body.pinRequired) err.pinRequired = true;
    if (typeof body.code === 'string') err.code = body.code;
    if (typeof body.field === 'string') err.field = body.field;
    if (typeof body.retryAfter === 'number') err.retryAfter = body.retryAfter;
    // An answer long on its way can refuse a credential that is no longer the one held here (somebody signed
    // in again, a new password was saved): it says nothing about the new one.
    const ours = sentToken === token && sentSession === session;
    // FIRST, and instead of signinRequired: the refusal of a must-reset
    // credential carries both (401 {signinRequired, passwordResetRequired,
    // profileId}). Read as a plain "sign in again" it would clear the very
    // credentials the new-password screen saves with, and the TV would go
    // round: sign in, refused, sign in.
    if (body.passwordResetRequired) {
      err.passwordResetRequired = true;
      if (ours && resetRequiredCb && Date.now() - resetFiredAt > 3000) {
        resetFiredAt = Date.now();
        resetRequiredCb(typeof body.profileId === 'string' ? body.profileId : null);
      }
    } else if (body.signinRequired) {
      err.signinRequired = true;
      if (body.signedOut) err.signedOut = true;
      // The wall went up (mode flipped, session revoked/expired): route the
      // app to the login screen — once per burst, because every in-flight
      // request on the screen fails together.
      if (ours && !quietSignin && signinRequiredCb && Date.now() - signinFiredAt > 3000) {
        signinFiredAt = Date.now();
        signinRequiredCb({signedOut: !!body.signedOut});
      }
    }
    // (not what was refused to the person before this one, or to a token that has been replaced)
    if (activeProfile && path.startsWith(`/api/profiles/${activeProfile}/`) && headers['X-Profile-Token'] === (token || undefined) && isShut(res.status, body.error, path)) {
      shut = {of: activeProfile, gone: res.status === 404};
      if (path.endsWith('/progress')) keepRefused(activeProfile, JSON.parse(String(options.body)));
      lockedOutCb?.(activeProfile, shut.gone);
    }
    throw err;
  }
  return res;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  return readJson<T>(await send(path, options));
}
async function readJson<T>(res: Response): Promise<T> {
  // A 200 that is not JSON — a captive portal's sign-in page, a proxy's error
  // page — used to throw the parser's own SyntaxError, and a screen printed
  // "JSON Parse error: Unexpected character: <" as its detail. It is the same
  // kind of failure as not reaching the server, and is reported as one.
  let body: T;
  try {
    body = JSON.parse(await res.text()) as T;
  } catch {
    throw new ApiError(0, UNREADABLE);
  }
  // the tiny pictures that ride beside an answer go to blur.ts; the screen
  // gets the answer it always got
  return takeBlur(body);
}

// ---- Home's rows, kept between visits -----------------------------------
// Home asks for its rows again on every return to it (Continue Watching is
// what changes while the viewer is away). Most of the time nothing changed:
// two answers in a row are the same bytes. Parsing them again gave every
// item a NEW object, so every memoised row and card re-rendered during the
// fade back to Home, for the same picture. The last answer is kept, and
//   - the server is asked conditionally (If-None-Match with the ETag Express
//     sent): "304, nothing changed" costs no download and no parse;
//   - a 200 whose text equals the kept text (a server or proxy that does not
//     answer conditionally) is not parsed again either.
// Both hand back THE SAME OBJECT as last time, so React sees nothing new. A
// body that really changed is parsed and replaces what is kept. One entry:
// the profile is in the path, so another profile simply starts over.
//
// The library list is kept the same way (server 1.6.93 answers both from
// kept bytes with a strong ETag, 304 with no body): the list is ~90 KB, and
// after a library_updated that did not change THIS profile's list the read
// costs a round trip and nothing else.
//
// `who`: the profile the answer was read as. The library's path does not
// name the profile (a kids profile's list is a different list under the same
// path), so a kept answer is only ever used — and its ETag only ever sent —
// as the profile that read it.
type Kept<T> = {path: string; who: string | null; etag: string | null; text: string; value: T; gen?: number};
let homeKept: Kept<Home> | null = null;
const homePath = (profileId: string) => `/api/home?slim=1&profile=${encodeURIComponent(profileId)}`;
/** The text and the tag of the last Home answer read as `profileId` (homeSnapshot.ts keeps
 *  them for the next launch), when `value` is that answer. */
export const keptHome = (profileId: string, value: Home): {text: string; etag: string | null} | null =>
  homeKept && homeKept.who === profileId && homeKept.value === value ? {text: homeKept.text, etag: homeKept.etag} : null;
/** What homeSnapshot.ts kept of it, as an answer again: parsed only when this run has not got it, and from
 *  then on the server is only asked whether it still holds. Null: it is not a Home. Throws on broken text. */
export const homeAgain = (profileId: string, text: string, etag: string | null): Home | null => {
  if (homeKept && homeKept.who === profileId && homeKept.text === text) return homeKept.value;
  const body = JSON.parse(text) as Home;
  if (!body || !Array.isArray(body.rows) || !Array.isArray(body.hero)) return null;
  const value = takeBlur(body);
  // (one that this run has read itself is newer)
  if (!homeKept || homeKept.who !== profileId) homeKept = {path: homePath(profileId), who: profileId, etag, text, value};
  return value;
};
/** Home as it was last read for `profileId`, unless something was watched here since: then it has to be asked. */
export const homeThere = (profileId: string): Home | null =>
  homeKept && homeKept.who === profileId && homeKept.gen === historyGen ? homeKept.value : null;
let libraryKept: Kept<Library> | null = null;
// NEVER MORE THAN ONE /api/home IN FLIGHT (docs/operations.md): a second ask
// while the first is on its way — a return to Home during a library refresh —
// shares its answer.
//
// …and never one that set out before the latest write to the watch history
// (cw-fix, 2026-11-19). Leaving the player sends its last save and brings
// Home back in the same moment; the Home read could reach the server first
// and come back with Continue Watching from before the episode (E3 where E4
// is next, the old spot on the bar) — and the TV's own Watch Next was written
// from that. A Home read now waits for the writes on their way (three
// seconds at most), and a read begun before a write is not shared after it.
// (with the title each is about, when it is about one)
const historyWrites = new Map<Promise<unknown>, string | undefined>();
// The newest save of each title (profile|title) that the server has not taken yet. `again` sends one that
// waits, at once.
type Unsaved = {profileId: string; at: number; again?: () => void};
const unsaved = new Map<string, Unsaved>();
/** The person said otherwise since: what still waits of these titles is not sent any more. */
const overruled = (profileId: string, itemIds: string[]) => itemIds.forEach(id => unsaved.delete(`${profileId}|${id}`));
let historyGen = 0;
const historyWrite = <T,>(p: Promise<T>, itemId?: string): Promise<T> => {
  historyGen++;
  historyWrites.set(p, itemId);
  const done = () => {
    historyWrites.delete(p);
  };
  p.then(done, done);
  return p;
};
/** A write whose outcome only the server knows: what is kept of the history (api.state) is not it any more. */
const historyChange = <T,>(p: Promise<T>, itemId?: string): Promise<T> => {
  lastState = null;
  return historyWrite(p, itemId);
};
/** Moves on every write to the watch history from this device (a progress
 *  save, a ✕ on Continue Watching, a mark): Home reads again after one. */
export const historyGeneration = (): number => historyGen;
const HISTORY_WAIT_MS = 3000;
/** When the writes on their way are done, or those of one title. Null: there are none.
 *  A save that did not arrive goes again first: the history is read with the place it holds. */
const historySettled = (itemId?: string): Promise<unknown> | null => {
  const waiting = [...unsaved.values()].filter(u => u.again && u.profileId === activeProfile);
  waiting.forEach(u => u.again!());
  if (waiting.length) return new Promise<void>(r => setTimeout(() => r(), 0)).then(() => historySettled(itemId));
  const on = [...historyWrites].flatMap(([p, of]) => (!itemId || !of || of === itemId ? [p] : []));
  return on.length ? Promise.race([Promise.allSettled(on), new Promise<void>(r => setTimeout(() => r(), HISTORY_WAIT_MS))]) : null;
};
let homeFlight: {path: string; who: string | null; gen: number; p: Promise<Home>} | null = null;
/** The read of Home that is on its way is not one to wait for: another server's, or of a start that failed (AppRoot.tsx). */
export const forgetHomeRead = () => {
  homeFlight = null;
};
const readHome = (path: string): Promise<Home> => {
  if (homeFlight && homeFlight.path === path && homeFlight.who === activeProfile && homeFlight.gen === historyGen) return homeFlight.p;
  const read = () =>
    readKept<Home>(path, homeKept, k => {
      homeKept = k;
    });
  const wait = historySettled();
  const gen = historyGen;
  const p: Promise<Home> = (wait ? wait.then(read) : read())
    .then(h => {
      // (homeThere: only of the read that is still wanted; the clearer below lets go of one set out as somebody else)
      if (homeFlight && homeFlight.p === p && homeKept && homeKept.value === h) homeKept.gen = gen;
      return h;
    })
    .finally(() => {
      if (homeFlight && homeFlight.p === p) homeFlight = null;
    });
  homeFlight = {path, who: activeProfile, gen, p};
  return p;
};
/** The Home this device holds of `profileId`: nothing is asked. */
export const homeNow = (profileId: string): Home | null => (homeKept?.who === profileId ? homeKept.value : null);
const readLibrary = (): Promise<Library> =>
  readKept<Library>('/api/library', libraryKept, k => {
    libraryKept = k;
  });
/** With the mark of the answer that is kept: 304 says it still holds. */
const ask = (path: string, etag?: string | null): Promise<Response> =>
  etag
    ? send(path, {headers: {'If-None-Match': etag}}, true).catch(e => {
        // An answer from the server (401, 500…) is the answer. Anything else — the line, or a network
        // stack that will not carry a conditional read — is asked once more the plain way, so this can
        // never be the reason a page stops refreshing.
        if (e instanceof ApiError && e.status !== 0) throw e;
        return send(path);
      })
    : send(path);
// What nearly every page asks for and is nearly always what it was: the history (hundreds of KB for
// somebody who watches a lot), My List, the downloads, the posters of one kind. Each is carried and read
// once, and kept once; asked again it is a 304 and THE SAME OBJECT, which draws nothing again.
const answers = new Map<string, {who: string | null; etag: string | null; value: unknown}>();
async function readAgain<T, A = T>(path: string, take: (answer: A) => T = a => a as unknown as T): Promise<T> {
  const who = activeProfile;
  const was = answers.get(path);
  const mine = was && was.who === who ? was : null;
  const res = await ask(path, mine?.etag);
  if (mine && res.status === 304) return mine.value as T;
  const value = take(await readJson<A>(res));
  answers.set(path, {who, etag: res.headers.get('etag'), value});
  return value;
}
// (the server's `?slim=1`: what a list draws, sorts and filters by)
const readShelf = (kind: 'movie' | 'show') =>
  readAgain(`/api/library?slim=1&type=${kind}`, (l: {movies?: HeroItem[]; shows?: HeroItem[]}) => {
    const items = (kind === 'show' ? l.shows : l.movies) || [];
    for (const i of items) i.source = 'downloaded';
    return items;
  });
async function readKept<T>(path: string, last: Kept<T> | null, keep: (k: Kept<T>) => void): Promise<T> {
  const who = activeProfile;
  const kept = last && last.path === path && last.who === who ? last : null;
  const res = await ask(path, kept?.etag);
  if (kept && res.status === 304) return kept.value;
  const text = await res.text();
  if (kept && text === kept.text) {
    kept.etag = res.headers.get('etag') || kept.etag;
    return kept.value;
  }
  let body: T;
  try {
    body = JSON.parse(text) as T;
  } catch {
    throw new ApiError(0, UNREADABLE);
  }
  const value = takeBlur(body);
  keep({path, who, etag: res.headers.get('etag'), text, value});
  return value;
}

// Home for one who has just heard that it changed (a title landed, a recommendation came or was waved off, the
// TV woke): a read on its way may be from before that. It is waited for, three seconds at most, and then Home is
// asked for again, once for all who came meanwhile.
const homeAfter = new WeakMap<Promise<Home>, Promise<Home>>(); // the read on its way -> the one after it
const readHomeAnew = (path: string): Promise<Home> => {
  const on = homeFlight;
  if (!on || on.path !== path || on.who !== activeProfile || on.gen !== historyGen) return readHome(path);
  let next = homeAfter.get(on.p);
  if (!next) {
    const over = on.p.then(() => {}, () => {});
    next = Promise.race([over, new Promise<void>(r => setTimeout(() => r(), HISTORY_WAIT_MS))]).then(() => {
      if (homeFlight === on) homeFlight = null;
      return readHome(path);
    });
    homeAfter.set(on.p, next);
  }
  return next;
};

/** [android-phone] The same reads and writes for the phone's own screens' calls that
 *  live beside them (phone/*): every header, timeout, error shape and 401 rule as above. */
export const apiRequest = <T>(path: string, options: RequestInit = {}) => request<T>(path, options);
export const apiPost = <T>(path: string, body: unknown) => post<T>(path, body);
export const apiOwnHeaders = (): Record<string, string> => ({...(token ? {'X-Profile-Token': token} : {}), ...(ownHeaders() || {})});
function post<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

// A small read cache: a screen the viewer is about to open is warmed while
// they still look at the last one (prefetch.ts), and a second visit costs
// nothing. Only reads whose answer barely changes are memoised; TTLs are
// short and library_updated (realtime.ts) drops what the library decides.
//
// BOUNDED. An expired entry used to leave only when the same key was asked
// again, so an evening of browsing kept every title a card had dwelt on (its
// metadata and its item), every catalogue page opened, every trailer answer.
// Each new entry now takes the expired ones out with it, and past MEMO_MAX
// the oldest go (a Map keeps insertion order). An entry that is dropped is
// only ever fetched again — never answered differently.
//
// EVERY ENTRY BELONGS TO THE PROFILE IT WAS ASKED AS (`who`). The server
// filters what it lists by profile — a kids profile's library is a different
// list — and the key is only the path, so an entry is never answered to
// anyone else: a kids profile entered within a minute of a grown-up was shown
// the grown-up's library list and first catalogue page (audit X7). The store
// is also emptied on every profile change (registerProfileCache, below); this
// check is what holds if a request slips in between.
const MEMO_MAX = 80;
// (`keep`: how long it stays for a caller that takes an older answer — itemToPlay)
type Memo = {at: number; ttl: number; keep: number; who: string | null; p: Promise<unknown>; v?: unknown};
const memoStore = new Map<string, Memo>();
// The profile's state as the server last gave it, and when (see api.state /
// api.stateIfFresh): a screen that has just read it need not make the next
// one wait for the same answer.
let lastState: {profileId: string; at: number; st: unknown} | null = null;
// …and the read on its way: shared, like Home's, unless something was written since it set out.
let stateFlight: {profileId: string; gen: number; p: Promise<ProfileState>} | null = null;
let stateNews = 0;

const kept = <T>(key: string): Promise<T> | null => {
  const hit = memoStore.get(key);
  return hit && hit.who === activeProfile && Date.now() - hit.at < hit.keep ? (hit.p as Promise<T>) : null;
};
// `known`: false for an answer that is also given when the server could not find out. It is asked again soon.
const UNKNOWN_MS = 30000;
type MemoOpts<T> = {fresh?: boolean; keep?: number; known?: (v: T) => boolean};
const memo = <T>(key: string, ttl: number, fn: () => Promise<T>, {fresh = false, keep = ttl, known}: MemoOpts<T> = {}): Promise<T> => {
  const hit = memoStore.get(key);
  const now = Date.now();
  if (hit && !fresh && hit.who === activeProfile && now - hit.at < hit.ttl) return hit.p as Promise<T>;
  const p = fn();
  memoStore.delete(key); // asked again: it goes back in at the young end
  for (const [k, v] of memoStore) if (now - v.at >= v.keep) memoStore.delete(k);
  while (memoStore.size >= MEMO_MAX) memoStore.delete(memoStore.keys().next().value as string);
  const it: Memo = {at: now, ttl, keep, who: activeProfile, p};
  memoStore.set(key, it);
  p.then(
    v => {
      it.v = v;
      if (known && !known(v)) it.ttl = it.keep = UNKNOWN_MS;
    },
    () => memoStore.delete(key), // a failure is never cached
  );
  return p;
};
/** What a read came to, for a page's first picture: at once, or not at all. */
const there = <T>(key: string): T | undefined => {
  const hit = memoStore.get(key);
  return hit && hit.who === activeProfile && Date.now() - hit.at < hit.keep ? (hit.v as T | undefined) : undefined;
};
export const forgetMemo = (prefix = '') => {
  for (const k of [...memoStore.keys()]) if (k.startsWith(prefix)) memoStore.delete(k);
};
// The library changed on the server: the reads it decides are forgotten — the
// library list, every library item, the places in its file a start and a seek
// go by (another version keeps the id), and the catalogue pages (their cards
// carry `inLibrary`). What it does not touch stays: a title's Cinemeta
// metadata, the genre lists, trailer answers, IMDb lookups, the changelog.
// (This used to empty the whole store, so every screen then read everything
// again from cold.)
export const forgetLibraryReads = () => {
  forgetMemo('library');
  forgetMemo('/api/item/');
  forgetMemo('/api/tv/');
  forgetMemo('/api/catalog');
};
/** Test-only. */
export const _memoInternals = {keys: () => [...memoStore.keys()], max: MEMO_MAX, clear: () => memoStore.clear()};
// A profile is left: nothing that was read as it stays (profileScope.ts).
registerProfileCache('api', () => {
  memoStore.clear();
  homeKept = null;
  libraryKept = null;
  answers.clear();
  homeFlight = null;
  lastState = stateFlight = null;
});

// ?caps=: this box's capability report (av.ts) — the answer then says how the file plays HERE
// (`play`). Unknown yet: asked without, as before.
const itemPath = (id: string, profileId?: string, exact = false) => {
  const caps = currentCapsId();
  const of = [profileId && `profile=${encodeURIComponent(profileId)}`, caps && `caps=${caps}`, exact && 'exact=1'].filter(Boolean);
  return `/api/item/${encodeURIComponent(id)}${of.length ? `?${of.join('&')}` : ''}`;
};

// Health-check one candidate URL without touching the global baseUrl. Short
// timeout: a dead LAN IP can otherwise hang for many seconds of SYN retries.
//
// GUARANTEED to settle within timeoutMs. The obvious version — await a fetch
// carrying an AbortController that a timer aborts — does NOT hold that
// guarantee on this platform: measured on the Streamer, a candidate whose SYN
// is black-holed (no RST, e.g. a LAN IP behind a firewall or gone off the
// network) leaves react-native's fetch pending forever, and calling abort()
// does not reject it. resolveServer then awaits a promise that never settles
// and the app hangs on a black loading screen with no way forward. Racing the
// fetch against a timer that RESOLVES false removes that failure mode: the ping
// always answers in time whether or not the underlying socket ever does.
//
// WHAT A SERVER SAID ABOUT ITSELF IS KEPT PER ADDRESS (pinged) and only the
// CHOSEN server's answer is applied (resolveServer). A ping used to write the
// sign-in mode and the blur flag straight into the globals, so an answer that
// arrived after its timeout — from an address that had been given up on —
// overwrote what the chosen server had said.
export type Pinged = {authMode: string | null; imgBlur: boolean; hosts: string[]};
const pinged = new Map<string, Pinged>();
const pingUrl = (url: string, timeoutMs = 2000): Promise<boolean> => {
  const ctrl = new AbortController();
  const t0 = Date.now();
  let settled = false;
  // /api/ping, NOT /api/home: ping is tiny, stays open in EVERY auth mode
  // (closed mode 401s /api/home, which made resolveServer declare a healthy
  // server dead), and reports the mode — captured here so boot has it free.
  const attempt = fetch(url.replace(/\/+$/, '') + '/api/ping', {signal: ctrl.signal})
    .then(async res => {
      settled = true;
      if (!res.ok) return false;
      try {
        const j = await res.json();
        const hosts: unknown = j && j.imgHosts;
        pinged.set(url, {
          authMode: j && typeof j.authMode === 'string' ? j.authMode : null,
          imgBlur: !!(j && j.imgBlur),
          hosts: Array.isArray(hosts) ? hosts.filter((h): h is string => typeof h === 'string' && LATER_ART_HOSTS.includes(h)) : [],
        });
      } catch {
        pinged.delete(url);
      }
      return true;
    })
    .catch(e => {
      settled = true;
      // [android-phone] why a ping failed, for the first-launch device check
      if (isPhone()) console.log(`[faststart] ping ${url} failed after ${Date.now() - t0}ms: ${String((e as Error)?.message || e).slice(0, 80)}`);
      return false;
    });
  const timeout = new Promise<boolean>(resolve =>
    setTimeout(() => {
      if (isPhone() && !settled) console.log(`[faststart] ping ${url} timed out after ${timeoutMs}ms`);
      // Best-effort cancel so a slow socket does not linger; the race is already
      // decided regardless of whether this actually aborts.
      try {
        ctrl.abort();
      } catch {}
      resolve(false);
    }, timeoutMs),
  );
  return Promise.race([attempt, timeout]);
};

// Find a live server. Returns the working URL (normalized) or null when nothing
// answers.
//
// SERVER_CANDIDATES ORDER IS THE PRIORITY, ALWAYS. The saved URL does not
// reorder it, and this is not a detail: a previous version sorted the remembered
// address to the front, so one outage was enough to make the failover permanent.
// Measured on the Streamer — both servers were briefly down, boot saved the
// remote, and every launch afterwards ran over the internet with the LAN sitting
// there healthy. The remembered URL is kept only so the first request has a base
// before this resolves; it is never a preference.
//
// IN ORDER, and never in parallel — the order, the waits and the first
// address's one second look are serverPick.ts (which says what each costs).
// Every call walks the list from the top: a Retry on the offline screen, and
// the next launch, start at the first address again, so a run that fell back
// to the second address is that run only.
export const resolveServer = async (_savedUrl?: string | null, onWait?: (round: number, spentMs: number) => void): Promise<string | null> => {
  const deps = {
    ping: pingUrl,
    // (not the time of day: a TV that was without power has it wrong until the network is up, and it is put
    // right in the middle of this very wait)
    now: () => performance.now(),
    sleep: (ms: number) => new Promise<void>(r => setTimeout(r, ms)),
    // [android-phone] a phone on mobile data gets twice the TV's waits
    scale: isPhone() ? 2 : 1,
  };
  // [android-phone] the app keeps asking while its network wakes up (serverPick.ts
  // pickServerPatiently). The TV too (Mi TV regression pass, 2026-10-29): with one
  // round, a box opened while its Wi-Fi was still joining — or a server back a few
  // seconds later — showed "Can't reach Aurora" after 0.7 s and stayed there until
  // Retry; now it says "Still connecting…" and walks in once the server answers.
  const url = await pickServerPatiently(SERVER_CANDIDATES, {...deps, onWait});
  // what THIS server said — not whichever answered last
  if (url) believe(pinged.get(url));
  return url;
};
/** What a server said about itself when it was pinged in this run. */
export const saidBy = (url: string): Pinged | null => pinged.get(url) || null;
/** That, taken as true: after the ping, or (as the box kept it) until the ping is back. */
export const believe = (said: Pinged | null | undefined) => {
  if (said?.authMode) authMode = said.authMode;
  serverBlurs = !!said?.imgBlur;
  serverArtHosts = new Set(said?.hosts || []);
};

// Absolute URL for an image/stream path the server returns as root-relative
// (e.g. "/img/meta/x"). Remote http(s) URLs (metahub posters) pass through.
export function assetUrl(pathOrUrl: string | null | undefined): string | null {
  if (!pathOrUrl) return null;
  // (file: a copy saved on the phone)
  if (/^(https?|file):\/\//.test(pathOrUrl)) return pathOrUrl;
  return baseUrl + pathOrUrl;
}

// An <Image> source for a server asset, session header included. In closed
// mode /img/* requires X-Session like everything else; remote URLs (metahub
// posters) pass through with no header — they would neither need nor want it.
// Callers that already hold an assetUrl() STRING can pass it here too: the
// base-url prefix identifies it as ours.
export type ImgSource = {uri: string; headers?: Record<string, string>};
export function imgSrc(pathOrUrl: string | null | undefined): ImgSource | null {
  const uri = assetUrl(pathOrUrl);
  if (!uri) return null;
  // (X-Profile: the kids gate covers the stills and frames cut from a film)
  const headers = ownHeaders();
  if (headers && baseUrl && uri.startsWith(baseUrl)) return {uri, headers};
  return {uri};
}

// ---- artwork at the size it is drawn ------------------------------------
// The website's artUrl (public/js/ui.js), for the TV. Every picture used to
// be fetched at full size (TMDB w500, metahub's posters, 1920px backdrops)
// and then re-encoded ON THE BOX by `resizeMethod="resize"` — Fresco's JPEG
// transcoder on a background thread — before being decoded a second time.
// The server already makes width variants (src/lib/imgvariant.js), cached:
// ask it for the pixels the card actually draws, and the box decodes a
// picture that is already the right size. Same addresses as the site's, so
// the site and the TV share one set of cached variants.
//
// The server's ladder (imgvariant.js LADDER), kept in step: a request is
// snapped UP to one of these, never down, so the picture always covers the
// box it was asked for.
export const ART_LADDER = [256, 360, 480, 640, 800, 960, 1280, 1600, 1920];
// Hosts the server proxies and caches (/img/ext — its allow-list).
const PROXY_ART_HOSTS = new Set([
  'image.tmdb.org',
  'images.metahub.space',
  'live.metahub.space',
  'static.tvmaze.com',
  'commons.wikimedia.org',
  'upload.wikimedia.org',
]);
// Hosts a NEWER server also proxies. A picture from one of these goes through
// /img/ext only when the server this run is talking to says so (/api/ping
// `imgHosts`): an older server answers 403 for a host it does not know, and
// the picture would be missing instead of merely unsized.
//  - episodes.metahub.space: the episode stills on a show's title page. They
//    were fetched from the internet at 780 px and re-encoded on the box, per
//    episode card; proxied, they arrive from the server at the drawn width.
const LATER_ART_HOSTS = ['episodes.metahub.space'];
let serverArtHosts = new Set<string>();

// Whether the server can pre-blur art (?blur=, reported by /api/ping). An
// older server ignores the parameter and would hand back a SHARP picture,
// so the billboard keeps blurring on the box until the server says it can.
let serverBlurs = false;
export const serverCanBlur = () => serverBlurs;

// Device pixels for a box `dp` wide, snapped up onto the ladder; null when it
// is wider than the ladder goes (the original is the right picture then).
export const artPx = (dp: number): number | null => {
  const px = Math.ceil(dp * PixelRatio.get());
  for (const step of ART_LADDER) if (px <= step) return step;
  return null;
};

// The address that asks the server for `px` wide (and optionally `blur`
// source pixels of Fresco's box blur, done server-side). Null when this
// picture cannot be sized: stills, frames, a host the server does not proxy,
// or a width off the ladder — the caller then uses the plain address.
export function artPath(pathOrUrl: string | null | undefined, px: number | null, blur = 0): string | null {
  if (!pathOrUrl || typeof pathOrUrl !== 'string' || !px) return null;
  const q = `w=${px}${blur > 0 ? `&blur=${blur}` : ''}`;
  if (pathOrUrl.startsWith('/img/')) {
    // library covers, cached metadata posters and the backup poster chain;
    // stills/frames are cut on demand and stay as they are
    if (/^\/img\/(?:meta\/)?[A-Za-z0-9._-]+$/.test(pathOrUrl)) return `${pathOrUrl}?${q}`;
    if (/^\/img\/poster\/tt\d+(?:\?|$)/.test(pathOrUrl)) return `${pathOrUrl}${pathOrUrl.includes('?') ? '&' : '?'}${q}`;
    return null;
  }
  if (!pathOrUrl.startsWith('https://')) return null;
  const host = (/^https:\/\/([^/?#]+)/.exec(pathOrUrl) || [])[1];
  if (!host || !(PROXY_ART_HOSTS.has(host) || serverArtHosts.has(host))) return null;
  // (2: the pictures behind titles are larger since 1.16; a TV that kept the small one asks again)
  return `/img/ext?u=${encodeURIComponent(pathOrUrl)}&${q}${pathOrUrl.includes('/background/') ? '&v=2' : ''}`;
}

// An <Image> source for a picture drawn `dp` wide. `sized` says the server
// was asked for that width — the decode is then already the drawn size and
// `resizeMethod="resize"` (a re-encode on the box) has nothing left to do.
export function artSrc(pathOrUrl: string | null | undefined, dp: number): {src: ImgSource | null; sized: boolean} {
  const sized = artPath(pathOrUrl, artPx(dp));
  return sized ? {src: imgSrc(sized), sized: true} : {src: imgSrc(pathOrUrl), sized: false};
}

// What a request the JS `fetch` wrapper does NOT make must carry to be
// recognised by the server: the session (closed mode's wall) and the profile
// (the kids gate). Undefined when there is neither.
function ownHeaders(): Record<string, string> | undefined {
  if (!session && !activeProfile) return undefined;
  const h: Record<string, string> = {};
  if (session) h['X-Session'] = session;
  if (activeProfile) h['X-Profile'] = activeProfile;
  return h;
}

// The same, for the video element: react-native-video forwards source.headers
// to ExoPlayer's data source, which is what lets /stream/* through the wall.
// X-Profile is what makes /stream/* refuse an over-age title to a kids profile.
// X-Aurora-Viewer: one random value per run of the app, on the player's reads
// AND on its goodbye (playBye / torrentBye). They go out through two HTTP
// stacks with two user agents (ExoPlayer, fetch); without a shared tag the
// server's "whose goodbye is it" (src/lib/viewer.js) saw two viewers on an
// open server, and the goodbye stopped nothing. It names this run of this
// app to this server and nothing else.
const VIEWER_TAG = `tv${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
export function mediaHeaders(): Record<string, string> {
  return {...(ownHeaders() || {}), 'X-Aurora-Viewer': VIEWER_TAG};
}

export const api = {
  profiles: () => request<Profile[]>('/api/profiles'),
  // `pin`: the household PIN. It opens a profile that has no password once
  // the house has a kids profile — the server answers 401 {pinRequired:true}
  // when it wants one.
  unlock: (id: string, password: string, pin?: string) =>
    post<{
      ok?: boolean;
      token?: string;
      error?: string;
      awayDays?: number;
      // Unlocking a CLAIMED profile verifies its sign-in password, so the
      // server signs the device in on the spot (the zero-UI migration that
      // makes the later flip to closed free). Store these when present.
      session?: string;
      user?: SigninUser;
      // see SigninResult.mustReset
      mustReset?: boolean;
    }>(
      `/api/profiles/${id}/unlock`,
      pin ? { password, pin } : { password },
    ),
  // A new password for a profile: needs the current one, and ends every
  // unlock token and session of the profile. When the reset was FORCED (the
  // credential sent — X-Session / X-Profile-Token — is a restricted one) the
  // answer hands this device its fresh credentials: `token` always, `session`
  // (+ `user`) when the profile signs in, `passwordReset: "done"`. Refusals:
  // 401 the current password is wrong, 400 with `code` "same" (that is the
  // old password) or "needed", 429 too many attempts.
  setPassword: (id: string, newPassword: string, currentPassword: string) =>
    post<{ok?: boolean; error?: string; token?: string; session?: string; user?: SigninUser; passwordReset?: string}>(
      `/api/profiles/${id}/password`,
      {newPassword, currentPassword},
    ),
  // ---- children mode (2026-11-11, childMode.ts, docs/children-mode.md) ----
  childMode: (id: string) => request<ChildModeView>(`/api/profiles/${encodeURIComponent(id)}/child-mode`),
  // { maxAge } (one click once the passcode is set), + newPasscode the first
  // time, + passcode to raise the age. Throws ApiError (the server's words).
  childModeOn: (id: string, body: {maxAge: number; newPasscode?: string; passcode?: string}) =>
    post<{ok: boolean; profile: Profile; childMode: ChildModeView}>(`/api/profiles/${encodeURIComponent(id)}/child-mode`, body),
  childModeOff: (id: string, passcode: string) =>
    post<{ok: boolean; profile: Profile; childMode: ChildModeView}>(`/api/profiles/${encodeURIComponent(id)}/child-mode/off`, {passcode}),
  // { password } | { googleToken }
  childModeForgot: (id: string, body: {password?: string; googleToken?: string}) =>
    post<{ok: boolean; profile: Profile; childMode: ChildModeView}>(`/api/profiles/${encodeURIComponent(id)}/child-mode/forgot`, body),
  // ---- kids profiles ----
  // Does leaving this kids profile take a passcode, its own or the household's?
  kidsStatus: (profile: string) => request<{pinSet: boolean; guard?: boolean}>(`/api/kids/status?profile=${encodeURIComponent(profile)}`),
  // Leaving the kids profile this TV is in: the server checks the PIN. Throws
  // ApiError 401 (wrong PIN — the message is the server's) or 429 (too many
  // tries). The TV names the profile; it carries no cookie lock.
  kidsExit: (pin: string, profile: string) =>
    post<{ok: boolean}>('/api/kids/exit', {pin, profile}),
  // slim=1: no episode trees or track lists. A shelf draws posters and titles,
  // and Detail/Player fetch /api/item for the rest — so those fields were 60% of
  // a 450 KB payload that this device had to pull over wifi and parse on launch.
  home: (profileId: string, anew = false) =>
    (anew ? readHomeAnew : readHome)(homePath(profileId)),
  /** Everything about everything that is here: the phone's. A television asks `shelf`. */
  library: (fresh = false) => memo('library', 60000, readLibrary, {fresh}),
  shelf: (kind: 'movie' | 'show', fresh = false) => memo(`library:${kind}`, 60000, () => readShelf(kind), {fresh}),
  setPreferences: (profileId: string, likedGenres: string[]) =>
    post<{ ok: boolean }>(`/api/profiles/${profileId}/preferences`, { likedGenres }),
  // What this person said about titles; whether anything is known of them yet; and the liked list as a
  // whole, for an old pick the server knows only by the library's number.
  taste: (profileId: string) => request<{liked: SaidTitle[]; disliked: SaidTitle[]}>(`/api/profiles/${profileId}/taste`),
  tasteNew: (profileId: string) => request<{fresh?: boolean}>(`/api/profiles/${profileId}/taste?new=1`),
  setTaste: (profileId: string, liked: SaidTitle[]) => post<{liked: SaidTitle[]}>(`/api/profiles/${profileId}/taste`, {liked}),
  // Posters to say something about, and an answer (server: routes/profiles.js).
  // An answer's reply carries the next `n` cards, chosen knowing it; verdict
  // null takes an answer back (Undo sends the one the title had before).
  tasteDeck: (profileId: string, n: number, queued: string[] = []) =>
    request<{cards: TasteCard[]; goal: number; more: number; counts: Record<Verdict, number>}>(
      `/api/profiles/${profileId}/taste/deck?n=${n}${queued.length ? `&queued=${queued.map(encodeURIComponent).join(',')}` : ''}`,
    ),
  tasteAnswer: (
    profileId: string,
    body: {imdbId: string; id?: string; title: string; verdict: Verdict | null; queued?: string[]; n?: number},
  ) =>
    post<{verdict: Verdict | null; was: Verdict | null; counts: Record<Verdict, number>; cards: TasteCard[]}>(
      `/api/profiles/${profileId}/taste/answer`,
      body,
    ),
  // The profile's own small fields. The TV only ever sends `prefs` — the
  // server takes the keys it knows by name (profiles.js update) and leaves the
  // rest of the profile alone. A `null` value clears that key.
  updateProfile: (profileId: string, fields: {prefs: Record<string, string | boolean | null>}) =>
    request<Profile>(`/api/profiles/${profileId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(fields),
    }),
  // The IMDb id for a LIBRARY title, so one detail page can offer both the local
  // copy and the stream sources (which are all keyed by IMDb id). Added to the
  // server in the same commit that unified the site's detail page.
  imdbFor: (type: 'movie' | 'show', title: string, year?: number | null) => {
    const path =
      `/api/imdb-for?type=${encodeURIComponent(type)}&title=${encodeURIComponent(title)}` +
      (year ? `&year=${encodeURIComponent(String(year))}` : '');
    return memo(path, 30 * 60000, () => request<{ imdbId: string | null }>(path), {known: r => !!r.imdbId});
  },
  // One page of a Browse category. Paged SERVER-side and per genre, which is the
  // whole point: the old client fetched a fixed slice of trending and filtered it
  // locally, so a niche genre came back with three titles and "load more" was a
  // lie. `page` is 0-based; `hasMore` says whether asking again is worth it.
  catalog: (params: {
    type: 'movie' | 'show';
    category: string;
    genre?: string | null;
    page?: number;
  }) => {
    const q = new URLSearchParams({
      type: params.type,
      category: params.category,
      page: String(params.page ?? 0),
    });
    if (params.genre) q.set('genre', params.genre);
    const path = `/api/catalog?${q.toString()}`;
    // Only the first page is memoised — that is the one prefetch warms.
    // (`failed`: the catalogue did not answer the server, so this is not the end of it and is not kept)
    const run = () =>
      request<{items: HeroItem[]; page: number; hasMore: boolean; failed?: boolean}>(path).then(r => {
        if (r.failed) forgetMemo(path);
        return r;
      });
    return (params.page ?? 0) === 0 ? memo(path, 60000, run) : run();
  },
  // "More like this" for one title — the server's row, the same one the website
  // shows (src/media/similar.js). With a profile it comes back in that
  // person's order, without what they have already watched.
  similar: (type: 'movie' | 'series', imdbId: string, profileId?: string | null) => {
    const path =
      `/api/discover/similar/${type}/${encodeURIComponent(imdbId)}` +
      (profileId ? `?profile=${encodeURIComponent(profileId)}` : '');
    return memo(path, 10 * 60000, () =>
      request<{ items: HeroItem[]; source?: string; personalised?: boolean }>(path),
      {known: r => !!r.items?.length},
    );
  },
  // The films the catalogue files together ("The Before Trilogy").
  collection: (imdbId: string) => {
    const path = `/api/discover/collection/movie/${encodeURIComponent(imdbId)}`;
    return memo(path, 10 * 60000, () => request<{collection: {name: string; items: HeroItem[]} | null}>(path));
  },
  // The genres the catalog can actually serve, so the picker never offers one
  // that comes back empty.
  // Kept for the day: the page has its words with its first picture (genresThere), and they are read again behind it.
  catalogGenres: (type: 'movie' | 'show') => {
    const key = `genres:${type}`;
    const run = () =>
      request<{genres: string[]}>(`/api/catalog/genres?type=${encodeURIComponent(type)}`).then(r => {
        if (!r.genres?.length) forgetMemo(key); // (the server has none yet)
        return r;
      });
    return memo(key, 10 * 60000, run, {keep: 24 * 3600000});
  },
  genresThere: (type: 'movie' | 'show') => there<{genres: string[]}>(`genres:${type}`)?.genres,
  // The AI tab (src/routes/ai.js). status says whether a key is configured.
  aiStatus: () => request<{enabled: boolean}>('/api/ai/status'),
  // `fresh`: Try again — skip the server's day-long cache for this question.
  aiRecommend: (vibe: string, mix: number, era: string, length: string, fresh = false) =>
    request<{items: HeroItem[]; cached?: boolean}>('/api/ai/recommend', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({vibe, mix, era, length, fresh}),
    }),
  discoverSearch: (q: string) =>
    request<Discover>(`/api/discover/search?q=${encodeURIComponent(q)}`),
  // The one ranked search, the same the website uses. Without `wait` the
  // server answers from memory at once (`pending`: the catalogue has more);
  // with it, after the live catalogue and the related row. `pin`: the card
  // that is first on screen stays first unless something matches better.
  // `voice`: q is what the microphone heard (the server tidies it, media/spoken.js).
  // `ahead`: from memory only, for a letter that may not be the last. `signal`: once aborted, no answer comes.
  searchAll: (q: string, o: {wait?: boolean; ahead?: boolean; commit?: boolean; voice?: boolean; pin?: string | null; profileId?: string; signal?: AbortSignal} = {}) =>
    request<SearchAnswer>(
      `/api/search?v=2&q=${encodeURIComponent(q)}${o.wait ? '&wait=1' : o.ahead ? '&ahead=1' : ''}${o.commit ? '&commit=1' : ''}${o.voice ? '&voice=1' : ''}` +
        `${o.pin ? `&pin=${encodeURIComponent(o.pin)}` : ''}${o.profileId ? `&profile=${encodeURIComponent(o.profileId)}` : ''}`,
      {signal: o.signal},
    ),
  searchSuggest: (q: string, profileId?: string) =>
    request<{suggestions: SearchSuggestion[]}>(
      `/api/search/suggest?v=2&limit=6&q=${encodeURIComponent(q)}${profileId ? `&profile=${encodeURIComponent(profileId)}` : ''}`,
    ),
  // Recent searches, kept per profile on the server (the website's list too).
  recentSearches: (profileId: string) => request<{items: string[]}>(`/api/profiles/${profileId}/searches`),
  addRecentSearch: (profileId: string, q: string) => post<{items: string[]}>(`/api/profiles/${profileId}/searches`, {q}),
  removeRecentSearch: (profileId: string, q?: string) =>
    request<{items: string[]}>(`/api/profiles/${profileId}/searches`, {
      method: 'DELETE',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(q == null ? {} : {q}),
    }),
  // "Popular in this house": what the household has been watching lately.
  popular: (profileId: string) => memo('library:popular', 5 * 60000, () => request<{items: HeroItem[]}>(`/api/popular?profile=${encodeURIComponent(profileId)}`)),
  discoverMeta: (type: 'movie' | 'series', imdbId: string) =>
    memo(`meta:${type}:${imdbId}`, 10 * 60000, () =>
      request<DiscoverMeta>(`/api/discover/meta/${type}/${imdbId}`),
    ),
  // Which trailer to play (src/media/trailers.js): Apple's HLS, or YouTube keys
  // for the TV to resolve itself (trailers.ts), or none. Memoised a while — the
  // answer barely changes and the hero asks again on every pass.
  trailer: (imdbId: string, type: 'movie' | 'show') =>
    memo(`trailer:${type}:${imdbId}`, 30 * 60000, () =>
      request<TrailerAnswer>(`/api/trailer?imdbId=${encodeURIComponent(imdbId)}&type=${type}`),
    ),
  trailerReport: (body: {imdbId?: string | null; source: string; stage: 'resolve' | 'play'; why: string; id?: string}) =>
    post<unknown>('/api/trailer/report', body),
  // `fresh` bypasses the memo — Detail asks for that after a download lands.
  // `exact`: this very file, whichever of its title this person chose (a party watches one and the same).
  item: (id: string, profileId?: string, fresh = false, exact = false) => {
    const path = itemPath(id, profileId, exact);
    return memo(path, 45000, () => request<Item>(path), {fresh, keep: 600000});
  },
  /** The same, when it was read within ten minutes (a change in the library forgets it): at once, or not at all. */
  itemThere: (id: string, profileId?: string) => there<Item>(itemPath(id, profileId)),
  // For the player: what a page read within ten minutes (a change in the library forgets it), unless
  // it said the file cannot be played.
  itemToPlay: async (id: string, profileId: string, exact = false): Promise<Item> => {
    const was = await kept<Item>(itemPath(id, profileId))?.catch(() => null);
    if (was && was.videoUrl && !was.unavailable && (!exact || was.id === id)) return was;
    return api.item(id, profileId, !!was, exact);
  },
  // "Play this file from now on", wherever the title is opened (media/versions.js).
  chooseVersion: (profileId: string, itemId: string) =>
    post<{ok: boolean}>(`/api/profiles/${profileId}/version`, {itemId}).then(r => {
      forgetMemo('/api/item/');
      return r;
    }),
  // (kept with the history: a read of it that set out before is not the answer after it)
  rate: (profileId: string, itemId: string, stars: number) =>
    historyChange(post<{ratings: Record<string, number>}>(`/api/profiles/${profileId}/rating`, {itemId, stars}), itemId),
  /** "How was it?" at the end: may this title be asked about? A yes counts; once each, on any screen. */
  mayAskHow: (profileId: string, itemId: string) => post<{ask: boolean}>(`/api/profiles/${profileId}/verdict`, {itemId, ask: true}),
  /** The answer, kept as stars. `itemId` is what was playing; the server knows its title. */
  sayHow: (profileId: string, itemId: string, verdict: How) => post<{stars: number}>(`/api/profiles/${profileId}/verdict`, {itemId, verdict}),
  // Read after the writes on their way, as Home is: leaving a film sends its last save and brings its
  // page back in the same moment, and the page showed, and Resume went to, the place from before a seek.
  // `of`: the one title whose place is wanted (the player's). What is being saved of another is not waited for.
  state: (profileId: string, of?: string): Promise<ProfileState> => {
    if (stateFlight && stateFlight.profileId === profileId && stateFlight.gen === historyGen) return stateFlight.p;
    const read = async () => {
      const gen = historyWrites.size ? -1 : historyGen;
      const told = stateNews;
      const st = await readAgain<ProfileState>(`/api/profiles/${profileId}/state`);
      // (an answer from beside a write may be from before it: what is kept knows better)
      if (gen === historyGen && told === stateNews) lastState = {profileId, at: Date.now(), st};
      return st;
    };
    const wait = historySettled(of);
    const p: Promise<ProfileState> = (wait ? wait.then(read) : read()).finally(() => {
      if (stateFlight?.p === p) stateFlight = null;
    });
    // (one that did not wait for them all is for its asker alone)
    if (!of || !historyWrites.size) stateFlight = {profileId, gen: historyGen, p};
    return p;
  },
  // The state a screen read from the server within the last `maxAgeMs`, or
  // null. The title page reads it to draw Play / Resume; the player, opened
  // from that page a moment later, starts from the same answer instead of
  // asking again before it may begin (one round trip, on every start).
  // Forgotten the moment anything is written to it (historyChange; a saved place is written into it).
  stateIfFresh: (profileId: string, maxAgeMs: number): ProfileState | null =>
    lastState && lastState.profileId === profileId && (shut?.of === profileId || Date.now() - lastState.at <= maxAgeMs)
      ? (lastState.st as ProfileState)
      : null,
  // The same, however old: a guess at the place, while the server is asked.
  stateKept: (profileId: string): ProfileState | null => (lastState && lastState.profileId === profileId ? (lastState.st as ProfileState) : null),
  forgetState: () => {
    lastState = null;
  },
  /** The next one who asks for the history asks the server: something was watched on another device (a read on
   *  its way may be from before that), or that read hangs, or went to another server. What is kept is only a
   *  guess now (stateKept). */
  stateAnew: () => {
    stateNews++;
    stateFlight = null;
    if (lastState) lastState = {...lastState, at: 0};
  },
  // A position this app has just saved, written into the state it keeps (in
  // place of forgetting it all): the one row it changed is the one row that
  // was stale. The player starting the NEXT episode reads the same state
  // without another round trip for it (streaming round 2), and a title opened
  // again a moment later still resumes where it was just left. Finished is what
  // the server will call it: a film seen before and begun again is not, one
  // whose credits the server knew to have begun still is, further on in them.
  noteProgress: (profileId: string, itemId: string, position: number, duration: number) => {
    if (!lastState || lastState.profileId !== profileId) return;
    const st = lastState.st as ProfileState;
    const was = st.progress?.[itemId];
    const seen = position / duration;
    const finished = seen > 0.95 || (!!was?.finished && seen >= was.position / was.duration);
    lastState = {...lastState, st: {...st, progress: {...(st.progress || {}), [itemId]: {...was, position, duration, finished, updatedAt: Date.now()}}}};
  },
  // The player's start-up tuning, as this server's admin set it (the
  // server's lib/tvtuning.js). {} — or no answer at all, from a server that
  // predates it — keeps the app's own values. See playback/tuning.ts.
  tvTuning: () => request<Record<string, unknown>>('/api/tv/tuning'),
  // A library file's keyframe times (the server's lib/tvkeys.js): the player
  // lands a resume on one (playback/keyframes.ts). Kept 10 minutes — a file's
  // keyframes do not move; a server that predates the route answers 404.
  keyframes: (id: string) =>
    memo(`/api/tv/keyframes/${encodeURIComponent(id)}`, 600000, () =>
      request<{v: number; keys: number[] | null}>(`/api/tv/keyframes/${encodeURIComponent(id)}`),
    ),
  // Which bytes a start at `at` seconds reads, and the keyframes around it (playback/ahead.ts).
  // `packed`: of the film as its address with ?pk=1 gives it (playback/way.ts).
  start: (id: string, at: number, packed: boolean) => {
    const path = `/api/tv/start/${encodeURIComponent(id)}?at=${Math.floor(at)}${packed ? '&pk=1' : ''}`;
    return memo(path, 600000, () => request<unknown>(path));
  },
  // Hide a show's synthesized "up next" card. clearProgress can't (the card's
  // id is the NEXT episode's; the progress row lives under the previous one).
  dismissUpNext: (profileId: string, showId: string, episodeId: string) =>
    historyWrite(
      post<{ ok: boolean }>(`/api/profiles/${profileId}/upnext-dismiss`, {
        showId,
        episodeId,
      }),
    ),
  // "Back on the pile" — the site's Mark-unwatched.
  clearProgress: (profileId: string, itemId: string) =>
    historyChange(
      request<{ ok: boolean }>(
        `/api/profiles/${profileId}/progress/${encodeURIComponent(itemId)}`,
        { method: 'DELETE' },
      ).then(r => {
        overruled(profileId, [itemId]);
        return r;
      }),
    ),
  // Mark watched / unwatched by hand (src/routes/profiles.js /progress/mark):
  // never read as "watched it just now" — no smart download of the next
  // episode, no Continue Watching bump. Unwatched puts back what the mark
  // replaced. One call for a whole season.
  markWatched: (profileId: string, items: MarkEntry[]) =>
    historyChange(
      post<{ok: boolean; count: number}>(`/api/profiles/${profileId}/progress/mark`, {items}).then(r => {
        overruled(profileId, items.map(i => i.itemId));
        return r;
      }),
    ),
  // Everything this person has watched, one line per film or show; one line gone, or (no key) all of it.
  watchHistory: (profileId: string) => request<{items: WatchedTitle[]}>(`/api/profiles/${profileId}/watch-history`),
  forgetHistory: (profileId: string, key?: string) =>
    historyChange(request<{ok: boolean}>(`/api/profiles/${profileId}/watch-history${key ? `/${encodeURIComponent(key)}` : ''}`, {method: 'DELETE'})),
  // What a saved copy played with no server (phone/offline/store.ts): the
  // server records each sitting once (by reportId), bounded (telemetry.addOfflinePlay).
  reportWatched: (
    profileId: string,
    reports: {reportId: string; label: string; played: number; position: number; duration: number; firstAt: number; lastAt: number}[],
    device?: {build?: string; model?: string},
  ) =>
    post<{ok: boolean; results: {reportId: string; ok?: boolean; error?: string}[]}>(`/api/profiles/${profileId}/watched`, {
      reports: reports.map(r => ({reportId: r.reportId, label: r.label, played: r.played, position: r.position, duration: r.duration, firstAt: r.firstAt, lastAt: r.lastAt})),
      device,
    }),
  saveProgress: (
    profileId: string,
    itemId: string,
    position: number,
    duration: number,
    // The play-item, for `torrent|…` ids only. The server keeps it in
    // `streamItems` and Continue Watching SKIPS any torrent entry that has none
    // (src/profiles.js) — so without this a stream watched on the TV never
    // reappeared anywhere, and one resumed from the web lost its poster the
    // moment the TV saved over it. Same `item` field the browser client sends.
    item?: Record<string, unknown>,
    // `at`: when the position was really reached, for a save sent late (the
    // phone's offline queue) — the server drops one older than the history
    // it holds; `undo`: the Undo of a ✕ on Continue Watching.
    // `sentAt`: this device's clock as it sends (the server reads how long ago
    // `at` was from the two, whatever this clock is off by).
    extra?: {at?: number; sentAt?: number; undo?: boolean},
  ) => {
    // [round 3] a save that did not arrive (no line, a 502) goes again, as of
    // the moment it was made, unless a newer save of this title went since
    // (progressRetry.ts). When that did not help either it stays, and goes
    // before the history is read the next time (historySettled).
    const key = `${profileId}|${itemId}`;
    const madeAt = extra && extra.at && extra.at > 0 ? extra.at : Date.now();
    const mine: Unsaved = {profileId, at: madeAt};
    if (!((unsaved.get(key)?.at || 0) > madeAt)) unsaved.set(key, mine);
    const newest = () => unsaved.get(key) === mine;
    const pause = (ms: number) =>
      new Promise<boolean>(r => {
        const go = (early: boolean) => {
          clearTimeout(timer);
          mine.again = undefined;
          r(early);
        };
        const timer = setTimeout(go, ms, false);
        mine.again = () => go(true);
      });
    // (a late one may not be the newest any more: the server knows)
    const write = extra ? historyChange : historyWrite;
    return withSaveRetry(
      n =>
        write(
          post<{ ok: boolean; stale?: boolean }>(`/api/profiles/${profileId}/progress`, {
            itemId,
            position,
            duration,
            item,
            ...(extra && extra.at && extra.at > 0
              ? {at: extra.at, ...(extra.sentAt ? {sentAt: n > 0 ? Date.now() : extra.sentAt} : {})}
              : n > 0
              ? {at: madeAt, sentAt: Date.now()}
              : {}),
            ...(extra && extra.undo ? {undo: true} : {}),
          }),
          itemId,
        ),
      newest,
      pause,
    ).then(
      r => {
        if (newest()) unsaved.delete(key);
        return r;
      },
      e => {
        if (newest()) {
          // (refused, or an Undo that was said not to have worked: over)
          if (!retryableSave(e) || extra?.undo) unsaved.delete(key);
          else
            mine.again = () => {
              unsaved.delete(key);
              api.saveProgress(profileId, itemId, position, duration, item, {at: madeAt, sentAt: Date.now()}).catch(() => {});
            };
        }
        throw e;
      },
    );
  },
  // Torrent sources for a title (movie) or episode (series). `title` is the
  // IMDb id; the server does the ranking (BEST/CAM/dubbed) and caps the list.
  torrentSources: (params: {
    type: 'movie' | 'series';
    title: string;
    year?: number | null;
    season?: number | null;
    episode?: number | null;
  }) => {
    const q = new URLSearchParams({ type: params.type, title: params.title });
    if (params.year) q.set('year', String(params.year));
    if (params.season) q.set('season', String(params.season));
    if (params.episode) q.set('episode', String(params.episode));
    const caps = currentCapsId(); // each source's `play` on this box (av.ts)
    if (caps) q.set('caps', caps);
    // Kept a minute and a half: a press on an episode asks for its sources to
    // pick the best one, and the sources list opened a moment later (a hold,
    // the Sources pill) is the same question — it opens filled instead of
    // searching again. Seeder counts do not move in that time.
    const path = `/api/torrents/sources?${q.toString()}`;
    // `release` (a film): has it really come out, and is there a good copy —
    // one sentence to print as it is (src/media/releasestatus.js).
    return memo(path, 90000, () => request<{ imdbId: string; streams: Stream[]; release?: ReleaseStatus | null }>(path));
  },
  // What this box can play (av.ts reportCaps, once per launch) → its id.
  postCaps: (report: unknown) => post<{id?: string}>('/api/caps', report),
  torrentStatus: (infoHash: string) =>
    request<TorrentStatus>(`/api/torrents/status/${infoHash}`),
  torrentSubtitles: (
    type: 'movie' | 'series',
    imdbId: string,
    season?: number | null,
    episode?: number | null,
    release?: string | null,
  ) => {
    const q = new URLSearchParams();
    if (season) q.set('season', String(season));
    if (episode) q.set('episode', String(episode));
    if (release) q.set('release', String(release).slice(0, 200));
    const qs = q.toString();
    return request<{ subtitles: SubtitleTrack[] }>(
      `/api/torrents/subtitles/${type}/${imdbId}${qs ? `?${qs}` : ''}`,
    );
  },
  // Every download job the server knows about. The Sources screen keys these by
  // `infoHash:fileIdx` so a row can say "saved / downloading / queued" instead of
  // looking identical to the forty torrents around it.
  downloads: () => request<DownloadJob[]>('/api/downloads'),
  xray: (q: XrayQuery) => {
    const p = new URLSearchParams();
    if (q.itemId) p.set('itemId', q.itemId);
    if (q.type) p.set('type', q.type);
    if (q.imdbId) p.set('imdbId', q.imdbId);
    if (q.season) p.set('season', String(q.season));
    if (q.episode) p.set('episode', String(q.episode));
    return request<XrayData>(`/api/xray?${p.toString()}`);
  },
  // A person, by what X-Ray handed out for them ("tmdb:525") or by name
  // ("name:Bryan Cranston") with the title they were pressed on.
  person: (id: string, o: {of?: string | null; type?: 'movie' | 'series' | null; profile?: string | null} = {}) => {
    const p = new URLSearchParams();
    if (o.of) p.set('of', o.of);
    if (o.type) p.set('type', o.type);
    if (o.profile) p.set('profile', o.profile);
    return request<PersonData>(`/api/person/${encodeURIComponent(id)}?${p.toString()}`);
  },
  // Request a download-to-server. It starts immediately unless the server is
  // low on disk space, in which case `needsApproval` comes back true and an
  // admin has to approve it.
  requestDownload: (fields: Record<string, unknown>) =>
    post<{
      job?: unknown;
      error?: string;
      duplicate?: boolean;
      alreadyAvailable?: unknown;
      needsApproval?: boolean;
    }>('/api/downloads', fields),
  // ---- sign-in (prompt 10) ----
  serverInfo: () =>
    sayingMode<{
      adminName?: string;
      authMode: string;
      google?: boolean;
      googleWeb?: boolean;
      googleDevice?: boolean;
      // [auth-round] the phone app's Custom Tab flow can run (the web OAuth client is set up)
      googleApp?: boolean;
      // `false` when the admin has switched torrents off: nothing can be
      // streamed, saved or followed (absent otherwise)
      torrents?: boolean;
    }>('/api/server-info'),
  // Has the admin switched torrents off? Asked once in a while; a server that
  // cannot be asked is taken to have them on (the request itself then says).
  torrentsOff: () =>
    memo('server-info:torrents', 5 * 60000, () =>
      sayingMode<{authMode?: string; torrents?: boolean}>('/api/server-info').then(i => i.torrents === false),
    ).catch(() => false),
  // Is the stored session alive? user === null means no/dead session.
  // With a must-reset credential: `user: null, passwordResetRequired: true`
  // and `resetProfile` — who has to pick the new password.
  // `user.kids`: whom this account's answers are filtered for, known before anything else is asked (Home
  // is drawn from last evening's answer at once: homeSnapshot.ts). Older servers do not say.
  me: async () => {
    const r = await sayingMode<{
      authMode: string;
      user: (SigninUser & {mustReset?: boolean; kids?: {maxAge: number} | null}) | null;
      mustReset?: boolean;
      passwordResetRequired?: boolean;
      resetProfile?: {id: string; name: string; avatar?: string | null; color?: string | null} | null;
    }>('/api/me');
    if (r.user?.profileId && r.user.kids !== undefined) noteAudience(r.user.profileId, r.user.kids ? String(r.user.kids.maxAge) : null);
    return r;
  },
  // Username OR email + the profile's password.
  login: (username: string, password: string) =>
    post<SigninResult>('/api/auth/login', { username, password }),
  logout: () => post<{ ok: boolean }>('/api/auth/logout', {}),
  // Exchange a live session for a fresh profile unlock token (closed-mode boot).
  profileTokenFromSession: () =>
    post<{ ok: boolean; profileId: string; token: string }>('/api/auth/profile-token', {}),
  // QR pairing: TV shows a QR of {base}/link?code=XXXXXX, phone approves, TV
  // polls until the session lands. `secret` never leaves this device.
  deviceStart: () =>
    post<{ code: string; secret: string; expiresIn: number; linkPath: string }>(
      '/api/auth/device/start',
      {},
    ),
  // The other side of the pairing (the phone's "Sign in this TV?", phone/screens/PairTv.tsx):
  // who is asking (404 = no such code, 429 = too many looks), and the one tap that hands
  // the TV this phone's sign-in. A 401 there means "sign in to approve", said quietly.
  devicePairDescribe: (code: string) =>
    request<{ip?: string | null; device?: {device?: string | null; os?: string | null} | null; approved?: boolean}>(
      `/api/auth/device/describe/${encodeURIComponent(code)}`,
    ),
  devicePairApprove: (code: string) =>
    send(
      '/api/auth/device/approve',
      {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({code})},
      false,
      true,
    ).then(r => r.json() as Promise<{ok?: boolean}>),
  devicePoll: (code: string, secret: string) =>
    post<Partial<SigninResult> & { pending?: boolean }>('/api/auth/device/poll', {
      code,
      secret,
    }),
  // ---- [auth-round] Google with an intent, the phone's Custom Tab, password reset ----
  // The device-code flow with a purpose: "signin" (default), "signup" or "reset".
  googleStartFor: (intent: 'signin' | 'signup' | 'reset') =>
    post<{pollId: string; userCode: string; verificationUrl: string; interval?: number; expiresIn?: number}>(
      '/api/auth/google/start',
      {intent},
    ),
  googlePollFor: (pollId: string) => post<GoogleOutcome>('/api/auth/google/poll', {pollId}),
  // The address the phone opens in a Custom Tab (GET; the server sends it on to Google).
  googleAppStartUrl: (intent: 'signin' | 'signup' | 'reset', challenge: string) =>
    `${baseUrl}/api/auth/google/app-start?intent=${encodeURIComponent(intent)}&challenge=${encodeURIComponent(challenge)}`,
  // The one-time code the tab handed back (aurora-phone://auth/google?code=…) + this device's verifier.
  googleAppFinish: (code: string, verifier: string) => post<GoogleOutcome>('/api/auth/google/app-finish', {code, verifier}),
  resetOptions: () => request<ResetOptions>('/api/auth/reset/options'),
  // Ask the admin: the same answer whether the account exists or not. Keep the ticket, ask its status.
  // (`who`: what they sign in with, or the profile whose face they pressed)
  resetRequest: (who: string | {profileId: string}, note?: string) =>
    post<{ok: boolean; ticket: string; expiresIn: number}>('/api/auth/reset/request', {...(typeof who === 'string' ? {identifier: who} : who), note}),
  resetStatus: (ticket: string) => post<ResetStatus>('/api/auth/reset/status', {ticket}),
  // A code the admin read out (People → "Reset code").
  resetWithCode: (who: string | {profileId: string}, code: string) =>
    post<{ok: boolean; token: string; name: string}>('/api/auth/reset/code', {...(typeof who === 'string' ? {identifier: who} : who), code}),
  resetEmail: (identifier: string) => post<{ok: boolean}>('/api/auth/reset/email', {identifier}),
  resetCheck: (token: string) =>
    post<{ok: boolean; name: string; avatar?: string; color?: string}>('/api/auth/reset/check', {token}),
  // Save the new password with a reset token; signs this device in (the login shape).
  resetComplete: (token: string, newPassword: string, signOutOthers = true) =>
    post<SigninResult & {signedOutOthers?: number}>('/api/auth/reset/complete', {token, newPassword, signOutOthers}),
  // Can this signed-in device change the password without the current one?
  passwordOptions: () => request<{needsCurrent: boolean; why?: string; hasPassword?: boolean}>('/api/auth/password/options'),
  // Change (or set, or forgot-on-a-trusted-device) the signed-in profile's password.
  changePassword: (newPassword: string, currentPassword?: string, signOutOthers = false) =>
    post<{ok: boolean; token?: string; session?: string; user?: SigninUser; passwordReset?: string; signedOutOthers?: number}>(
      '/api/auth/password',
      {newPassword, ...(currentPassword ? {currentPassword} : {}), signOutOthers},
    ),

  // ---- what the last releases added ----
  // Skip intro: the household's hand-marked range per show ("show:<id>" or
  // "imdb:<id>") and the server's own detection per episode.
  intro: (key: string) =>
    request<{start?: number; end?: number; by?: string | null}>(
      `/api/intro/${encodeURIComponent(key)}`,
    ),
  setIntro: (key: string, start: number, end: number, by?: string | null) =>
    post<{ok: boolean}>(`/api/intro/${encodeURIComponent(key)}`, {start, end, by}),
  introAuto: (id: string) =>
    request<Segments>(`/api/intro/auto/${encodeURIComponent(id)}`),
  // The pictures above the scrub point, for a LIBRARY video (films and
  // episodes; not a torrent stream, not a saved copy): {ready:false} until the
  // server has cut them. playback/scrubPreview.ts readScrubIndex reads it.
  scrubIndex: (id: string) => request<unknown>(`/api/scrub/${encodeURIComponent(id)}`),
  // The same answer for something that is NOT a library file — a streamed
  // episode has nothing to fingerprint, so its Skip intro / Skip recap and its
  // credits-timed Up next come from the public databases, asked by identity
  // (server: media/skipsegments.js). A cold answer takes a second or two.
  segments: (q: {imdbId: string; season?: number | null; episode?: number | null; duration?: number}) =>
    request<Segments>(
      `/api/segments?imdbId=${encodeURIComponent(q.imdbId)}${q.season ? `&season=${q.season}` : ''}${q.episode ? `&episode=${q.episode}` : ''}${q.duration ? `&duration=${Math.round(q.duration)}` : ''}`,
    ),
  // Which episode comes after this one — the server's one rule for the
  // website and the TV (src/media/nextep.js). By library episode id, or by a
  // streamed episode's identity. playerRules.ts readNext reads the answer.
  nextEpisode: (q: {id: string} | {imdbId: string; season: number; episode: number; title?: string; year?: number | null}) => {
    const p = new URLSearchParams();
    if ('id' in q) p.set('id', q.id);
    else {
      p.set('imdbId', q.imdbId);
      p.set('season', String(q.season));
      p.set('episode', String(q.episode));
      if (q.title) p.set('title', q.title);
      if (q.year) p.set('year', String(q.year));
    }
    return request<unknown>(`/api/next-episode?${p.toString()}`);
  },
  // A subtitle in the preferred language for a library file the server holds
  // no track for; it is written next to the file, for everyone.
  // `ai`: the providers had no Hebrew and the server translates one with AI
  // (src/media/subai.js) — "queued" | "translating"; it arrives with
  // `subtitle_sync` as a new track, "עברית (AI)".
  subtitlesFetch: (id: string, lang: 'he' | 'en' | 'ru') =>
    post<{tracks: SubtitleTrack[]; ai?: string | null}>('/api/subtitles/fetch', {id, lang}).then(r => {
      // (they lie beside the film from now on, and the server names what it fetched only this once)
      if (r?.tracks?.length) forgetMemo('/api/item/');
      return r;
    }),
  // The Resync button (playback/resync.ts): start — or join — the server's
  // match of one library track against the playing audio track, then ask
  // how it goes about once a second. A server from before these answers 404.
  subtitleResync: (body: ResyncBody) => post<ResyncAnswer>('/api/subtitles/resync', body),
  subtitleResyncStatus: (body: ResyncBody) => post<ResyncAnswer>('/api/subtitles/resync/status', body),
  // "↺ Use the file's own timing": the track served as its file has it again, for everyone
  subtitleResyncUndo: (body: ResyncBody) => post<{ok: boolean}>('/api/subtitles/resync/undo', body),
  // "Problem with this copy? → Get another version": what the sheet needs,
  // the title's other sources, ask for one, take it back. Errors carry the
  // server's words and its `code` (kids, busy, provider, …) — ApiError.
  replaceView: (libraryId: string, profileId: string) =>
    request<ReplaceView>(`/api/replace/${encodeURIComponent(libraryId)}?profile=${encodeURIComponent(profileId)}`),
  replaceSources: (libraryId: string, profileId: string, reason?: string) =>
    request<{streams: ReplaceStream[]; current: ReplaceCopy; note?: string | null}>(
      `/api/replace/${encodeURIComponent(libraryId)}/sources?profile=${encodeURIComponent(profileId)}${reason ? `&reason=${encodeURIComponent(reason)}` : ''}`,
    ),
  replaceRequest: (
    libraryId: string,
    body: {profile: string; reason: string; note?: string; source: {infoHash: string; fileIdx: number}; context?: Record<string, unknown>},
  ) => post<{ok: boolean; replacement: Replacement; job: DownloadJob}>(`/api/replace/${encodeURIComponent(libraryId)}`, body),
  replaceCancel: (libraryId: string, profileId: string) =>
    post<{ok: boolean}>(`/api/replace/${encodeURIComponent(libraryId)}/cancel`, {profile: profileId}),
  report: (text: string, context: Record<string, unknown>, profile: string | null) =>
    post<{ok: boolean; id: string}>('/api/reports', {text, context, profile}),
  changelog: () =>
    memo('changelog', 10 * 60000, () =>
      request<{
        version: string | null;
        releases: {version: string; date: string | null; items: string[]}[];
      }>('/api/changelog'),
    ),
  // (yours, and those you were asked into)
  parties: (profileId?: string | null) => request<{parties: PartySummary[]}>(`/api/party?profile=${encodeURIComponent(profileId || '')}`),
  party: (code: string) => request<Party>(`/api/party/${encodeURIComponent(code)}`),
  // [android-phone] A copy to keep ON THE PHONE — the website's offline flow
  // (src/media/offline.js): what can be made for this file, ask for one, poll
  // until it is ready, then fetch `url` (the phone does that with Android's
  // DownloadManager — phone/offline/). `d`: what this phone plays; where that is the film's own
  // file, that is the original. Cancel: the copy stops when nobody else waits.
  // `a`: the file's n-th sound (0 = the first, as before) — one copy, one sound
  // (docs/downloads.md); `audio` lists them when there are several.
  offlineOptions: (id: string, d: SaveDevice) =>
    request<{options: OfflineOption[]; audio?: OfflineSound[]; duration?: number; age?: number | null; error?: string}>(`/api/offline/options/${encodeURIComponent(id)}?q=original${deviceQ(d)}`),
  offlinePrepare: (id: string, q: string, d: SaveDevice, a = 0) =>
    post<OfflineStatus>(`/api/offline/prepare/${encodeURIComponent(id)}?q=${encodeURIComponent(q)}${soundQ(a)}${deviceQ(d)}`, {}),
  offlineStatus: (id: string, q: string, d: SaveDevice, a = 0) =>
    request<OfflineStatus>(`/api/offline/status/${encodeURIComponent(id)}?q=${encodeURIComponent(q)}${soundQ(a)}${deviceQ(d)}`),
  offlineCancel: (id: string, q: string, d: SaveDevice, a = 0) => post<OfflineStatus>(`/api/offline/cancel/${encodeURIComponent(id)}?q=${encodeURIComponent(q)}${soundQ(a)}${deviceQ(d)}`, {}),
  // [offline-phone] "Save it to this device as soon as it is on the server" — a wish
  // (docs/downloads.md): this device's, the size sheet before the file exists, make
  // one, cancel / dismiss one, and "saved here" (the wish ends).
  offlineWishes: (profileId: string, deviceId: string) =>
    request<{wishes: OfflineWish[]}>(`/api/profiles/${encodeURIComponent(profileId)}/offline-wishes?device=${encodeURIComponent(deviceId)}`),
  offlineWishAdd: (profileId: string, body: OfflineWishBody) =>
    post<{wish: OfflineWish; error?: string}>(`/api/profiles/${encodeURIComponent(profileId)}/offline-wishes`, body),
  offlineWishRemove: (profileId: string, wishId: string) =>
    request<{ok: boolean}>(`/api/profiles/${encodeURIComponent(profileId)}/offline-wishes/${encodeURIComponent(wishId)}`, {method: 'DELETE'}),
  offlineWishSaved: (profileId: string, wishId: string) =>
    post<{ok: boolean}>(`/api/profiles/${encodeURIComponent(profileId)}/offline-wishes/${encodeURIComponent(wishId)}/saved`, {}),
  offlineWishOptions: (q: {type: 'movie' | 'show'; imdbId: string; season?: number | null; episode?: number | null; duration?: number | null; hevc?: boolean}) => {
    const p = new URLSearchParams({type: q.type, imdbId: q.imdbId});
    if (q.season != null) p.set('season', String(q.season));
    if (q.episode != null) p.set('episode', String(q.episode));
    if (q.duration) p.set('duration', String(Math.round(q.duration)));
    if (q.hevc) p.set('hevc', '1');
    return request<{options: OfflineOption[]; duration?: number | null; download?: {id: string; status: string; progress?: number} | null}>(`/api/offline/wish-options?${p.toString()}`);
  },
  // This profile's own download requests (`mine`), for the My downloads page.
  myDownloads: (profileId: string) =>
    readAgain<MyDownload[]>(`/api/downloads?profile=${encodeURIComponent(profileId)}`),
  downloadSeen: (id: string, profile: string) =>
    post<{ok: boolean}>(`/api/downloads/${encodeURIComponent(id)}/seen`, {profile}),
  downloadCancel: (id: string, profile: string) =>
    post<{ok: boolean}>(`/api/downloads/${encodeURIComponent(id)}/cancel`, {profile}),
  // Clear a DEAD request of your own (failed / declined / cancelled) off the
  // page. A live one is refused with 409 — that one is cancelled first.
  downloadDismiss: (id: string, profile: string) =>
    post<{ok: boolean}>(`/api/downloads/${encodeURIComponent(id)}/dismiss`, {profile}),
  usage: (body: unknown) => post<unknown>('/api/usage', body),
  // One playback mark (start time, path, stall, error) - the site's
  // /api/play-mark, which lands in the server's log.
  // One the server could not be reached for is held and sent later (heldMarks).
  playMark: (itemId: string, body: Record<string, unknown>) =>
    post<unknown>(`/api/play-mark/${encodeURIComponent(itemId)}`, body).catch(e => {
      if (e instanceof ApiError && e.status === 0) holdMark({itemId, body, at: Date.now()});
      throw e;
    }),
  // The player was left (or went on to the next episode): the server may stop
  // what it was preparing for this viewer and nobody else is waiting on
  // (server 1.6.95, POST …/jit/bye — answered 204, nothing to read). Today
  // the TV's repackaged path is the offset job, which this does not touch
  // (it ends by itself when nothing asks for it); the call is what the server
  // documents for every client, and costs one small request on leaving.
  // A beacon, as the website sends it: not through send() — a server that
  // predates the route answers 404, and that is not a failure to count.
  playBye: (itemId: string): Promise<void> => {
    if (!baseUrl) return Promise.resolve();
    return fetch(`${baseUrl}/stream/transcode/${encodeURIComponent(itemId)}/jit/bye`, {method: 'POST', headers: mediaHeaders()})
      .then(() => undefined)
      .catch(() => undefined);
  },
  // The same goodbye for a TORRENT played through the server's transcode
  // (server: POST /stream/torrent/hls/:infoHash/:fileIdx/bye): its offset
  // jobs that nobody else reads stop now, not at the 2.5-minute idle sweep.
  torrentBye: (infoHash: string, fileIdx: number): Promise<void> => {
    if (!baseUrl) return Promise.resolve();
    return fetch(`${baseUrl}/stream/torrent/hls/${encodeURIComponent(infoHash)}/${Math.max(0, Math.floor(fileIdx || 0))}/bye`, {method: 'POST', headers: mediaHeaders()})
      .then(() => undefined)
      .catch(() => undefined);
  },
  // Request access with a verified Google account (the pollId from the device
  // flow) — the TV's one-press signup when no profile is linked yet.
  // [auth-round] a password is required for every request, Google or not.
  signup: (fields: {name: string; pollId?: string; note?: string; password?: string; username?: string; email?: string}) =>
    post<{ok?: boolean; request?: unknown; error?: string}>('/api/auth/signup', fields),

  watchlist: (profileId: string) =>
    request<{ items: HeroItem[] }>(`/api/profiles/${profileId}/watchlist`),
  // The same as cards, with only the ids of a show's episodes (a tenth of it), and one title of it, yes or
  // no. (An older server answers both with the whole list.)
  myList: (profileId: string) => readAgain<{items: HeroItem[]}>(`/api/profiles/${profileId}/watchlist?slim=1`),
  onMyList: (profileId: string, id: string, imdbId: string) =>
    request<{on?: boolean; items?: HeroItem[]}>(`/api/profiles/${profileId}/watchlist?has=${encodeURIComponent(id)}&imdb=${encodeURIComponent(imdbId)}`),
  toggleWatchlist: (
    profileId: string,
    itemOrRef: string | StreamRef,
    add: boolean,
  ) =>
    post<{ watchlist: unknown }>(
      `/api/profiles/${profileId}/watchlist`,
      typeof itemOrRef === 'string'
        ? { itemId: itemOrRef, add }
        : { stream: itemOrRef, add },
    ),

  // ---- [household] recommendations between the people of this server ----
  // (routes/household.js; every route acts as the profile in the address and
  // is guarded like its own data; `slim=1` is the TV's card shape)
  recommendPeople: (profileId: string, key: string, type: 'movie' | 'show') =>
    request<{people: HouseholdPerson[]; noteMax: number; perPerson: number; perHour: number}>(
      `/api/profiles/${profileId}/recommend/people?key=${encodeURIComponent(key)}&type=${type}`,
    ),
  /** Who can be asked in to watch this title together. */
  askable: (profileId: string, key: string, type: 'movie' | 'show') =>
    request<{people: HouseholdPerson[]}>(`/api/profiles/${profileId}/recommend/people?key=${encodeURIComponent(key)}&type=${type}&together=1`),
  recommend: (profileId: string, body: {to: string[]; title: Record<string, unknown>; note: string}) =>
    post<{sent: {to: string; name: string; updated: boolean}[]; refused: {to: string; name: string; reason: string; line: string; waitMin?: number}[]; line: string; key: string}>(
      `/api/profiles/${profileId}/recommend`,
      body,
    ),
  household: (profileId: string, from?: string | null) =>
    request<{items: HeroItem[]; total: number; people: {id: string; name: string; n: number}[]; unseen: number}>(
      `/api/profiles/${profileId}/household?slim=1${from ? `&from=${encodeURIComponent(from)}` : ''}`,
    ),
  householdFor: (profileId: string, key: string) =>
    request<{from: HouseholdFrom[]; dismissed: boolean}>(`/api/profiles/${profileId}/household/for?key=${encodeURIComponent(key)}`),
  householdDismiss: (profileId: string, key: string, undo = false) =>
    post<{ok: boolean}>(`/api/profiles/${profileId}/household/dismiss`, undo ? {key, undo: true} : {key}),
  householdSeen: (profileId: string) => post<{ok: boolean; n?: number}>(`/api/profiles/${profileId}/household/seen`, {}),
  householdSent: (profileId: string) =>
    request<{items: HouseholdSentCard[]}>(`/api/profiles/${profileId}/household/sent?slim=1`),
  householdLoved: (profileId: string) => request<{items: {key: string; title: string; who: string[]; line: string}[]}>(`/api/profiles/${profileId}/household/loved`),
  householdSettings: (profileId: string) => request<HouseholdSettings>(`/api/profiles/${profileId}/household/settings`),
  setHouseholdSettings: (profileId: string, body: {on?: boolean; muted?: string[]}) =>
    post<HouseholdSettings>(`/api/profiles/${profileId}/household/settings`, body),

  // ---- [franchise] Franchise order (server: routes/franchises.js) ----
  // The title page's line. Kept a few minutes: coming back to the page asks
  // again for nothing (the order switch forgets it — franchiseSetOrder).
  franchiseFor: (imdbId: string, type: 'movie' | 'series', profileId?: string | null, tmdbId?: number | null) => {
    const path =
      `/api/franchises/for/${encodeURIComponent(imdbId)}?type=${type}` +
      (tmdbId ? `&tmdbId=${encodeURIComponent(String(tmdbId))}` : '') +
      (profileId ? `&profile=${encodeURIComponent(profileId)}` : '');
    return memo(path, 5 * 60000, () => request<{franchise: FranchiseLine | null; others?: FranchiseLine[]}>(path));
  },
  // The franchise page, in `order` (or the person's own order when absent). Read after the writes on their
  // way, as Home is: a part played from it brings it back in the moment its last save goes out.
  franchise: async (id: string, profileId?: string | null, order?: FranchiseOrderId | null) => {
    await historySettled();
    return request<FranchisePage>(
      `/api/franchises/${encodeURIComponent(id)}?` +
        [profileId ? `profile=${encodeURIComponent(profileId)}` : '', order ? `order=${order}` : ''].filter(Boolean).join('&'),
    );
  },
  // The person's order for this franchise, kept on the server (every device and the website).
  franchiseSetOrder: (id: string, profileId: string, order: FranchiseOrderId) =>
    post<{ok: boolean; order: FranchiseOrderId}>(`/api/franchises/${encodeURIComponent(id)}/order`, {profile: profileId, order}).then(r => {
      forgetMemo('/api/franchises/'); // the title pages' "12 of 34" follow the order
      return r;
    }),
  // What comes after this film in the person's order (the player's end card).
  franchiseNext: (imdbId: string, profileId?: string | null) =>
    request<{next: FranchiseNext | null}>(
      `/api/franchises/next/${encodeURIComponent(imdbId)}${profileId ? `?profile=${encodeURIComponent(profileId)}` : ''}`,
    ),
};

// [franchise] the shapes of routes/franchises.js (media/franchises/service.js)
export type FranchiseOrderId = 'release' | 'story';
export type FranchiseLine = {
  id: string;
  name: string;
  the: boolean;
  /** the exact words: "Part of the Marvel Cinematic Universe · 12 of 34" */
  line: string;
  /** "Watch in order" */
  action: string;
  position: number | null;
  total: number;
  optional: boolean;
  order: FranchiseOrderId;
};
export type FranchiseEntry = {
  imdbId: string;
  type: 'movie' | 'show';
  title: string;
  year?: number | null;
  date?: string | null;
  poster?: string | null;
  cover?: string | null;
  optional: boolean;
  note?: string;
  /** the library's copy, when the server holds it */
  onServer: {id: string; type: 'movie' | 'show'} | null;
  /** its number among the main entries; null for an optional one */
  position: number | null;
  state?: 'watched' | 'started' | null;
};
export type FranchisePage = {
  id: string;
  name: string;
  the: boolean;
  source: string;
  title: string;
  /** "34 films · 9 on the server · 12 watched"; null for a kids profile (hidden) */
  summary: string | null;
  order: FranchiseOrderId;
  savedOrder: FranchiseOrderId;
  orders: {id: FranchiseOrderId; label: string}[];
  total: number;
  entries: FranchiseEntry[];
  sources?: unknown[];
};
export type FranchiseNext = {
  franchise: {id: string; name: string; the: boolean};
  /** "Next in the Marvel Cinematic Universe" */
  kicker: string;
  order: FranchiseOrderId;
  position: number;
  total: number;
  entry: FranchiseEntry;
};

export { ApiError };
