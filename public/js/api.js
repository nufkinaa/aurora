// Thin API client.
import { takeBlur } from "./blur.js";
import { ls, keepHere } from "./store.js";

// Unlock token for the active protected profile, attached to every request so
// the server lets through reads/writes for that profile.
let authToken = null;
export const setAuthToken = (t) => { authToken = t || null; };

// What this browser can play (avcaps.js): the id of its report, put on reads that ask how a
// title plays (?caps=). The last load's id until this load's report is answered.
const CAPS_KEY = "aurora-caps-id";
let capsIdNow = /^[0-9a-f]{16}$/.test(ls.get(CAPS_KEY)) ? ls.get(CAPS_KEY) : null;
export const capsId = () => capsIdNow;
export const setCapsId = (id) => {
  if (typeof id !== "string" || !/^[0-9a-f]{16}$/.test(id)) return;
  capsIdNow = id;
  ls.set(CAPS_KEY, id);
};

const withToken = (headers = {}) =>
  authToken ? { ...headers, "X-Profile-Token": authToken } : headers;
// GETs say they can take blur-up placeholders beside the answer (lib/blurup.js)
const withBlur = (options, headers) =>
  !options.method || String(options.method).toUpperCase() === "GET" ? { ...headers, "X-Blur": "1" } : headers;

// Boot's first questions are already on the wire: index.html asks them before any code arrives.
// A plain GET that matches one takes that answer, once, only while fresh, and only a 200: a
// refusal or an old answer must never stand in for a real one.
const EARLY_MAX_AGE_MS = 15000;
// Signed in as the remembered profile (main.js, once "who am I" says so): what was asked with the
// cookie alone is that profile's own answer, whatever unlock token the call carries by now.
let earlyIsMine = false;
export const trustEarly = () => { earlyIsMine = true; };
const takeEarly = (url, options) => {
  try {
    const store = window.__auroraEarly;
    if (!store || options.method || options.body || options.priority || options.signal) return null;
    // The one call that names its own token: boot's "who am I", asked with
    // the remembered profile's unlock token before any profile is active
    // (api.me). The early one went out with the same token, or with none.
    let token = authToken || "";
    if (options.headers) {
      const names = Object.keys(options.headers);
      if (names.length !== 1 || names[0] !== "X-Profile-Token") return null;
      token = options.headers["X-Profile-Token"] || "";
    }
    const key = !store[`${url}|${token}`] && earlyIsMine ? `${url}|` : `${url}|${token}`;
    const hit = store[key];
    if (!hit) return null;
    delete store[key];
    return performance.now() - hit.at <= EARLY_MAX_AGE_MS ? hit : null;
  } catch {
    return null;
  }
};

// Home as the page asked for it before any code was here: has it come?
const earlyHome = (pid) => {
  const store = (typeof window !== "undefined" && window.__auroraEarly) || {};
  return store[Object.keys(store).find((k) => k.startsWith(`/api/home?profile=${encodeURIComponent(pid)}|`))] || null;
};
export const homeHasCome = (pid) => !!(earlyHome(pid) || {}).come;
// …and what it says, read beside the call that will take it (null: it was not asked for, or refused)
export const homeAhead = async (pid) => {
  const early = earlyHome(pid);
  const r = early && (await early.res);
  return r && r.ok ? r.clone().json() : null;
};

// How long a request may take. Without a limit a server that goes silent leaves a screen on its
// skeleton for minutes, and the boot blank. The limit is for the FIRST BYTE: once an answer has
// started, only a silence ends it. Same rule and numbers as the TV app (tv-native/src/api.ts).
//   what boot waits for before it can draw anything      20 s
//   reads                                                45 s
//   the calls that think, and the big lists              90 s
//   writes                                               30 s
//   a file on its way up (an avatar)                     no limit
const IDLE_MS = 30000;
const BOOT_PATHS = /^\/api\/(me|server-info|profiles|profiles\/[^/]+\/state)$/;
const BIG_PATHS = /^\/api\/(ai\/|torrents\/sources|discover\/(search|catalog)|catalog|xray|library|browse|search|person\/)/;
export const requestLimitMs = (url, options = {}) => {
  if (options.body != null && typeof options.body !== "string") return 0;
  const path = String(url).split("?")[0];
  if (BIG_PATHS.test(path)) return 90000;
  if (BOOT_PATHS.test(path)) return 20000;
  return String(options.method || "GET").toUpperCase() === "GET" ? 45000 : 30000;
};
// What a caller catches. Not an AbortError: that name means "the caller gave
// up" and is passed over in silence everywhere (the error reports included —
// this one is counted, as a request that got no answer).
const tooSlow = (url, why = "The server took too long to answer") => {
  const err = new Error(why);
  err.name = "TimeoutError";
  err.timeout = true;
  err.url = url;
  return err;
};
// `p`, or a TimeoutError after `ms` (0: no limit).
const within = (p, ms, url, why) => {
  if (!(ms > 0)) return p;
  let timer = 0;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(tooSlow(url, why)), ms); });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
};
// The answer's text, given up on only when the line goes quiet for IDLE_MS.
const readText = async (res, url, giveUp = null) => {
  const quiet = "The connection went quiet";
  const fail = (err) => { if (err && err.timeout && giveUp) { try { giveUp(err); } catch {} } throw err; };
  // (no readable stream to watch — an old browser, a stubbed answer: the whole text, on a longer leash)
  if (!res.body || typeof res.body.getReader !== "function") return within(res.text(), IDLE_MS * 2, url, quiet).catch(fail);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    for (;;) {
      const { done, value } = await within(reader.read(), IDLE_MS, url, quiet);
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } catch (err) {
    try { reader.cancel().catch(() => {}); } catch {}
    return fail(err);
  }
};

