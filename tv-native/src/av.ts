// Picture and sound on this TV (TV round 2026-10-19) — the native calls
// (AvModule.kt, "AuroraAv") and what is kept around them. The rules are in
// avCaps.ts (pure, tested); this file only does things:
//
//   reportCaps()        once per launch per server: what this box can play
//                       (getCapabilities → buildReport) → POST /api/caps → the
//                       id the title reads carry (?caps=, api.ts itemPath);
//                       and again when the screen or the sound output changed
//   matchFrameRate(fps) the screen to the film's frame rate before the film
//                       starts (a non-seamless mode switch: the HDMI blink),
//                       resolved once the screen has settled
//   restoreFrameRate()  the screen's own mode again on leaving the player
//                       (a moment later, so a next episode at the same rate
//                       does not blink twice)
//   setPassthrough(on)  ExoPlayer's audio sink with the TV's / soundbar's
//                       passthrough, or plain stereo PCM ("Surround sound:
//                       Stereo only") — read when the player is built
//   noteLie(lie)        a capability that turned out false: kept, and the
//                       report sent again without it
import AsyncStorage from '@react-native-async-storage/async-storage';
import {AppState, DeviceEventEmitter, NativeModules} from 'react-native';
import {isPhone} from './formFactor';
import {buildReport, FRAME_RATE_WAIT_MS, Hung, hungAgain, Lies, mergeLies, NativeAv, saysLess, saysOf, takesDolby, takesMultichannel} from './avCaps';

type AvNative = {
  getCapabilities: () => Promise<NativeAv>;
  matchFrameRate: (fps: number, waitMs: number, settleMs: number) => Promise<FrameRateResult>;
  restoreFrameRate: (delayMs: number) => void;
  setPassthrough: (on: boolean) => void;
  watchOutputs?: () => void;
  setPlayerTuning?: (fastStartMs: number, fastStartRatioPct: number, bodyTimeoutMs: number, realBuffer: boolean, bufferCap: boolean) => void;
};
type FrameRateResult = {switched: boolean; reason?: string; fromHz?: number; toHz?: number; ms?: number; soundMs?: number; timedOut?: boolean};

const native = (): AvNative | null => (NativeModules as {AuroraAv?: AvNative}).AuroraAv || null;

const LIES_KEY = 'aurora.av.lies';
const CAPS_KEY = 'aurora.av.capsId';
const MC_KEY = 'aurora.av.multichannel';

// ---------------------------------------------------------------- the report
let capsId: string | null = null;
let reportedFor: string | null = null; // the server the report went to this launch
let reporting: Promise<string | null> | null = null;
let lastPost: ((r: unknown) => Promise<{id?: string}>) | null = null;

/** The id of this box's report, for the reads that ask how a title plays
 *  (null until known — then the server answers without a decision). */
export const currentCapsId = (): string | null => capsId;

// [round 3] Does this box's sound output take more than two channels
// (avCaps.ts takesMultichannel)? From this launch's report, else the last
// launch's answer; false until either is known (stereo, as always).
let multichannel: boolean | null = null;
let dolby = false; // …and Dolby Digital as it is
AsyncStorage.getItem(MC_KEY)
  .then(v => {
    if (multichannel != null || !v) return;
    multichannel = v !== '0';
    dolby = v === 'dolby';
  })
  .catch(() => {});
export const outputsMultichannel = (): boolean => multichannel === true;
export const outputsDolby = (): boolean => dolby && through; // (not to a player that was built for stereo)

// [round 3] The line this TV last measured (kbit/s; playback/lineRoom.ts reads
// it from the player's buffer), kept for the next launch. A week old is
// forgotten: a line not measured since is "not known" again.
const LINE_KEY = 'aurora.lineKbps';
const LINE_KEEP_MS = 7 * 24 * 3600 * 1000;
let line: {kbps: number; at: number} | null = null;
AsyncStorage.getItem(LINE_KEY)
  .then(v => {
    const o = v ? (JSON.parse(v) as {kbps?: number; at?: number}) : null;
    if (!line && o && typeof o.kbps === 'number' && typeof o.at === 'number') line = {kbps: o.kbps, at: o.at};
  })
  .catch(() => {});
export const noteLineKbps = (kbps: number) => {
  if (!(kbps > 0) || !isFinite(kbps)) return;
  line = {kbps: Math.round(kbps), at: Date.now()};
  AsyncStorage.setItem(LINE_KEY, JSON.stringify(line)).catch(() => {});
};
export const lastLineKbps = (): number | null => (line && Date.now() - line.at < LINE_KEEP_MS ? line.kbps : null);

// The id the last launch was given: the same box says the same thing, so it
// is the right id at once, before this launch's report has been answered.
AsyncStorage.getItem(CAPS_KEY)
  .then(v => {
    if (!capsId && v && /^[0-9a-f]{16}$/.test(v)) capsId = v;
  })
  .catch(() => {});

