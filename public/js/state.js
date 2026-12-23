// App-wide state: active profile, cached library, playback progress.
import { api, setAuthToken, forgetWarm, historyWritten, writesSettled, etagOf, SAME } from "./api.js";
import { personPrefsFor, boxFrom } from "./personprefs.js";
import { playerOptionsFor } from "./playerOptions.js"; // [player-options]
import { ls, playerPrefs, rememberProfile } from "./store.js";

export const state = {
  profile: null,        // active profile object
  token: null,          // unlock token for a protected active profile (memory only)
  profiles: [],
  downloadsFailed: null, // the downloads list's last read failed (arrivals.js asks again by itself); null: not read yet
  library: null,        // {movies, shows}
  progress: {},         // itemId -> {position, duration, finished}
  historyOf: null,      // the profile id whose watch history the maps below were last READ for (null: never read)
  ratings: {},          // itemKey (id or imdbId) -> 1..5
  likedGenres: [],      // preferred genres for recommendations
  episodeProgress: {},  // "imdbId:season:episode" -> progress (streamed episodes)
  streamProgress: {},   // imdbId -> progress (streamed films)
  ws: null,
  wsSince: 0,           // when that socket was welcomed (0: it is not up)
  pressed: null,        // the title whose card was pressed: its page starts with what the card knew
  clientId: null,       // this tab's socket, as the server names it (the welcome message)
  pendingItems: {},     // id -> item handed to the player without a server round-trip
  adminName: "the admin", // what UI copy calls whoever runs the server (configurable)
  // false on a server with "torrents": false in config.json — nothing that
  // streams or downloads from sources is offered then. The last answer is
  // remembered on the device so a reload knows before /api/server-info lands.
  torrents: ls.get("aurora-torrents-off") !== "1",
  authMode: "open",     // "open" | "transition" | "closed" (from /api/me at boot)
  user: null,           // signed-in account {id, username, name, profileIds, hasGoogle} or null
};

// Settles once /api/server-info has answered (or failed, or two seconds have
// gone by): a screen whose buttons depend on a server fact waits on this, so a
// deep link opened cold does not paint buttons the server will refuse.
let serverInfoP = null;
export const serverFacts = () =>
  Promise.race([serverInfoP || Promise.resolve(), new Promise((r) => setTimeout(r, 2000))]);

// Safe mode: the server could not read its saved data and runs on defaults, keeping nothing
// until its admin decides (lib/jsonstore.js). Said at the top of every screen, or it looks like
// an empty house.
const safeModeBanner = (on) => {
  const ID = "safe-mode-banner";
  const had = document.getElementById(ID);
  if (!on) { if (had) had.remove(); return; }
  if (had) return;
  const bar = document.createElement("div");
  bar.id = ID;
  bar.setAttribute("role", "alert");
  bar.style.cssText = "position:fixed;top:0;left:0;right:0;z-index:99999;padding:10px 16px;padding-top:calc(10px + env(safe-area-inset-top, 0px));background:#8a2a12;color:#fff;font:600 14px/1.4 system-ui,sans-serif;text-align:center;box-shadow:0 2px 12px rgba(0,0,0,.4)";
  bar.textContent = `Aurora is in safe mode: it could not load its saved profiles and settings. Nothing you do now is kept. Tell ${state.adminName}.`;
  document.body.appendChild(bar);
};

export const loadProfiles = async () => {
  // Best-effort: copy that mentions the admin reads fine with the fallback.
  serverInfoP = api.serverInfo().then((info) => {
    if (info && info.adminName) state.adminName = info.adminName;
    try { safeModeBanner(!!(info && info.safeMode)); } catch {}
    if (info) {
      state.torrents = info.torrents !== false;
      if (state.torrents) ls.drop("aurora-torrents-off");
      else ls.set("aurora-torrents-off", "1");
    }
  }).catch(() => {});
  state.profiles = await api.profiles();
  const savedId = ls.get("aurora-profile");
  state.profile = state.profiles.find((p) => p.id === savedId) || null;
  return state.profiles;
};