export const SAME = Symbol("same");
const tagOf = new WeakMap();
export const etagOf = (answer) => tagOf.get(answer) || null;
// In words, because screens print an error's message: the browser's own ("Failed to fetch", "Load
// failed") and "502 /api/profiles/x" are nothing for a person. (door.js whyNot says the same.)
const NO_ANSWER = "Can't reach Aurora. Check your connection and try again.";
const NO_WORDS = "Something went wrong on the server. Try again in a moment.";
const json = async (url, options = {}, attempt = 0) => {
  let res = null;
  const limit = requestLimitMs(url, options);
  const early = attempt === 0 ? takeEarly(url, options) : null;
  if (early) {
    let r = null;
    try {
      // (its time started when the page asked, not now)
      r = await within(early.res, limit ? Math.max(1, limit - (performance.now() - early.at)) : 0, url);
    } catch (err) {
      // it has had its time: the same end as the ordinary request below,
      // not a second wait of the same length. Any other failure is asked again.
      if (err && err.timeout) throw err;
    }
    // (a 429 is an answer too — "wait, then ask again": the turn-taking below
    // waits what the server asked instead of asking again this instant)
    if (r && (r.ok || r.status === 429)) res = r;
  }
  // One switch ends the request, whoever pulls it: the caller's own signal
  // (a newer search replaced this one), the first-byte limit, or an answer
  // that went quiet half-way.
  const ctrl = !res && typeof AbortController === "function" ? new AbortController() : null;
  let late = null;
  if (!res) {
    const outer = options.signal;
    if (ctrl && outer) {
      if (outer.aborted) ctrl.abort();
      else outer.addEventListener("abort", () => ctrl.abort(), { once: true });
    }
    const timer = ctrl && limit ? setTimeout(() => { late = tooSlow(url); ctrl.abort(late); }, limit) : 0;
    try {
      res = await fetch(url, { ...options, ...(ctrl ? { signal: ctrl.signal } : {}), headers: withBlur(options, withToken(options.headers)) });
    } catch (err) {
      // the limit: no second try — the screen's own "Try again" is the retry
      if (late) throw late;
      // the caller gave up on this one (a newer search replaced it): not a blip
      if (err && err.name === "AbortError") throw err;
      // A network blip: GETs are retried twice after a breath. HTTP error statuses are NOT:
      // some are meaningful (the transcode probe's 504 means "not ready").
      const method = (options.method || "GET").toUpperCase();
      // (two retries, ~1.2s in all — a dead server used to take 2.5s to admit)
      if (method === "GET" && attempt < 2) {
        clearTimeout(timer);
        await new Promise((r) => setTimeout(r, 350 * (attempt + 1) + Math.random() * 150));
        return json(url, options, attempt + 1);
      }
      if (/failed to fetch|networkerror|load failed/i.test(err.message)) err.message = NO_ANSWER;
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
  // "Too many at once — try again in a moment" (the server's turn-taking for
  // its heavy answers, lib/admission.js): wait what it asks, plus a random
  // bit so a crowd does not come back together, and ask again. Twice at most.
  if (res.status === 429 && (options.method || "GET").toUpperCase() === "GET" && attempt < 2) {
    const after = Math.min(5, Math.max(0.5, parseFloat(res.headers.get("Retry-After")) || 1));
    try { if (res.body) res.body.cancel().catch(() => {}); } catch {} // (its body is not read: let the connection go)
    await new Promise((r) => setTimeout(r, after * 1000 + Math.random() * 1500));
    // (the next try has its own time limit: being asked to wait is not the server failing to answer)
    return json(url, options, attempt + 1);
  }
  const giveUp = ctrl ? (err) => ctrl.abort(err) : null;
  if (!res.ok) {
    // Surface the server's own `error` when it sent one: routes reject with a
    // message written for the viewer ("that name is already taken"), which is
    // far more use than "400 /api/profiles". Falls back to the status line (a proxy's own page
    // while the server restarts: to a sentence).
    let msg = "";
    let body = null;
    try { body = JSON.parse(await readText(res, url, giveUp)); msg = (body && body.error) || ""; } catch {}
    // `net`: nobody answered. The worker says so ("offline", sw.js), or a proxy without a word of
    // Aurora's, as while Aurora starts again.
    const away = res.status === 503 && msg === "offline";
    const err = new Error(away ? NO_ANSWER : msg || (res.status >= 500 ? NO_WORDS : `${res.status} ${url}`));
    if (away || (!msg && res.status >= 502 && res.status <= 504)) err.net = true;
    // the status, and the one flag a caller acts on: "ask for the household PIN"
    err.status = res.status;
    if (body && body.pinRequired) err.pinRequired = true;
    // (refused by the age gate: children mode)
    if (body && body.kids === true) err.kids = true;
    if (body && body.code) err.code = body.code;
    // (a title whose file has gone: what it was, and where it is now: gone.js)
    if (body && (body.was || body.now)) { err.was = body.was || null; err.now = body.now || null; }
    // (auth-round) which input the refusal belongs to, and a 429's wait in seconds
    if (body && typeof body.field === "string") err.field = body.field;
    if (body && typeof body.retryAfter === "number") err.retryAfter = body.retryAfter;
    if (body && typeof body.why === "string") err.why = body.why;
    // A new password is due on this profile (the admin's "Reset password"). Read BEFORE
    // `signinRequired`: the refusal carries both. The app raises resetwall.js (through
    // main.js).
    if (res.status === 401 && body && body.passwordResetRequired) {
      err.passwordResetRequired = true;
      try { window.dispatchEvent(new CustomEvent("aurora-password-reset", { detail: { url, profileId: body.profileId || null } })); } catch {}
      throw err;
    }
    // The admin signed this profile out (Kick, Reset password) and this tab
    // is still showing the unlock it had: back to the sign-in / profile wall.
    if (res.status === 401 && body && body.signedOut) {
      err.signedOut = true;
      try { window.dispatchEvent(new CustomEvent("aurora-signed-out", { detail: { url } })); } catch {}
      throw err;
    }
    // The sign-in wall refused this. The caller gets its error, and the app is told, so it goes
    // to the sign-in screen (session.js) instead of failing screen by screen.
    if (res.status === 401 && body && body.signinRequired) {
      err.signinRequired = true;
      try { window.dispatchEvent(new CustomEvent("aurora-signin-required", { detail: { url } })); } catch {}
    }
    throw err;
  }
  const tag = res.headers && typeof res.headers.get === "function" ? res.headers.get("etag") : null;
  if (options.known && tag === options.known) {
    try { if (res.body) res.body.cancel().catch(() => {}); } catch {}
    return SAME;
  }
  // Children mode: Home and the library say whom they were filtered for (X-Aurora-Kids). An
  // answer that disagrees with this tab means the account changed elsewhere; js/childmode.js
  // follows.
  let kidsSaid = null;
  const path = String(url).split("?")[0];
  try {
    if (path === "/api/home" || path === "/api/library") {
      kidsSaid = (res.headers && typeof res.headers.get === "function" ? res.headers.get("X-Aurora-Kids") : null) || "";
      window.dispatchEvent(new CustomEvent("aurora-kids-answer", { detail: { kids: kidsSaid || null, url } }));
    }
  } catch {}
  // the tiny pictures that ride beside an answer go to blur.js; the screen
  // gets the answer it always got
  const out = takeBlur(JSON.parse(await readText(res, url, giveUp)));
  if (tag && out && typeof out === "object") tagOf.set(out, tag);
  // (Home's answer carries whom it was filtered for, out of sight of JSON:
  // home.js never keeps one made for another audience — screens/home.js audOk)
  if (path === "/api/home" && kidsSaid !== null && out && typeof out === "object") {
    try { Object.defineProperty(out, "auroraKids", { value: kidsSaid, enumerable: false }); } catch {}
  }
  return out;
};

let changelogP = null;
let versionP = null;

// A short-lived cache for GETs a screen is likely to ask for next (prefetch.js fills it). What
// changes a list forgets its entries first (toggleWatchlist); a failed fetch drops out at once.
const warm = new Map(); // url -> { at, p }
const WARM_TTL = 90 * 1000;
// `low` marks a prefetch: the browser queues it behind anything the screen
// is actually waiting for (Fetch Priority API; ignored where unsupported).
// (`after`: what it is built from is still being written)
const warmed = (url, ttl = WARM_TTL, { low = false, after = null } = {}) => {
  const hit = warm.get(url);
  if (hit && Date.now() - hit.at < ttl) return hit.p;
  const ask = () => json(url, low ? { priority: "low" } : {});
  const p = after ? after.then(ask) : ask();
  warm.set(url, { at: Date.now(), p });
  p.catch(() => warm.delete(url));
  return p;
};
// Drop warmed answers whose URL starts with `prefix` (no prefix: all).
export const forgetWarm = (prefix = "") => {
  for (const k of [...warm.keys()]) if (k.startsWith(prefix)) warm.delete(k);
  // (and a Home on its way: asked for whoever was here before — children
  // mode switched on or off on this very profile is someone else, list-wise)
  if (!prefix || "/api/home".startsWith(prefix)) homeInFlight.clear();
};

const post = (url, body, more = null) =>
  json(url, {
    ...more,
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

const homeInFlight = new Map(); // profile id -> { p, gen }: the request on its way

// Writes still on their way, and how many there were. Home is built from what they change, and
// leaving the player saves and opens Home at the same moment: a read waits for them (a few seconds
// at most), and an answer that set out before the latest one is asked for again: it would bring
// back what was just taken off.
//   historyWrite   what a profile's state holds: places, marks, stars (state.js refreshProgress)
//   listWrite      what only Home and My List hold
const writes = new Set();
let writeGen = 0;
let historyGen = 0;
export const historyWritten = () => historyGen; // (moves with every write of the first kind)
const listWrite = (p) => {
  writeGen++;
  writes.add(p);
  const done = () => { writes.delete(p); };
  p.then(done, done);
  return p;
};
const historyWrite = (p) => {
  historyGen++;
  for (const k of warm.keys()) if (k.includes("/watch-history?")) warm.delete(k); // (what You shows: `mine`)
  return listWrite(p);
};
const WRITE_WAIT_MS = 3000;
export const writesSettled = () =>
  writes.size
    ? Promise.race([Promise.allSettled([...writes]), new Promise((r) => setTimeout(r, WRITE_WAIT_MS))])
    : null;

export const api = {
  // An AirPlay link for the stream an Apple TV should play (public/js/airplay.js,
  // src/routes/airplay.js) -> { url, expiresAt, needed }
  airplayLink: (path, profileId) => post("/api/airplay/link", { path, ...(profileId ? { profile: profileId } : {}) }),
  // What a list shows and sorts by, of everything here (a title's page asks for the title itself).
  // `profileId` is in the address because the service worker keeps answers by URL: offline, a
  // child must never get the list a grown-up loaded here.
  library: (profileId) => json(`/api/library?slim=1${profileId ? `&profile=${encodeURIComponent(profileId)}` : ""}`),
  // One Home request in flight per profile, shared by the screen, its refresh and the prefetch
  // (after the history writes on their way, see above).
  home: (profileId) => {
    const key = profileId || "";
    const hit = homeInFlight.get(key);
    if (hit && hit.gen === writeGen) return hit.p;
    const url = `/api/home?profile=${encodeURIComponent(key)}`;
    const wait = writesSettled();
    const entry = { gen: writeGen, p: null };
    entry.p = (wait ? wait.then(() => json(url)) : json(url)).then((said) => (entry.gen === writeGen ? said : api.home(profileId))).finally(() => {
      if (homeInFlight.get(key) === entry) homeInFlight.delete(key);
    });
    homeInFlight.set(key, entry);
    return entry.p;
  },
  // Pass the active profile so torrent items can be rebuilt from stored state
  // after a page refresh (harmless for library items).
  // `low`: a prefetch (prefetch.js) — same answer, queued behind real work
  item: (id, { low = false } = {}) => {
    const profile = ls.get("aurora-profile") || "";
    // ?caps=: how the file plays in THIS browser comes back with it (`play`)
    const caps = capsIdNow ? `${profile ? "&" : "?"}caps=${capsIdNow}` : "";
    // (a party watches one and the same file: the version you chose for yourself waits)
    const same = /[?&]party=/.test(globalThis.location?.hash || "") ? `${profile || caps ? "&" : "?"}exact=1` : "";
    return warmed(`/api/item/${encodeURIComponent(id)}${profile ? `?profile=${encodeURIComponent(profile)}` : ""}${caps}${same}`, 60 * 1000, { low });
  },
  // This copy is the one Play uses for its title, from now on and everywhere.
  chooseVersion: (profileId, itemId) => post(`/api/profiles/${encodeURIComponent(profileId)}/version`, { itemId }),
  // what this browser can play (avcaps.js) → { id }
  reportCaps: (report) => post("/api/caps", report),
  search: (q) => json(`/api/search?q=${encodeURIComponent(q)}`),
  // The one ranked search (library + catalogue + a related tail). `wait`:
  // also wait for the live catalogue; `pin`: the card that is first now.
  // `voice`: q is what the microphone heard (the server tidies it, media/spoken.js).
  searchAll: (q, { wait = false, ahead = false, commit = false, voice = false, pin = null, profileId = "", signal } = {}) =>
    json(
      `/api/search?v=2&q=${encodeURIComponent(q)}${wait ? "&wait=1" : ahead ? "&ahead=1" : ""}${commit ? "&commit=1" : ""}${voice ? "&voice=1" : ""}` +
        `${pin ? `&pin=${encodeURIComponent(pin)}` : ""}${profileId ? `&profile=${encodeURIComponent(profileId)}` : ""}`,
      { signal },
    ),
  // Recent searches live on the server, per profile: every device shows the same list.
  recentSearches: (profileId) => json(`/api/profiles/${profileId}/searches`),
  addRecentSearch: (profileId, q) => post(`/api/profiles/${profileId}/searches`, { q }),
  removeRecentSearch: (profileId, q) =>
    json(`/api/profiles/${profileId}/searches`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(q == null ? {} : { q }),
    }),

  // Torrent stream sources for a title (movies + per-episode series)
  torrentSources: ({ type, title, year, season, episode }) => {
    const p = new URLSearchParams({ type, title });
    if (year) p.set("year", year);
    if (season) p.set("season", season);
    if (episode) p.set("episode", episode);
    return json(`/api/torrents/sources?${p.toString()}`);
  },
  torrentStatus: (infoHash) => json(`/api/torrents/status/${infoHash}`),
  // The library copy of a stream identity (movie, or one episode), or null.
  libraryFor: ({ imdbId, type, title, year, season, episode }) => {
    const p = new URLSearchParams();
    if (imdbId) p.set("imdbId", imdbId);
    if (type) p.set("type", type);
    if (title) p.set("title", title);
    if (year) p.set("year", year);
    if (season) p.set("season", season);
    if (episode) p.set("episode", episode);
    return json(`/api/library/for?${p.toString()}`).then((r) => (r && r.item) || null);
  },
  // `ahead`: for a title nobody has reached for. Only what the server has on file: else null, and the
  // title's page asks for itself.
  discoverMeta: (type, id, { low = false, ahead = false } = {}) => {
    const url = `/api/discover/meta/${type}/${id}`;
    if (!ahead || warm.has(url)) return warmed(url, 10 * 60 * 1000, { low });
    return json(`${url}?ahead=1`, { priority: "low" }).then((m) => {
      if (m && !warm.has(url)) warm.set(url, { at: Date.now(), p: Promise.resolve(m) });
      return m;
    });
  },
  discoverCollection: (type, id, tmdbId) =>
    json(
      `/api/discover/collection/${type}/${encodeURIComponent(id)}${tmdbId ? `?tmdbId=${tmdbId}` : ""}`,
    ),
  // Asked by the gear dot, the New tab's dot, the report sheet and the
  // pages themselves — one request, shared (a failure lets the next ask retry).
  changelog: () => changelogP || (changelogP = json("/api/changelog").catch((e) => { changelogP = null; throw e; })),
  // { version } alone — what the nav's dots need at boot (the full changelog
  // is only fetched by the page that prints it)
  version: () => versionP || (versionP = json("/api/changelog?head=1").catch((e) => { versionP = null; throw e; })),
  introAuto: (id) => json(`/api/intro/auto/${encodeURIComponent(id)}`),
  // the progress bar's preview pictures ({ ready:false } until made — media/scrubsprites.js)
  scrubIndex: (id) => json(`/api/scrub/${encodeURIComponent(id)}`),
  // Which episode comes after this one: the server's one rule (src/media/nextep.js), by library
  // id or by a streamed episode's identity. -> { next: null | {kind:"library"|"stream",…} }
  nextEpisode: ({ id, imdbId, season, episode, title, year }) => {
    const p = new URLSearchParams();
    if (id) p.set("id", id);
    else {
      p.set("imdbId", imdbId);
      p.set("season", season);
      p.set("episode", episode);
      if (title) p.set("title", title);
      if (year) p.set("year", year);
    }
    return json(`/api/next-episode?${p.toString()}`);
  },
  segments: ({ imdbId, season, episode, duration }) =>
    json(`/api/segments?imdbId=${encodeURIComponent(imdbId)}${season ? `&season=${season}` : ""}${episode ? `&episode=${episode}` : ""}${duration ? `&duration=${Math.round(duration)}` : ""}`),
  // cast, crew, ratings, facts — and one episode's own, for a series
  xray: ({ type, imdbId, season, episode, keys }) =>
    warmed(`/api/xray?type=${type}&imdbId=${encodeURIComponent(imdbId)}` +
      (season ? `&season=${season}&episode=${episode}` : "") + (keys && keys.length ? `&keys=${encodeURIComponent(keys.join(","))}` : ""), 10 * 60 * 1000),
  // A person (the sheet behind a press on an actor or director): `id` is what
  // X-Ray handed out ("tmdb:525") or "name:<their name>" with the title it was
  // pressed on. Not warmed: its titles carry this profile's My List marks.
  person: (id, { of = null, type = null, profile = null } = {}) =>
    json(`/api/person/${encodeURIComponent(id)}?` + [
      of && `of=${encodeURIComponent(of)}`, type && `type=${encodeURIComponent(type)}`, profile && `profile=${encodeURIComponent(profile)}`,
    ].filter(Boolean).join("&")),
  // what the household has been watching lately (the empty Search screen)
  popular: (profileId, { low = false } = {}) => warmed(`/api/popular?profile=${encodeURIComponent(profileId || "")}`, 5 * 60 * 1000, { low }),
  party: (code) => json(`/api/party/${encodeURIComponent(code)}`),
  // q: original | 1080 | 720 | 480; hevc: this browser plays HEVC in MP4
  offlineOptions: (id, plays) => json(`/api/offline/options/${encodeURIComponent(id)}?${plays}`),
  offlinePrepare: (id, q, plays) => post(`/api/offline/prepare/${encodeURIComponent(id)}?q=${encodeURIComponent(q || "720")}&${plays}`, {}),
  offlineStatus: (id, q, plays = "") => json(`/api/offline/status/${encodeURIComponent(id)}?q=${encodeURIComponent(q || "720")}&${plays}`),
  // the phone's Cancel: the server stops making a copy nobody else waits for
  offlineCancel: (id, q, plays) => post(`/api/offline/cancel/${encodeURIComponent(id)}?q=${encodeURIComponent(q || "720")}&${plays}`, {}),
  // asked through the service worker so it keeps the answer for an offline boot (offline.js)
  warmOffline: (url) => json(url, { cache: "no-store" }),
  // "save it to this device too" before the server has it (docs/downloads.md)
  offlineWishes: (profileId, deviceId) => json(`/api/profiles/${encodeURIComponent(profileId)}/offline-wishes?device=${encodeURIComponent(deviceId)}`, { cache: "no-store" }),
  offlineWishAdd: (profileId, body) => post(`/api/profiles/${encodeURIComponent(profileId)}/offline-wishes`, body),
  offlineWishRemove: (profileId, wishId) => json(`/api/profiles/${encodeURIComponent(profileId)}/offline-wishes/${encodeURIComponent(wishId)}`, { method: "DELETE" }),
  offlineWishSaved: (profileId, wishId) => post(`/api/profiles/${encodeURIComponent(profileId)}/offline-wishes/${encodeURIComponent(wishId)}/saved`, {}),
  offlineWishOptions: (q) => json(`/api/offline/wish-options?${new URLSearchParams(q).toString()}`),
  parties: (profile) => json(`/api/party${profile ? `?profile=${encodeURIComponent(profile)}` : ""}`),
  // `profileId` (optional): the row comes back in that person's order, with
  // what they have already watched left out.
  discoverSimilar: (type, id, tmdbId, profileId) => {
    const q = [tmdbId ? `tmdbId=${tmdbId}` : "", profileId ? `profile=${encodeURIComponent(profileId)}` : ""].filter(Boolean).join("&");
    return json(`/api/discover/similar/${type}/${encodeURIComponent(id)}${q ? `?${q}` : ""}`);
  },
  // Franchise order (src/routes/franchises.js — one set of answers for the
  // website, the TV and the phone): the title page's "Part of …" line, the
  // franchise page, the end card's next film, the person's order switch.
  franchiseFor: (imdbId, { type = "movie", tmdbId = null, profileId = null } = {}) => {
    const q = new URLSearchParams({ type });
    if (tmdbId) q.set("tmdbId", tmdbId);
    if (profileId) q.set("profile", profileId);
    return warmed(`/api/franchises/for/${encodeURIComponent(imdbId)}?${q}`, 5000);
  },
  trailer: (imdbId, type) => json(`/api/trailer?imdbId=${imdbId}&type=${type}`),
  franchise: (id, { profileId = null, order = null } = {}) => {
    const q = new URLSearchParams();
    if (profileId) q.set("profile", profileId);
    if (order) q.set("order", order);
    return json(`/api/franchises/${encodeURIComponent(id)}${q.toString() ? `?${q}` : ""}`);
  },
  franchiseNext: (imdbId, profileId = null) =>
    json(`/api/franchises/next/${encodeURIComponent(imdbId)}${profileId ? `?profile=${encodeURIComponent(profileId)}` : ""}`),
  setFranchiseOrder: (id, profileId, order) => post(`/api/franchises/${encodeURIComponent(id)}/order`, { profile: profileId, order }),
  // One page of a Browse category (see /api/catalog). Paged per genre, so a
  // niche genre has a deep list of its own rather than a slice of trending.
  // (`failed`: the catalogue did not give the page. Not the end of the list, and not kept.)
  catalog: ({ type, category, genre, page = 0, low = false }) => {
    const url = `/api/catalog?type=${encodeURIComponent(type)}&category=${encodeURIComponent(category)}` +
      (genre ? `&genre=${encodeURIComponent(genre)}` : "") + `&page=${page}`;
    return warmed(url, WARM_TTL, { low }).then((r) => {
      if (r && r.failed) { warm.delete(url); throw new Error("the catalogue did not give the page"); }
      return r;
    });
  },
  catalogGenres: (type, { low = false } = {}) => warmed(`/api/catalog/genres?type=${encodeURIComponent(type)}`, 10 * 60 * 1000, { low }),
  // The IMDb id for a library title, so the one detail page can also offer
  // stream sources for something you already own (see /api/imdb-for).
  imdbFor: (type, title, year) =>
    json(`/api/imdb-for?type=${encodeURIComponent(type)}&title=${encodeURIComponent(title)}` +
      (year ? `&year=${encodeURIComponent(year)}` : "")),
  discover: () => json("/api/discover"),
  discoverSearch: (q) => json(`/api/discover/search?q=${encodeURIComponent(q)}`),
  // release: the stream's file name — the subtitles timed for it come first
  torrentSubtitles: (type, id, season, episode, release = null) => {
    const p = new URLSearchParams();
    if (season) p.set("season", season);
    if (episode) p.set("episode", episode);
    if (release) p.set("release", String(release).slice(0, 200));
    const qs = p.toString();
    return json(`/api/torrents/subtitles/${type}/${id}${qs ? "?" + qs : ""}`);
  },

  serverInfo: () => json("/api/server-info"),

  // Sign-in: the session is an HttpOnly cookie. `keep`: whether this device stays signed in
  // (store.js keepHere). `token`: an unlock token to ask with before any
  // profile is active.
  me: (token) => json("/api/me", token ? { headers: { "X-Profile-Token": token } } : {}),
  login: (username, password, keep) => post("/api/auth/login", { username, password, keep }),
  logout: () => post("/api/auth/logout", {}),
  signupRequest: (fields) => post("/api/auth/signup", fields),
  accountSessions: () => json("/api/auth/sessions"),
  revokeSession: (key) => json(`/api/auth/sessions/${encodeURIComponent(key)}`, { method: "DELETE" }),
  // transition-mode onboarding: is there an unclaimed account behind this
  // profile, and claim it (sets username/password/email, signs you in)
  claimable: (profileId) => json(`/api/auth/claimable/${encodeURIComponent(profileId)}`),
  claimAccount: (fields) => post("/api/auth/claim", fields),
  // session → profile unlock token (a signed-in device never retypes the password)
  sessionProfileToken: () => post("/api/auth/profile-token", {}),
  setProfileEmail: (profileId, email) => post(`/api/profiles/${encodeURIComponent(profileId)}/email`, { email }),
  googleWebFinish: (state, keep, here) => post("/api/auth/google/web-finish", { state, keep, here }),
  // TV pairing by QR: the phone's confirm screen (#/pair/:code)
  devicePairDescribe: (code) => json(`/api/auth/device/describe/${encodeURIComponent(code)}`),
  devicePairApprove: (code) => post("/api/auth/device/approve", { code }),
  googleStart: () => post("/api/auth/google/start", {}),
  googlePoll: (pollId, keep) => post("/api/auth/google/poll", { pollId, keep }),
  googleLink: (pollId) => post("/api/auth/google/link", { pollId }),
  // ---- auth-round: Google with a purpose, password reset ----
  googleStartFor: (intent) => post("/api/auth/google/start", { intent }),
  resetOptions: () => json("/api/auth/reset/options"),
  resetRequest: (identifier, note) => post("/api/auth/reset/request", { identifier, note }),
  resetRequestFor: (profileId, note) => post("/api/auth/reset/request", { profileId, note }),
  resetStatus: (ticket) => post("/api/auth/reset/status", { ticket }),
  resetWithCode: (identifier, code) => post("/api/auth/reset/code", { identifier, code }),
  resetWithCodeFor: (profileId, code) => post("/api/auth/reset/code", { profileId, code }),
  resetEmail: (identifier) => post("/api/auth/reset/email", { identifier }),
  resetCheck: (token) => post("/api/auth/reset/check", { token }),
  resetComplete: (token, newPassword, signOutOthers = true, keep = undefined) => post("/api/auth/reset/complete", { token, newPassword, signOutOthers, keep }),
  passwordOptions: () => json("/api/auth/password/options"),
  changePassword: (newPassword, currentPassword, signOutOthers = false, clientId, keep) =>
    post("/api/auth/password", { newPassword, keep, ...(currentPassword ? { currentPassword } : {}), signOutOthers, ...(clientId ? { clientId } : {}) }),
  suggest: (q, type, limit, { profileId = "", signal } = {}) =>
    json(
      `/api/search/suggest?v=2&q=${encodeURIComponent(q)}${type ? `&type=${type}` : ""}${limit ? `&limit=${limit}` : ""}` +
        `${profileId ? `&profile=${encodeURIComponent(profileId)}` : ""}`,
      { signal },
    ),
  intro: (key) => json(`/api/intro/${encodeURIComponent(key)}`),
  subtitlesFetch: (id, lang) => post("/api/subtitles/fetch", { id, lang }),
  // Lines the showing subtitle up with what is SAID (src/media/subaudio.js). body: { id, track
  // (its url as listed), audio (0-based) } -> { state:
  // "listening"|"matching"|"done"|"failed"|"none", progress, verdict, applied, words, parts,
  // ms, timing }
  subtitleResync: (body) => post("/api/subtitles/resync", body),
  subtitleResyncStatus: (body) => post("/api/subtitles/resync/status", body),
  subtitleResyncUndo: (body) => post("/api/subtitles/resync/undo", body),
  report: (text, context, profile) => post("/api/reports", { text, context, profile }),
  reportsFixed: (id) => post(`/api/profiles/${id}/reports/told`, {}),
  profiles: () => json("/api/profiles"),
  // `pin`: the household PIN, which opens a grown-up's profile that has no
  // password once the house has a kids profile (the server answers
  // `pinRequired` when it wants one)
  unlockProfile: (id, password, pin, keep = keepHere(id)) => post(`/api/profiles/${id}/unlock`, { password, keep, ...(pin ? { pin } : {}) }),
  // `clientId` (optional): this tab's socket, so a forced reset saved here
  // does not tell this very tab that the profile was signed out
  setPassword: (id, newPassword, currentPassword, clientId) =>
    post(`/api/profiles/${id}/password`, { newPassword, currentPassword, keep: keepHere(id), ...(clientId ? { clientId } : {}) }),
  createProfile: (fields) => post("/api/profiles", fields),
  wrapped: (id) => json(`/api/profiles/${id}/wrapped?tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone || "")}`), // (the hours are this device's)
  // one line in Aurora's voice (src/lib/remarks), by this device's clock -> { id, text, kind }, or null
  remark: (id) => json(`/api/profiles/${id}/remark?tzo=${new Date().getTimezoneOffset()}&tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone || "")}`),
  uploadAvatar: (id, file) =>
    json(`/api/profiles/${id}/avatar-image`, {
      method: "POST",
      headers: { "Content-Type": file.type || "application/octet-stream" },
      body: file,
    }),
  removeAvatar: (id) => json(`/api/profiles/${id}/avatar-image`, { method: "DELETE" }),
  taste: (id) => json(`/api/profiles/${id}/taste`),
  tasteNew: (id) => json(`/api/profiles/${id}/taste?new=1`), // -> { fresh }: nothing known of them yet
  pushKey: () => json("/api/push/key"),
  pushSet: (id, body) => post(`/api/profiles/${id}/push`, body),
  // `clientId`: this tab's own socket (ws.js keeps it), so the server does not
  // tell the tab that asked that it was signed out
  signOutEverywhere: (id, clientId) => post(`/api/profiles/${id}/signout-everywhere`, clientId ? { clientId } : {}),
  setTaste: (id, liked) => { forgetWarm(`/api/profiles/${id}/watch-history`); return post(`/api/profiles/${id}/taste`, { liked }); }, // (You counts them)
  // the swipe picker: the next cards, and one answer (verdict null = take it back)
  tasteDeck: (id, { n = 6, queued = [] } = {}) =>
    json(`/api/profiles/${id}/taste/deck?n=${n}${queued.length ? `&queued=${queued.map(encodeURIComponent).join(",")}` : ""}`),
  tasteAnswer: (id, body) => { forgetWarm(`/api/profiles/${id}/watch-history`); return post(`/api/profiles/${id}/taste/answer`, body); },
  updateProfile: (id, fields) =>
    json(`/api/profiles/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(fields),
    }),
  deleteProfile: (id) => json(`/api/profiles/${id}`, { method: "DELETE" }),
  // ---- kids profiles. The server locks this browser to a kids profile with
  // a cookie of its own on enter; only the household PIN lifts it (exit).
  // { pinSet, ages, lock: { profile, maxAge } | null }
  kidsStatus: () => json("/api/kids/status"),
  // ---- children mode (2026-11-11, js/childmode.js): the account's own switch
  childMode: (id) => json(`/api/profiles/${encodeURIComponent(id)}/child-mode`),
  // { maxAge } (one click), + newPasscode the first time, + passcode to raise the age
  childModeOn: (id, body) => post(`/api/profiles/${encodeURIComponent(id)}/child-mode`, body),
  childModeOff: (id, passcode) => post(`/api/profiles/${encodeURIComponent(id)}/child-mode/off`, { passcode }),
  // { password } | { googleToken }
  childModeForgot: (id, body) => post(`/api/profiles/${encodeURIComponent(id)}/child-mode/forgot`, body),
  kidsEnter: (profile, pin) => post("/api/kids/enter", { profile, pin }),
  kidsExit: (pin) => post("/api/kids/exit", { pin }),
  // `known`: the answer in hand (its ETag). When the server still says the same -> SAME, unread:
  // a long history is a quarter of a megabyte.
  profileState: (id, known = null) => json(`/api/profiles/${id}/state`, known ? { known } : {}),
  // `item`: a stream's play-item meta, so Continue Watching can show and resume it. `extra`: {
  // at, sentAt } when the position was reached earlier (sentAt is this device's clock, so its
  // offset does not matter), or { undo: true }.
  saveProgress: (id, itemId, position, duration, item, extra = null) =>
    historyWrite(post(`/api/profiles/${id}/progress`, { itemId, position, duration, item, ...(extra || {}) }, { keepalive: true })), // (it outlives a page that is closed)
  clearProgress: (id, itemId) =>
    historyWrite(json(`/api/profiles/${id}/progress/${encodeURIComponent(itemId)}`, { method: "DELETE" })),
  // What this person has watched, one line per film or show; one line of it gone, or (no key) all.
  watchHistory: (id) => json(`/api/profiles/${id}/watch-history`),
  // The page "You": the newest of it -> { items, movies, shows, loved, loves, sec } (in Children mode the items alone)
  mine: (id, { low = false } = {}) => warmed(`/api/profiles/${id}/watch-history?n=15`, 15 * 1000, { low, after: writesSettled() }),
  forgetHistory: (id, key = null) => {
    dispatchEvent(new Event("aurora-forgotten")); // (You keeps its last answer: screens/you.js)
    return historyWrite(json(`/api/profiles/${id}/watch-history${key ? `/${encodeURIComponent(key)}` : ""}`, { method: "DELETE", keepalive: true }));
  },
  // Marked by hand: never read as "watched it just now". Unwatched puts back what the mark
  // replaced; `restore` sends the row to put back. One entry, or { items: [...] }.
  markWatched: (id, entry) => historyWrite(post(`/api/profiles/${id}/progress/mark`, entry)),
  // Hide a show's synthesized "up next" card. clearProgress can't — the card's
  // id is the NEXT episode's, while the progress row lives under the previous
  // one, so deleting by the card's id was a silent no-op.
  dismissUpNext: (id, showId, episodeId, undo = false) =>
    historyWrite(post(`/api/profiles/${id}/upnext-dismiss`, { showId, episodeId, ...(undo ? { undo } : {}) })),
  // itemOrRef: a local id string, or a stream ref {imdbId, type, title, poster, year}
  toggleWatchlist: (id, itemOrRef, add) => {
    forgetWarm(`/api/profiles/${id}/watchlist`); // the list is about to change
    forgetWarm(`/api/profiles/${id}/calendar`);
    return listWrite(post(`/api/profiles/${id}/watchlist`,
      typeof itemOrRef === "string" ? { itemId: itemOrRef, add } : { stream: itemOrRef, add }));
  },
  watchlist: (id, { low = false } = {}) => warmed(`/api/profiles/${id}/watchlist`, 60 * 1000, { low, after: writesSettled() }),
  rate: (id, itemId, stars) => historyWrite(post(`/api/profiles/${id}/rating`, { itemId, stars })),
  // The end of a film. May it be asked about: yes once for each title, whatever screen it ends on.
  mayAskVerdict: (id, itemId) => post(`/api/profiles/${id}/verdict`, { itemId, ask: true }).then((r) => !!(r && r.ask)),
  verdict: (id, itemId, verdict) => historyWrite(post(`/api/profiles/${id}/verdict`, { itemId, verdict })),

  // Recommendations between the people of the household (src/routes/household.js;
  // the rules: src/media/household.js). `id` is the acting profile.
  //   recommendPeople -> { people: [{ id, name, avatar, avatarImage, color, state, line, waitMin, note? }], noteMax }
  //   (`together`: who can be asked in to watch it)
  recommendPeople: (id, key, type, together = false) =>
    json(`/api/profiles/${encodeURIComponent(id)}/recommend/people?key=${encodeURIComponent(key || "")}${type ? `&type=${encodeURIComponent(type)}` : ""}${together ? "&together=1" : ""}`),
  //   recommend -> { sent: [{ to, name, updated }], refused: [{ to, name, reason, line }], line }
  recommend: (id, to, title, note) => post(`/api/profiles/${encodeURIComponent(id)}/recommend`, { to, title, note }),
  // The Calendar (src/media/calendar.js). `locale`: the day names; ?tz=: this device's days;
  // ?grid=1: the month's days and the next-up line, only for apps that draw the month.
  calendar: (id, locale, tz, { low = false } = {}) => {
    const q = ["grid=1", locale ? `locale=${encodeURIComponent(locale)}` : "", tz ? `tz=${encodeURIComponent(tz)}` : ""].filter(Boolean).join("&");
    return warmed(`/api/profiles/${encodeURIComponent(id)}/calendar?${q}`, 60 * 1000, { low, after: writesSettled() });
  },
  household: (id, from = null) =>
    json(`/api/profiles/${encodeURIComponent(id)}/household${from ? `?from=${encodeURIComponent(from)}` : ""}`),
  householdFor: (id, key) => warmed(`/api/profiles/${encodeURIComponent(id)}/household/for?key=${encodeURIComponent(key)}`, 5000),
  householdDismiss: (id, key, undo = false) => listWrite(post(`/api/profiles/${encodeURIComponent(id)}/household/dismiss`, { key, ...(undo ? { undo: true } : {}) })),
  householdSeen: (id) => post(`/api/profiles/${encodeURIComponent(id)}/household/seen`, {}),
  householdSent: (id) => json(`/api/profiles/${encodeURIComponent(id)}/household/sent`),
  householdLoved: (id) => json(`/api/profiles/${encodeURIComponent(id)}/household/loved`),
  householdSettings: (id) => json(`/api/profiles/${encodeURIComponent(id)}/household/settings`),
  setHouseholdSettings: (id, body) => post(`/api/profiles/${encodeURIComponent(id)}/household/settings`, body),
  setPreferences: (id, likedGenres) => post(`/api/profiles/${id}/preferences`, { likedGenres }),

  // AI recommender (the "AI" tab). Status is what decides whether the nav
  // entry exists at all, so it must never throw.
  aiStatus: ({ low = false } = {}) => warmed("/api/ai/status", 5 * 60 * 1000, { low }).catch(() => ({ enabled: false })),
  // `profile`: who is asking — their taste shapes the picks, and nothing they
  // have already seen comes back (the server checks the device may say so)
  aiRecommend: (vibe, mix, era, length, profile) =>
    post("/api/ai/recommend", profile ? { vibe, mix, era, length, profile } : { vibe, mix, era, length }),

  // Download-to-server
  downloads: (profileId) => json(`/api/downloads${profileId ? `?profile=${encodeURIComponent(profileId)}` : ""}`),
  requestDownload: (fields) => post("/api/downloads", fields),
  // The requester opened a finished download: clear its "ready" nudge.
  downloadSeen: (id, profile) => post(`/api/downloads/${encodeURIComponent(id)}/seen`, { profile }),
  downloadCancel: (id, profile) => post(`/api/downloads/${encodeURIComponent(id)}/cancel`, { profile }),
  // Clear a failed / declined / canceled request of yours off the page.
  downloadDismiss: (id, profile, undo = false) => post(`/api/downloads/${encodeURIComponent(id)}/dismiss`, { profile, ...(undo ? { undo: true } : {}) }),

  // "Problem with this copy? → Get another version" (src/routes/replace.js)
  replaceInfo: (libId, profile) => json(`/api/replace/${encodeURIComponent(libId)}${profile ? `?profile=${encodeURIComponent(profile)}` : ""}`),
  replaceSources: (libId, profile, reason) => json(`/api/replace/${encodeURIComponent(libId)}/sources?${new URLSearchParams({ ...(profile ? { profile } : {}), ...(reason ? { reason } : {}) })}`),
  replaceCopy: (libId, fields) => post(`/api/replace/${encodeURIComponent(libId)}`, fields),
  replaceCancel: (libId, profile) => post(`/api/replace/${encodeURIComponent(libId)}/cancel`, { profile }),

  // "What do we watch tonight?" (src/routes/group.js; the rules src/lib/grouppick.js).
  // `id` is the acting profile, `device` this browser's id in the session.
  group: {
    options: (id) => json(`/api/profiles/${encodeURIComponent(id)}/group/options`),
    tutorialSeen: (id, seen = true) => post(`/api/profiles/${encodeURIComponent(id)}/group/tutorial`, { seen }),
    create: (id, body) => post(`/api/profiles/${encodeURIComponent(id)}/group`, body),
    join: (id, body) => post(`/api/profiles/${encodeURIComponent(id)}/group/join`, body),
    get: (id, code, device) => json(`/api/profiles/${encodeURIComponent(id)}/group/${encodeURIComponent(code)}?device=${encodeURIComponent(device)}`),
    search: (id, code, q, device) => json(`/api/profiles/${encodeURIComponent(id)}/group/${encodeURIComponent(code)}/search?q=${encodeURIComponent(q)}&device=${encodeURIComponent(device)}`),
    // settings | role | start | vote | add | finish | extend | pick | again | choose | leave | end
    act: (id, code, what, body) => post(`/api/profiles/${encodeURIComponent(id)}/group/${encodeURIComponent(code)}/${what}`, body),
  },
};