// A lie is remembered for a month: a firmware update, a new soundbar, a
// cable swapped can make it true after all, and then the box says so again.
const LIES_KEEP_MS = 30 * 24 * 3600 * 1000;
const loadLies = async (): Promise<Lies> => {
  try {
    const raw = await AsyncStorage.getItem(LIES_KEY);
    const kept = raw ? (JSON.parse(raw) as {at?: number; lies?: Lies}) : null;
    return kept && kept.lies && Date.now() - (kept.at || 0) < LIES_KEEP_MS ? kept.lies : {};
  } catch {
    return {};
  }
};

// A format the output takes by its own word and then stands still with: an amplifier that is off, a TV
// asleep, or a lie. Left out until the outputs change or the app starts again; at the third launch it is
// taken for a lie (avCaps.ts hungAgain).
let hung: Lies = {};
const HUNG_KEY = 'aurora.av.hung';
const loadHung = (): Promise<Hung> => AsyncStorage.getItem(HUNG_KEY).then(v => (v ? (JSON.parse(v) as Hung) : {})).catch(() => ({}));
const keepHung = (kept: Hung) => AsyncStorage.setItem(HUNG_KEY, JSON.stringify(kept)).catch(() => {});

const LESS_AGAIN_MS = 5000;
let box: NativeAv | null = null; // its last answer
const read = async (n: AvNative, known: NativeAv | null = null) => {
  const [caps, lies] = await Promise.all([known || n.getCapabilities(), loadLies()]);
  box = caps;
  return buildReport(caps, mergeLies(lies, hung), isPhone() ? 'phone' : 'tv');
};
let said: Awaited<ReturnType<typeof read>> | null = null;

// The screen or the sound output is another one than when it was asked, or only now awake: a box that
// starts before its TV can do nothing, by its own word, and every HDR film came to it made anew.
let looking = false;
let missed = false; // it changed once more since the box was asked
const lookAgain = async () => {
  const n = native();
  if (!n || !said || !lastPost || !reportedFor) return;
  missed = true;
  if (looking) return;
  looking = true;
  try {
    while (missed && reportedFor) {
      missed = false;
      let now = await read(n);
      if (saysLess(said, now)) {
        await new Promise<void>(r => setTimeout(r, LESS_AGAIN_MS));
        missed = false;
        now = await read(n);
      }
      if (saysOf(now) !== saysOf(said)) await reportCaps(lastPost, reportedFor, true);
    }
  } catch {
  } finally {
    looking = false;
  }
};
let watching = false;
const watchOutputs = (n: AvNative) => {
  if (watching || !n.watchOutputs) return;
  watching = true;
  n.watchOutputs();
  DeviceEventEmitter.addListener('AuroraAvOutputs', () => {
    if (Date.now() < blinks) return void lookAgain();
    hung = {};
    noMode.clear();
    lookAgain();
  });
  AppState.addEventListener('change', s => s === 'active' && lookAgain());
};

/** Say what this box can play, to the server at `serverKey` (once per launch
 *  per server; `force` sends it again, after a lie or on another screen, from
 *  what the box said last: a film may stand still meanwhile). */
export const reportCaps = (post: (r: unknown) => Promise<{id?: string}>, serverKey: string, force = false): Promise<string | null> => {
  const n = native();
  if (!n) return Promise.resolve(null);
  lastPost = post;
  if (!force && reportedFor === serverKey && reporting) return reporting;
  reportedFor = serverKey;
  reporting = (async () => {
    try {
      const report = (said = await read(n, force ? box : null));
      multichannel = takesMultichannel(report.audio);
      dolby = takesDolby(report.audio);
      AsyncStorage.setItem(MC_KEY, dolby ? 'dolby' : multichannel ? '1' : '0').catch(() => {});
      watchOutputs(n);
      const res = await post(report);
      if (res && typeof res.id === 'string' && /^[0-9a-f]{16}$/.test(res.id)) {
        capsId = res.id;
        AsyncStorage.setItem(CAPS_KEY, res.id).catch(() => {});
        console.log(`[av] capabilities reported: ${res.id} (${Object.keys(report.video).join(' ')} · pass ${report.audio.passthrough.join(' ') || '-'} · hdr ${report.hdr.join(' ') || '-'})`);
      }
      return capsId;
    } catch (e) {
      console.log('[av] capabilities not reported:', (e as Error)?.message || e);
      reportedFor = null; // asked again next time
      return capsId;
    }
  })();
  return reporting;
};

// Does the box still say that it takes this sound? With a soundbar that is still waking, or headphones just
// put on, what the film was started on is an old answer.
const stillTakes = async (forms: string[]) => {
  const n = native();
  if (n) box = await n.getCapabilities();
  return forms.every(x => !!box?.passthrough?.includes(x));
};

/** A capability this box claimed and could not deliver: kept on the box, and
 *  the report sent again without it (the next title already plays by it).
 *  `silent`: the player found no output for the sound at all. It asks as the report does, so the box says
 *  another thing by now, or it is this film's channels (an old one in mono): nothing against the others. */
