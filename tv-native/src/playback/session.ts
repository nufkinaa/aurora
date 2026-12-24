// One open player: what its parts share. `p.s` is what is drawn (changed only through `p.set`, always a
// new object); every other field is read and written by timers and native events, where a value caught
// at render would be old. Each part of the engine (parts/) adds its functions here.
import {RefObject, useEffect, useReducer, useState} from 'react';
import type {OnLoadData, OnProgressData, VideoRef} from 'react-native-video';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {FranchiseNext, HeroItem, HouseholdPerson, How, Item, Party, PartyItem, SubtitleTrack} from '../api';
import type {FranchiseEndPlan} from '../franchiseRules';
import type {TitleLike} from '../householdRecs';
import type {Play} from '../avCaps';
import type {PartyStateMsg} from '../party';
import type {NextEp, Range} from '../playerRules';
import type {startupOf} from '../startline';
import type {RootStackParamList} from '../navigation';
import {isPhone} from '../formFactor';
import {isLowRam} from '../perfTier';
import {Prefs, PREFS_DEFAULTS} from '../storage';
import {createWatchClock} from '../watchClock';
import type {Clock} from './clock';
import type {Cue} from './cues';
import type {Fill} from './lineRoom';
import {liveValue} from './liveValue';
import {StopKind, watchNew} from './recovery';
import {Hold, scrubClosed, ScrubSession, Settle} from './scrubAccel';
import type {ScrubPics} from './ScrubThumb';
import type {Track as SubTrack} from './subTracks';
import type {Heard} from './way';

export const PHONE = isPhone();
// what the play marks call this app
export const APP_ID = PHONE ? 'phone' : 'tv';
export const NO_FILE = 'This title has no file to play.';

// The `?v=` of a server stream: the copy, the full encode, or a capped one for a slow line.
export type VCodec = 'copy' | 'h264' | 'h264-720' | 'h264-480';
export type Track = SubTrack<SubtitleTrack>;
type Panel = 'sound' | 'gear' | 'episodes' | 'who' | 'together' | 'speed'; // (the last two: the phone's; who: the TV's)
export type UpNext = {next: NextEp; countdown: number | null; still: boolean; scene: boolean};
type LoadErr = {title: string; detail?: string; retry?: boolean; /** its file has gone: the title to get again */ again?: HeroItem};
// One line said over the film for a few seconds, with at most one thing to do about it.
export type Note = {text: string; n: number; act?: {label: string; uiId: string; run: () => void}} | null;
// When this player stops by itself: at a time (ms), or when this film or episode is over.
type Sleep = {at: number | null} | null;
type Reaction = {key: number; emoji: string; by?: string; left: number};

export type Shown = {
  // the item, once the server has told it
  item: Item | null;
  uri: string | null;
  onServer: boolean; // plays the server's stream, not the file
  error: string;
  loadErr: LoadErr | null;
  loadTry: number;
  slow: null | 'slow' | 'big'; // no picture yet after a while
  stop: StopKind | null; // the film stopped and did not come back
  placed: boolean; // where it starts is known
  rateReady: boolean; // the screen has the film's frame rate, or is not asked for it
  gateOpen: boolean; // a stream has bytes to give
  pictured: boolean; // the first picture is on
  paused: boolean;
  buffering: boolean;
  controls: boolean;
  duration: number;
  current: number;
  buffered: number;
  rate: number;
  panel: Panel | null;
  audioIdx: number;
  track: number | null; // which of the file's sounds the native player plays; null: its only one
  subs: SubtitleTrack[];
  tracks: Track[];
  subKey: string | null; // null: off
  cues: Cue[] | null;
  delays: Record<string, number>; // seconds, by a track's address
  cueLoad: number; // asks for the cue file again
  badSubs: number;
  timing: {text: string; done: boolean} | null; // the running "match them to the sound", and how it ended
  prefs: Prefs;
  prefsLoaded: boolean;
  swarm: {peers: number; downloadSpeed: number; progress: number} | null;
  seekWait: {target: number; at: number} | null;
  seekPreview: number | null; // where a far seek is headed
  hint: {dir: number; label: string; n: number} | null; // "+40 s"
  flash: {paused: boolean; n: number} | null;
  pics: ScrubPics | null;
  marks: number; // the intro and the credits are kept outside: this repaints them
  skip: null | 'intro' | 'recap' | 'ask';
  next: NextEp | null;
  upNext: UpNext | null;
  series: {next: FranchiseNext; plan: FranchiseEndPlan; countdown: number | null} | null; // the next film of a series, offered
  how: null | 'ask' | 'people'; // "How was it?", then who would like it
  people: HouseholdPerson[];
  told: Record<string, string>; // what became of telling each of them
  alike: HeroItem[];
  sleep: Sleep;
  ended: boolean; // the picture is over: the whole screen asks what now
  party: Party | null;
  waiting: string[];
  reactions: Reaction[];
  note: Note;
};