// Who is watching on this device: the open profile or, with no server, the
// last one that was in (offline.js rememberWho). -> { id, kids, maxAge } or null
export const viewer = () =>
  state.profile ? { id: state.profile.id, kids: !!state.profile.kids, maxAge: state.profile.kids ? state.profile.kids.maxAge : null } : ls.json("aurora-offline-who");
export const isChild = () => !!(state.profile && state.profile.kids);
// A profile AND the audience it has now: what a screen remembers for one is
// never shown to the other (children mode on, or its age limit changed).
export const audienceKey = () =>
  state.profile ? `${state.profile.id}${state.profile.kids ? `~k${state.profile.kids.maxAge}` : ""}` : "";

// Each DEVICE remembers the profiles it uses, most recent first, and the profile gate puts them
// on top. Device-local on purpose.
const RECENTS_KEY = "aurora-recent-profiles";
const MAX_RECENTS = 10;

export const recentProfileIds = () => {
  const kept = ls.json(RECENTS_KEY);
  return Array.isArray(kept) ? kept.filter((x) => typeof x === "string") : [];
};

const rememberRecentProfile = (id) =>
  ls.setJson(RECENTS_KEY, [id, ...recentProfileIds().filter((x) => x !== id)].slice(0, MAX_RECENTS));

// Settings that follow the person (rule: personprefs.js): the profile's choices over this
// browser's player settings. The first time a person is seen here, what this browser had chosen
// is offered to their profile.
const MOVED_KEY = "aurora-prefs-moved"; // profile ids the one-time move is done for
const BOX_KEY = "aurora-player-box"; // this browser's own old choices, kept once
// a one-time move, remembered per profile on this browser
const movedList = (key) => { const kept = ls.json(key); return Array.isArray(kept) ? kept : []; };
const markMoved = (key, id) => { const kept = movedList(key); if (!kept.includes(id)) ls.setJson(key, [...kept, id].slice(-60)); };
// Night mode, dialogue boost and the subtitle look (rule: playerOptions.js): the same, with
// their own one-time move.
const MOVED_OPTIONS_KEY = "aurora-options-moved";
const applyPlayerOptions = (profile) => {
  try {
    const moved = movedList(MOVED_OPTIONS_KEY).includes(profile.id);
    const r = playerOptionsFor({ prefs: profile.prefs, local: playerPrefs.all(), moved });
    if (r.changed) ls.setJson("aurora-player", r.local);
    const done = () => markMoved(MOVED_OPTIONS_KEY, profile.id);
    if (!moved) {
      if (!Object.keys(r.owed).length) done();
      else {
        profile.prefs = { ...(profile.prefs || {}), ...r.owed };
        api.updateProfile(profile.id, { prefs: r.owed }).then(done).catch(() => {});
      }
    }
    // an open player (and Settings' preview) repaints with them
    if (r.changed) window.dispatchEvent(new CustomEvent("aurora:player-options"));
  } catch {}
};
const applyPersonPrefs = (profile) => {
  if (!profile || !profile.id) return;
  applyPlayerOptions(profile);
  try {
    const local = playerPrefs.all();
    let box = ls.json(BOX_KEY);
    if (!box || typeof box !== "object") {
      box = boxFrom(local);
      ls.setJson(BOX_KEY, box);
    }
    const moved = movedList(MOVED_KEY).includes(profile.id);
    const r = personPrefsFor({ prefs: profile.prefs, local, box, moved });
    if (r.changed) ls.setJson("aurora-player", r.local);
    const done = () => markMoved(MOVED_KEY, profile.id);
    if (moved) return;
    if (!Object.keys(r.owed).length) return done();
    profile.prefs = { ...(profile.prefs || {}), ...r.owed };
    api.updateProfile(profile.id, { prefs: r.owed }).then(done).catch(() => {});
  } catch {}
};
// A switch changed here: the active profile carries it to every device.
// A suggestion plays its trailer on Home (js/quietTrailer.js). Before it followed the person, a browser kept
// its own answer.
export const trailersWanted = () => {
  const said = ((state.profile && state.profile.prefs) || {}).homeTrailers;
  return typeof said === "boolean" ? said : playerPrefs.get("heroTrailers", true) !== false;
};
export const setPersonPref = (key, value) => {
  if (!state.profile) return;
  state.profile.prefs = { ...(state.profile.prefs || {}), [key]: value };
  api.updateProfile(state.profile.id, { prefs: { [key]: value } }).catch(() => {});
};
// Another device changed this profile's settings (the server says so with
// `profile_updated`): read the profile again and lay its choices down here.
export const refreshPersonPrefs = async () => {
  if (!state.profile) return;
  const id = state.profile.id;
  // (a switch flipped HERE during this read makes a new prefs object: the answer is older and
  // must not turn it back)
  const mine = state.profile.prefs;
  try {
    const me = (await api.profiles()).find((p) => p.id === id);
    if (!me || !state.profile || state.profile.id !== id) return;
    if (state.profile.prefs !== mine) return;
    state.profile.prefs = me.prefs || {};
    applyPersonPrefs(state.profile);
  } catch {}
};