export const noteLie = async (lie: Lies | null, silent = false): Promise<void> => {
  // (stereo was asked for: it was the app that let nothing through, not the box)
  if (!lie || (lie.passthrough && !through)) return;
  if (lie.passthrough?.includes('ac3')) dolby = false; // (at once: the next address is made now)
  try {
    if (!lie.passthrough || ((await stillTakes(lie.passthrough)) && !silent)) {
      const kept = await loadLies();
      const next = mergeLies(kept, lie);
      // (one that is known already does not begin the month again, for the others with it)
      if (JSON.stringify(next) !== JSON.stringify(kept)) await AsyncStorage.setItem(LIES_KEY, JSON.stringify({at: Date.now(), lies: next}));
      console.log('[av] a capability did not hold:', JSON.stringify(lie));
    }
  } catch {}
  if (lastPost && reportedFor) await reportCaps(lastPost, reportedFor, true);
};

/** The sound output stands still with this format: the server hears of it before it is asked again. */
export const noteHung = async (form: string) => {
  const first = !hung.passthrough?.includes(form);
  hung = mergeLies(hung, {passthrough: [form]});
  if (form === 'ac3') dolby = false;
  console.log('[av] the sound output stands still with:', form);
  if (first) {
    const {kept, lie} = hungAgain(await loadHung(), form);
    await keepHung(kept);
    if (lie) return noteLie(lie);
  }
  if (lastPost && reportedFor) await reportCaps(lastPost, reportedFor, true);
};

/** It came through: whatever it stood still with before was not its own fault. */
export const noteHeard = async (form: string) => {
  const {[form]: before, ...rest} = await loadHung();
  if (before) await keepHung(rest);
};

// ---------------------------------------------------------------- the screen
// Our own change of rate takes the sound's connection down for a moment as well, and comes back as if a
// soundbar had been switched on. Until `blinks` a change is taken for our own.
const BLINK_MS = 10000;
let blinks = 0;
// When this screen is back in its own mode after a film that had changed it: 0 for never changed, Infinity
// while it stands in a film's.
let ownAgain = 0;

/** The screen to the film's frame rate. Never throws: an answer of "not
 *  switched" (no matching mode, already right, no native side) is as good as
 *  any for the caller, which starts the film either way. */
export const matchFrameRate = async (fps: number, settleMs: number): Promise<FrameRateResult> => {
  if (Date.now() < ownAgain) ownAgain = Infinity; // (the restore is called off)
  const r = await askMode(fps, settleMs);
  if (/^no mode/.test(r.reason || '')) noMode.add(fps);
  else noMode.delete(fps);
  return r;
};
// The rates this screen has said it has no mode for. It is asked again all the same (that also calls a
// restore off), but a film need not wait to hear it a second time: unless the screen still stands in the mode
// of the film before, and changes back for this one.
const noMode = new Set<number>();
export const knownNoMode = (fps: number) => noMode.has(fps) && Date.now() >= ownAgain;

const askMode = async (fps: number, settleMs: number): Promise<FrameRateResult> => {
  const n = native();
  if (!n || typeof n.matchFrameRate !== 'function') return {switched: false, reason: 'no native side'};
  try {
    // (a native side that never answers must not hold the film: the native
    // wait is bounded already, this bounds the bridge as well)
    let timer: ReturnType<typeof setTimeout> | null = null;
    const late = new Promise<FrameRateResult>(resolve => {
      timer = setTimeout(() => resolve({switched: false, reason: 'no answer'}), FRAME_RATE_WAIT_MS + settleMs + 4000);
    });
    const r = await Promise.race([n.matchFrameRate(fps, FRAME_RATE_WAIT_MS, settleMs), late]);
    if (timer) clearTimeout(timer);
    if (r.switched) {
      ownAgain = Infinity;
      blinks = Date.now() + BLINK_MS;
    }
    return r;
  } catch (e) {
    return {switched: false, reason: String((e as Error)?.message || e)};
  }
};

/** The screen's own mode again (after `delayMs`; a match asked meanwhile cancels it). */
export const restoreFrameRate = (delayMs = 1500) => {
  if (ownAgain) blinks = Date.now() + delayMs + BLINK_MS;
  if (ownAgain === Infinity) ownAgain = Date.now() + delayMs;
  try {
    native()?.restoreFrameRate(delayMs);
  } catch {}
};

// ---------------------------------------------------------------- the sound
let through = true;
export const setPassthrough = (on: boolean) => {
  through = on;
  try {
    native()?.setPassthrough(on);
  } catch {}
};

// ---------------------------------------------------------------- the player's own numbers
// Streaming round 3: choices made inside ExoPlayer (react-native-video's
// patch reads them as system properties, the way it reads the passthrough):
// the fast start, the silent-body timeout, the real buffer level. The server's
// tuning sets them (playback/tuning.ts); a build without the native side
// (older AvModule) simply has no such method.
export const setPlayerTuning = (t: {fastStartMs: number; fastStartRatioPct: number; bodyTimeoutMs: number; realBuffer: boolean; bufferCap: boolean}) => {
  try {
    native()?.setPlayerTuning?.(t.fastStartMs, t.fastStartRatioPct, t.bodyTimeoutMs, t.realBuffer, t.bufferCap);
  } catch {}
};