type Facts = {
  id: string;
  title: string;
  epTitle?: string;
  stream: RootStackParamList['Player']['stream'];
  isTorrent: boolean;
  restart: boolean;
  partyCode?: string;
  remote: RootStackParamList['Player']['remote'];
  navigation: NativeStackNavigationProp<RootStackParamList, 'Player'>;
  profileId: string;
  // decided once: the buffer settings are part of the video source
  lowRam: boolean;
};

// Where focus is, as each control says it.
type Zone = 'scrub' | 'row' | 'skip' | 'note' | null;

const signal = () => {
  let rateIsDone = () => {};
  const rateDone = new Promise<void>(r => (rateIsDone = r));
  return {rateDone, rateIsDone};
};

const moving = (lastTouch: number) => ({
  video: {current: null} as RefObject<VideoRef | null>,
  gone: false,
  openedAt: Date.now(),
  // the film's clock (content time, seconds)
  cur: 0,
  dur: 0,
  buf: 0,
  // the last position the player reported, and when: the subtitles' clock runs on between two reports
  clockCur: 0,
  clockAt: Date.now(),
  lastProgressAt: 0,
  lastStep: 0,
  everPlayed: false,
  loaded: false,
  over: false, // it has played to its end
  landed: null as number | null,
  moved: false, // the film has moved from where it landed: only then is the place saved
  historyUnread: false,
  zone: null as Zone,
  lastTouch,
  going: false, // on the way to another title
  // the server's stream: `offset` names the job, `clockBase` is the content time at its position 0
  offset: 0,
  clockBase: 0,
  localDur: 0,
  codec: 'copy' as VCodec,
  probing: false,
  light: null as VCodec | null, // a lighter picture that was chosen and is not there yet
  aim: null as number | null, // where a far seek is headed whose stream has not begun
  waits: false, // the native player's own word: it has nothing to play right now
  probeToken: 0,
  seekSeq: 0,
  gen: 0,
  resumeAt: 0,
  startAt: null as {uri: string; ms: number} | null,
  claimGen: 0,
  claimHeld: 0,
  triedEncode: false,
  switched: false,
  recoveries: 0,
  lastRecoveryAt: 0,
  retryTimer: null as ReturnType<typeof setTimeout> | null,
  loadedUri: null as string | null,
  heldAt: 0,
  pathPlayed: 0,
  // the server's word on how this file plays here, and the file's facts
  decision: null as Play | null,
  rateAsked: false,
  ...signal(), // the same as `rateReady`, to wait for
  armed: false,
  from: 0, // where it was resumed, until that is said
  resumed: 0,
  facts: {} as {videoCodec?: string | null; videoProfile?: string | null; audioCodec?: string | null},
  audioChosen: false,
  heard: null as Heard,
  fill: null as Fill,
  armedAt: 0,
  keys: null as number[] | null,
  shape: {w: 16, h: 9},
  // when it stops
  stall: watchNew(),
  ownProbe: 0, // our own reload's asking, told apart from a person's seek
  slowQuietUntil: 0,
  // subtitles
  subHand: false, // chosen by hand: nothing else chooses
  subWas: null as string | null, // the one that is on, or was before Off: its language keeps its place in the list
  matching: false,
  // seeking
  pendingSeek: null as number | null,
  seekTimer: null as ReturnType<typeof setTimeout> | null,
  looseSeek: false as boolean | 'coarse', // a person's own: it may land on a whole picture close by, which is there at once
  heldFrom: 0, // the film behind the picture is in the player's hands from here on (scrubAccel heldSince)
  scrub: scrubClosed() as ScrubSession,
  settle: null as Settle,
  // where the marker is while it is moved; `thumb`: with its picture
  marker: liveValue<{t: number; thumb: boolean} | null>(null),
  glide: liveValue<Hold | null>(null), // while a held key moves it: the bar draws that by itself, on every frame
  hideTimer: null as ReturnType<typeof setTimeout> | null,
  // intro, recap, credits
  intro: null as Range | null,
  autoIntro: null as Range | null,
  recap: null as Range | null,
  credits: null as number | null,
  creditsScene: false,
  beforeSeenAt: 0, // when the episode before this one was watched
  // what is next
  nextKnown: false,
  comes: null as string | null,
  askedNearEnd: false,
  // party
  partyEcho: 0,
  keepParty: false,
  pendingLand: null as PartyStateMsg | null,
  partyStalled: false,
  away: false, // the app is off the screen
  follow: null as (() => void) | null, // the others went on to another title meanwhile
  // the start, step by step
  steps: {} as Record<string, number>,
  startMs: {meta: 0, armed: 0},
  startup: null as ReturnType<typeof startupOf>,
  watch: createWatchClock(),
});