// Is the active profile a kids one ({ maxAge } on its public view)?
export const isKids = () => !!(state.profile && state.profile.kids);

const enterProfile = async (profile, token = null) => {
  const changed = !state.profile || state.profile.id !== profile.id;
  // Kids mode switched on, off or to another limit on the profile that is
  // already active: as far as every list goes, that is a different person.
  const kidsAge = (p) => (p && p.kids ? p.kids.maxAge : null);
  const relist = changed || kidsAge(state.profile) !== kidsAge(profile);
  state.profile = profile;
  state.token = token;
  setAuthToken(token);
  // Kids profiles. Answers warmed for the last person are dropped: every list is filtered per
  // profile. Entering locks THIS BROWSER to the profile (a cookie, so it covers video and
  // images); leaving takes the household PIN at the profile wall. Awaited, so the requests
  // below are already the child's; a failure must not block entry.
  if (relist) forgetWarm();
  document.documentElement.toggleAttribute("data-kids", !!profile.kids);
  // index.html asks for watch state and Home before any code loads, when this says it may:
  // "open" (no password), "session" (this browser is signed in as it) or "token". Not for a kids profile (its door has to run first) or a
  // locked one.
  if (profile.kids || profile.locked) ls.drop("aurora-early");
  else ls.set("aurora-early", !profile.hasPassword ? "open" : state.user && state.user.profileId === profile.id ? "session" : "token");
  if (profile.kids) {
    try { await api.kidsEnter(profile.id); } catch {}
  }
  // The library list is filtered per profile too, so it is asked for again here, after the
  // lock. A kids profile that can't get its list gets an empty one, never the last person's.
  // (Not loaded yet: the boot loads it.)
  if (relist && state.library) {
    try { state.library = await api.library(profile.id); }
    catch { if (profile.kids) state.library = { movies: [], shows: [] }; }
  }
  // The profile's own settings (subtitle language, play the next episode,
  // subtitles on by themselves) land in this device's player settings — the
  // player and Preferences read those — so every device agrees.
  applyPersonPrefs(profile);
  rememberProfile(profile.id, token);
  rememberRecentProfile(profile.id);
  await refreshProgress();
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    // (the same hello ws.js sends: the heartbeat promise and visibility ride along)
    state.ws.send(JSON.stringify({ type: "hello", profile: profile.name, profileId: profile.id, hb: 60, app: "web", visible: document.visibilityState !== "hidden" }));
  }
  // `relist`: the lists this person may see differ from the last one's —
  // screens drop what they remembered (browse.js, search.js).
  window.dispatchEvent(new CustomEvent("aurora-profile", { detail: { profile, relist } }));
};
// While a profile is being entered the server's kids lock still names the last one, and a
// background read for the new one is refused: the prefetcher waits (prefetch.js `allowed`).
export const setProfile = async (profile, token = null) => {
  state.switching = true;
  try { return await enterProfile(profile, token); } finally { state.switching = false; }
};


// When the profile's history was last READ, and whose: a screen that has just read it saves the
// next one the same request (progressAge). Only a read that SUCCEEDED counts, or the player
// would save over a history it never saw.
let progressRead = { at: 0, profile: null, tag: null, wrote: 0 };
export const progressAge = () =>
  state.profile && progressRead.profile === state.profile.id && state.historyOf === state.profile.id
    ? Date.now() - progressRead.at
    : Infinity;