type Does = {
  // what the film says while it plays: one line, for a few seconds
  tell: (text: string, act?: NonNullable<Note>['act'], ms?: number) => void;
  hush: () => void;
  mark: (name: string, extra?: Record<string, string | number | boolean | null>) => void;
  setPref: <K extends keyof Prefs>(key: K, value: Prefs[K]) => void;
  leave: () => void;
  time: () => number;
  // the bar and the panels
  show: () => void;
  hide: () => void;
  open: (panel: Panel) => void;
  close: () => void;
  toggle: () => void;
  // the source
  streamBase: () => string | null;
  streamUrl: (base: string, sec: number, v: VCodec) => string;
  believe: (play: Play | null) => void;
  playFile: (url: string, at: number, heard: Heard) => void;
  startStream: (base: string, sec: number, v: VCodec, claim?: boolean, clock?: Clock | null) => void;
  startStreamAt: (base: string, target: number, v: VCodec, o?: {fallbackToZero?: boolean}) => Promise<boolean>;
  fetchRegion: (sec: number) => Promise<void>;
  switchAudio: (idx: number, label: string) => void;
  addSubs: (list: SubtitleTrack[]) => void;
  // seeking
  seekTo: (sec: number) => void;
  /** `mine`: a press of the person here, which the others are told of. */
  seekNow: (sec: number, mine?: boolean) => void;
  commitSeek: (mine?: boolean) => void;
  loadedAt: (sec: number) => boolean;
  skip: (dir: number) => void;
  jumpOn: () => void;
  dropScrub: () => number | null;
  scrubTap: (dir: 1 | -1) => void;
  scrubHold: (dir: 1 | -1) => void;
  scrubRelease: () => void;
  scrubStopGlide: () => void;
  scrubOk: () => void;
  scrubCancel: () => void;
  // subtitles
  learnSubs: (fresh: SubtitleTrack[]) => void;
  reloadCues: (url: string, force?: boolean) => void;
  pickSub: (t: Track | null) => void;
  setDelay: (url: string, sec: number) => void;
  matchSubs: () => void;
  unmatchSubs: () => void;
  // when it stops
  reload: () => void;
  stopped: (kind: StopKind) => void;
  tryAgain: () => void;
  quietTry: () => void;
  toEncode: () => void;
  formFor: (dub: number) => VCodec;
  lower: (v?: VCodec) => void;
  soundStuck: () => boolean;
  keepWaiting: () => void;
  failed: (e?: {error?: {errorString?: string; errorException?: string; errorCode?: string}}) => void;
  madeDolby: () => boolean;
  noDolby: (from: number, how?: 'stuck' | 'silent') => boolean;
  cameBack: () => void;
  goesOn: () => void;
  stopRepairs: () => void;
  onLoad: (d: OnLoadData) => void;
  onProgress: (d: OnProgressData) => void;
  onEnd: () => void;
  // what comes after
  skipNow: () => void;
  alwaysSkip: () => void;
  lookForSkip: () => void;
  askNext: ((why: 'open' | 'news' | 'end') => void) | null;
  offerNext: () => void;
  takeBackNext: () => void;
  /** The focus came to, or left, what leads to another episode (its id) or to the list (the show's). */
  restsOn: (id: string, on: boolean) => void;
  goNext: (next: NextEp, byItself: boolean) => void;
  dismissNext: () => void;
  count: () => void;
  stopCount: () => void;
  endTick: () => void;
  filmOver: () => void;
  rate: (how: How) => void;
  tellPerson: (person: HouseholdPerson) => void;
  afterHow: () => void;
  goSeries: (byItself: boolean) => void;
  sleepIn: (minutes: number | 'end' | null) => void;
  // the record
  save: () => void;
  label: () => string;
  sayWatching: (() => void) | null;
  streamCard: () => Record<string, unknown> | undefined;
  titleLike: () => TitleLike;
  firstPicture: () => void;
  noteBuffering: (on: boolean) => void;
  // together
  applyParty: (st: PartyStateMsg, announce: boolean) => void;
  /** Out of sight: the app put away, or a page over the film. */
  /** The party this player's film belongs to. (Another film, started from a page over it, is nobody else's.) */
  ours: () => Party | null;
  unseen: () => boolean;
  goAside: () => void;
  catchUp: () => void;
  /** A frame is held and goes by itself in a moment. */
  aboutToGo: () => boolean;
  partyItem: () => PartyItem;
  /** `to`: the people asked in. */
  startParty: (to?: string[]) => Promise<void>;
  endParty: () => void;
  handOver: () => void;
};