// Nothing was written here since the history was last asked for.
const untouched = () => progressAge() < Infinity && progressRead.wrote === historyWritten();
// Resolves true when the history was read from the server just now, false
// when it could not be (the player refuses to save over a history it could
// not read — see player.js).
export const refreshProgress = async () => {
  if (!state.profile) return false;
  const pid = state.profile.id;
  let read = false;
  try {
    let said, wrote;
    // A title rated or marked while the answer was on its way is not in it: asked again, once that
    // has arrived, or the press would vanish from the screen.
    for (let n = 0; n < 4; n++) {
      if (n) await writesSettled();
      wrote = historyWritten();
      said = await api.profileState(pid, untouched() ? progressRead.tag : null);
      if (!state.profile || state.profile.id !== pid) return false; // the profile changed while this was on its way
      if (wrote === historyWritten()) break;
    }
    if (said === SAME) { progressRead.at = Date.now(); return true; }
    progressRead = { at: Date.now(), profile: pid, tag: etagOf(said), wrote };
    const { progress, ratings, likedGenres, episodeProgress, streamProgress } = said;
    state.progress = progress || {};
    state.ratings = ratings || {};
    state.likedGenres = likedGenres || [];
    state.episodeProgress = episodeProgress || {};
    state.streamProgress = streamProgress || {};
    state.historyOf = pid;
    read = true;
  } catch {
    if (!state.profile || state.profile.id !== pid) return false;
    // Offline (or a blip): keep what we have — wiping it would drop every
    // resume point the moment the server is out of reach.
    if (!state.progress) state.progress = {};
    // ...unless what we have is the LAST profile's (a switch whose first read
    // failed): somebody else's history must not stand in for this one's.
    if (state.historyOf !== pid) {
      state.progress = {};
      state.ratings = {};
      state.likedGenres = [];
      state.episodeProgress = {};
      state.streamProgress = {};
      state.historyOf = null;
    }
  }
  // Progress made with no server is still queued on this device (offline.js) and is the truth
  // until delivered.
  try {
    const { queuedProgress } = await import("./offline.js");
    for (const r of await queuedProgress()) {
      if (r.profileId !== state.profile.id) continue;
      const have = state.progress[r.itemId];
      if (have && have.updatedAt >= r.at) continue;
      state.progress[r.itemId] = {
        position: Math.floor(r.position), duration: Math.floor(r.duration),
        finished: r.duration > 0 && r.position / r.duration > 0.95, updatedAt: r.at,
      };
    }
  } catch {}
  return read;
};

// What a page asks for as it opens. The first page after a load has the history
// already: entering the profile has just read it. A later one opens with the history in hand
// while nothing was written here since it was read and the socket, which says when another device
// moved it, has been up all along; the server is asked behind it, and a page that listens for
// "aurora-history" paints what turned out to be different.
let firstPage = true;
const IN_HAND_MS = 15 * 60 * 1000;
const START_MS = 10 * 1000; // (at a start the history is read a moment before the socket is up)
export const pageProgress = () => {
  const have = firstPage && progressAge() < 4000;
  firstPage = false;
  if (have) return Promise.resolve(true);
  const read = progressRead;
  const asked = refreshProgress();
  if (!untouched() || progressAge() > IN_HAND_MS || !state.wsSince || state.wsSince > read.at + START_MS) return asked;
  asked.then(() => { if (progressRead !== read) dispatchEvent(new Event("aurora-history")); });
  return Promise.resolve(true);
};

// The star rating for an item, by library id or IMDb id (0 = unrated).
export const ratingFor = (key) => (key && state.ratings[key]) || 0;

// Progress for a streamed episode (by show imdbId + season + episode), or null.
export const episodeProgressFor = (imdbId, season, episode) =>
  (imdbId && state.episodeProgress && state.episodeProgress[`${imdbId}:${season}:${episode}`]) || null;