export type Session = Facts & ReturnType<typeof moving> & Does & {s: Shown; set: (patch: Partial<Shown>) => void};

const first = (gateOpen: boolean): Shown => ({
  item: null,
  uri: null,
  onServer: false,
  error: '',
  loadErr: null,
  loadTry: 0,
  slow: null,
  stop: null,
  placed: false,
  rateReady: false,
  gateOpen,
  pictured: false,
  paused: false,
  buffering: true,
  controls: PHONE,
  duration: 0,
  current: 0,
  buffered: 0,
  rate: 1,
  panel: null,
  audioIdx: 0,
  track: null,
  subs: [],
  tracks: [],
  subKey: null,
  cues: null,
  delays: {},
  cueLoad: 0,
  badSubs: 0,
  timing: null,
  prefs: PREFS_DEFAULTS,
  prefsLoaded: false,
  swarm: null,
  seekWait: null,
  seekPreview: null,
  hint: null,
  flash: null,
  pics: null,
  marks: 0,
  skip: null,
  next: null,
  upNext: null,
  series: null,
  how: null,
  people: [],
  told: {},
  alike: [],
  sleep: null,
  ended: false,
  party: null,
  waiting: [],
  reactions: [],
  note: null,
});

export const useSession = (params: RootStackParamList['Player'], navigation: Facts['navigation'], profileId: string, parts: ((p: Session) => void)[]): Session => {
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const [p] = useState(() => {
    const facts: Facts = {
      id: params.id,
      title: params.title,
      epTitle: params.epTitle,
      stream: params.stream,
      isTorrent: !!params.stream,
      restart: !!params.restart,
      partyCode: params.party,
      remote: params.remote,
      navigation,
      profileId,
      lowRam: isLowRam(),
    };
    const it = {...facts, ...moving(params.lastTouch || Date.now()), s: {...first(!params.stream), rate: params.rate || 1, sleep: params.sleepAt ? {at: params.sleepAt === 'end' ? null : params.sleepAt} : null}} as Session;
    it.set = patch => {
      // (Beside a panel of the TV the bar cannot be seen: its clock goes on, and nothing is drawn for it. A
      // timer's minutes stand in the panel itself.)
      if (!PHONE && it.s.panel && !it.s.sleep?.at && Object.keys(patch).every(k => k === 'current' || k === 'buffered')) return void (it.s = {...it.s, ...patch});
      const was = it.s as Record<string, unknown>;
      const to = patch as Record<string, unknown>;
      if (Object.keys(to).every(k => Object.is(was[k], to[k]))) return;
      const speed = () => (it.s.paused || it.s.buffering ? 0 : it.s.rate);
      const had = speed();
      const at = it.time();
      it.s = {...it.s, ...patch};
      // (the subtitles' clock stands, and goes on, exactly here, whoever stopped the picture or changed its speed)
      if (had !== speed()) {
        it.clockCur = at;
        it.clockAt = Date.now();
      }
      draw();
    };
    for (const add of parts) add(it);
    return it;
  });
  // (first of all the player's effects, so it is the first thing undone: whatever lands late sees it)
  useEffect(
    () => () => {
      p.gone = true;
      for (const t of [p.retryTimer, p.hideTimer, p.seekTimer]) if (t) clearTimeout(t);
    },
    [p],
  );
  return p;
};

export const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/** 1:02:03 / 2:03 */
export const fmt = (sec: number) => {
  const s = isFinite(sec) && sec > 0 ? Math.floor(sec) : 0;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return (h ? `${h}:${String(m).padStart(2, '0')}` : String(m)) + `:${String(s % 60).padStart(2, '0')}`;
};