// One library request in flight at a time: after a library change the socket
// handler and the screen on show (a grid, search) both ask for a fresh copy in
// the same moment — they share one answer instead of fetching it twice.
let libraryLoading = null;
export const loadLibrary = async (force = false) => {
  if (!state.library || force) {
    if (!libraryLoading) {
      libraryLoading = api.library(state.profile && state.profile.id)
        .then((lib) => { state.library = lib; return lib; })
        .finally(() => { libraryLoading = null; });
    }
    await libraryLoading;
  }
  return state.library;
};

export const progressFor = (itemId) => state.progress[itemId] || null;

// The download queue as this profile sees it: /api/downloads at boot, then download_update
// (main.js). The server marks each job "mine" and never says who asked otherwise.
export const downloads = new Map();
export const myDownloads = () => (state.profile ? [...downloads.values()].filter((j) => j.mine) : []);
// Finished, indexed, and not yet opened by the person who asked for it.
export const readyDownloads = () =>
  myDownloads().filter((j) => j.status === "done" && j.libraryId && !j.seenAt);
// What the Downloads page holds under "Ready to watch": what you asked for, until you watched it
// or a month went by. `fresh`: the ones that came since you last looked there.
const READY_FOR = 30 * 86400000;
export const readyToWatch = ({ fresh = false } = {}) => {
  const looked = fresh ? Number(ls.get("aurora-ready-looked")) || 0 : 0;
  return myDownloads().filter((j) => {
    const at = Date.parse(j.doneAt) || 0;
    return !j.smart && j.status === "done" && j.libraryId && Date.now() - at < READY_FOR && !(progressFor(j.libraryId) || {}).finished && (!fresh || (!j.seenAt && at > looked));
  });
};

// What this profile's history says about a title: started, finished, last touched.
// `progress[item.id]` only answers for a downloaded FILM: a show's history is under each
// EPISODE's id, a streamed film's under its torrent file, a streamed episode's in a map keyed
// by show.
export const watchState = (item) => {
  if (!item) return { started: false, finished: false, at: 0 };
  const isShow = item.type === "show";
  // One entry per EPISODE (or film), whichever alias it was watched under: the file and the
  // stream both key to "season:episode", so watching one twice does not finish a two-episode
  // show.
  const byKey = new Map();
  const add = (key, p) => {
    if (!p) return;
    const cur = byKey.get(key);
    if (!cur || (cur.updatedAt || 0) < (p.updatedAt || 0)) byKey.set(key, p);
  };
  const libKeys = new Set();
  if (isShow) {
    for (const s of item.seasons || []) {
      for (const e of s.episodes || []) {
        const key = `${e.season ?? s.number}:${e.episode}`;
        libKeys.add(key);
        add(key, state.progress[e.id]);
      }
    }
    if (item.imdbId) {
      const prefix = `${item.imdbId}:`;
      for (const [key, p] of Object.entries(state.episodeProgress)) {
        if (key.startsWith(prefix)) add(key.slice(prefix.length), p);
      }
    }
  } else {
    add("film", state.progress[item.id]);
    if (item.imdbId) {
      add("film", state.streamProgress[item.imdbId]);
      add("film", state.progress[`stream|${item.imdbId}`]);
    }
  }

  const seen = [...byKey.values()];
  const doneKeys = new Set([...byKey].filter(([, p]) => p.finished).map(([k]) => k));
  return {
    started: seen.length > 0,
    // A series is only done when every episode we can see is done. For a
    // streamable one we cannot see the full run at all, so it stays "in
    // progress" rather than claiming you finished it after one episode.
    finished: isShow
      ? libKeys.size > 0 && [...libKeys].every((k) => doneKeys.has(k))
      : doneKeys.size > 0,
    at: seen.reduce((latest, p) => Math.max(latest, p.updatedAt || 0), 0),
  };
};

// The title's history for an item that has no alias row of its own yet — a
// torrent of an episode watched before from another source, or a stream item
// for a film played as a library file. Same identity, so same resume point.
export const titleProgressFor = (item) => {
  if (!item || !item.imdbId) return null;
  if (item.season != null && item.episode != null) {
    return state.episodeProgress[`${item.imdbId}:${item.season}:${item.episode}`] || null;
  }
  return state.streamProgress[item.imdbId] || null;
};
