// WebSocket client: presence, activity reporting, live notifications.
import { state, loadLibrary, refreshProgress } from "./state.js";
import { toast } from "./ui.js";
import { backToSignIn, onProfileSignedOut } from "./session.js";
import { wsDown, wsUp } from "./telemetry.js"; // [analytics]

const listeners = new Map(); // type -> Set<fn>
export const _listeners = listeners; // (read-only, for tests: handlers per message type)

export const onMessage = (type, fn) => {
  if (!listeners.has(type)) listeners.set(type, new Set());
  listeners.get(type).add(fn);
  return () => listeners.get(type).delete(fn);
};

export const send = (data) => {
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify(data));
  }
};

export const reportActivity = (action, details = null, extra = null) =>
  send({ type: "activity", action, details, ...(extra || {}) });

// Presence: a tiny message every BEAT_MS, answered by the server. The
// server ends a client that promised a heartbeat (hello `hb`) and went silent for 2.5 of them;
// this page closes a socket whose beat went unanswered for ANSWER_MS and connects again (a
// laptop that woke up). Visibility is said when it changes, and a page that goes away says so
// with a beacon.
const BEAT_MS = 60 * 1000;
const ANSWER_MS = 15 * 1000;
let beatTimer = null;
let answerTimer = null;
// (beats are counted, not timed: a clock that jumps at a wake-up cannot fool it)
let beatsAsked = 0;
let beatsAnswered = 0;
let serverBeats = false; // (its welcome says it answers them)
const visibleNow = () => document.visibilityState !== "hidden";
const helloMsg = () => ({
  type: "hello",
  age: Math.round(performance.now()), // how long this page has been open (realtime.js homeMoved)
  profile: state.profile ? state.profile.name : null,
  profileId: state.profile ? state.profile.id : null,
  hb: BEAT_MS / 1000,
  app: "web",
  visible: visibleNow(),
});
const beat = () => {
  clearTimeout(beatTimer);
  beatTimer = setTimeout(beat, BEAT_MS);
  const ws = state.ws;
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  const asked = ++beatsAsked;
  send({ type: "presence", visible: visibleNow() });
  clearTimeout(answerTimer);
  answerTimer = setTimeout(() => {
    // no answer: this socket only looks open (a sleep, a network that changed)
    if (serverBeats && state.ws === ws && beatsAnswered < asked) { try { ws.close(); } catch {} }
  }, ANSWER_MS);
};
document.addEventListener("visibilitychange", () => {
  if (state.ws && state.ws.readyState === WebSocket.OPEN) beat();
  else if (visibleNow() && !state.ws) connect(); // back in front with no socket: now, not after the backoff
});
// Chrome's page lifecycle: a page about to be frozen runs no timers until it
// is resumed — it says so while it still can, and checks its socket after
document.addEventListener("freeze", () => send({ type: "presence", visible: false }));
document.addEventListener("resume", () => beat());
window.addEventListener("online", () => { if (!state.ws) connect(); else beat(); });
window.addEventListener("pagehide", (e) => {
  // a page kept in the back/forward cache comes back; anything else is leaving
  if (e.persisted || !state.clientId) return;
  try {
    navigator.sendBeacon("/api/presence/bye", new Blob([JSON.stringify({ clientId: state.clientId })], { type: "application/json" }));
  } catch {}
});

// "The library changed": every device answers by fetching, and a hundred at once stop the
// server. So each tab waits a random 0.5-5 s; Home, or the tab whose own download landed, 0-0.3
// s; a hidden tab until it is looked at. However many messages arrive meanwhile, there is one
// refresh.
const JITTER_MIN_MS = 500;
const JITTER_MAX_MS = 5000;
const AT_ONCE_MAX_MS = 300;
let refreshTimer = null;
let refreshWhenSeen = false;
let causedUntil = 0;
const onHome = () => /^#?\/?$/.test(location.hash || "");
// How long THIS tab waits. Exported for the tests.
export const refreshDelay = ({ home = onHome(), caused = Date.now() < causedUntil, random = Math.random } = {}) =>
  home || caused ? Math.round(random() * AT_ONCE_MAX_MS) : Math.round(JITTER_MIN_MS + random() * (JITTER_MAX_MS - JITTER_MIN_MS));
const dispatch = (data) => {
  const subs = listeners.get(data.type);
  if (subs) for (const fn of subs) { try { fn(data); } catch {} }
};
const refreshNow = () => {
  refreshTimer = null;
  loadLibrary(true).catch(() => {});
  refreshProgress().catch(() => {});
  dispatch({ type: "library_updated" }); // the screens that follow the library (Home, the grids, search)
};
const scheduleRefresh = () => {
  if (refreshTimer) return; // one is already on its way
  if (document.visibilityState === "hidden") { refreshWhenSeen = true; return; }
  refreshTimer = setTimeout(refreshNow, refreshDelay());
};
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || !refreshWhenSeen) return;
  refreshWhenSeen = false;
  scheduleRefresh();
});

const handle = (data) => {
  // (library_updated reaches its listeners from refreshNow, after the wait)
  if (data.type === "library_updated") return scheduleRefresh();
  // Something was begun, finished or taken off on another device of yours
  if (data.type === "home_moved") return refreshProgress().catch(() => {}).then(() => dispatch(data));
  // A download this profile asked for has landed: the library change that
  // follows is this tab's own — it is waiting for it, so it does not wait.
  if (data.type === "download_update" && data.job && data.job.mine && data.job.status === "done") causedUntil = Date.now() + 15000;
  dispatch(data);

  switch (data.type) {
    case "welcome":
      state.clientId = data.clientId || null; // this socket's name on the server
      state.wsSince = Date.now();
      serverBeats = !!data.presence;
      // (said with no profile too: the server then knows a screen on the
      // profile wall, and that it keeps a heartbeat)
      send(helloMsg());
      beat();
      break;
    case "presence_ok":
      beatsAnswered = beatsAsked;
      break;
    case "subtitle_ocr":
      if (data.status === "started") toast(`Writing subtitles for ${data.name}…`);
      else if (data.status === "done") toast(`Subtitles are in for ${data.name}`);
      else if (data.status === "failed") toast(`Couldn't generate subtitles for ${data.name}`);
      break;
    // The server is about to restart (lib/shutdown.js): it closes this socket
    // next. Not an outage — no banner for the first tries, and the first
    // reconnect waits what the server suggests plus a random bit.
    case "server_restarting":
      restartingUntil = Date.now() + 60000;
      restartRetryMs = Math.min(15000, Math.max(500, Number(data.retryInMs) || 2000));
      break;
    case "admin_message":
      toast(data.message);
      break;
    case "kicked":
      // `reset`: the admin asked this profile for a new password — it is
      // signed out everywhere, and the next sign-in is met by resetwall.js
      backToSignIn(data.reset
        ? "It's time for a new password. Sign in to choose one."
        : "You were signed out. Sign in again.");
      break;
    // "Sign out everywhere else", pressed on another device of this profile
    case "profile_signed_out":
      onProfileSignedOut(data.profileId);
      break;
    case "banned": {
      document.body.innerHTML = '<main class="empty"><h2>This device has no access</h2><p></p></main>';
      // textContent, not markup — the reason is admin-typed free text.
      document.body.querySelector("p").textContent =
        data.reason || "Ask whoever runs this Aurora.";
      break;
    }
  }
};

// Hand a message to this tab's own listeners, as if the server had sent it.
// For state caught up on by asking (the download list after an outage): the
// screens that listen to the live messages hear about it the same way.
export const emit = (data) => { try { handle(data); } catch {} };

// Reconnect with exponential backoff (1 s to 30 s) and jitter, so a household does not come
// back in the same instant. The viewer is told when the server stays away. Reloads happen only
// on an explicit kick, never from here: a flapping server must not become a reload loop.
let reconnectDelay = 1000;
let failedAttempts = 0;
let restartingUntil = 0; // the server said it is restarting: expected, for a minute
let restartRetryMs = 2000;
// The wait before the next try. Exported for the tests.
export const reconnectWait = (base, random = Math.random) => Math.round(base / 2 + random() * (base / 2));

const BANNER_ID = "offline-banner";
// One calm line: this device has no connection ("line"), or only Aurora is out of reach
// ("server"). While it is up, <html class="net-off"> lets what cannot play now rest.
const showOfflineBanner = () => {
  const why = navigator.onLine === false ? "line" : "server";
  let b = document.getElementById(BANNER_ID);
  if (b && b.dataset.why === why) return;
  if (!b) {
    b = document.createElement("div");
    b.id = BANNER_ID;
    b.className = "net-line"; // (lists.css)
    b.setAttribute("role", "status");
    document.body.append(b);
  }
  b.dataset.why = why;
  const say = document.createElement("span");
  say.textContent = why === "line" ? "No connection" : "Can't reach Aurora. Trying again.";
  b.replaceChildren(say);
  if (window.isSecureContext && "serviceWorker" in navigator) {
    const a = document.createElement("a");
    a.href = "#/downloads";
    a.textContent = "Downloads";
    b.append(a);
  }
  document.documentElement.classList.add("net-off");
  dispatchEvent(new Event("aurora-net-off")); // (posters that can't play now rest: offlineUi.js)
  bannerPlace();
};
// Over something that plays from this device the line has nothing to say; Downloads, and the page of a
// title opened from it, say it themselves. Set on each change of screen; a body:has() rule cost every scroll of Home style work.
const bannerPlace = () => {
  const b = document.getElementById(BANNER_ID);
  if (!b) return;
  const there = /^#\/(downloads|saved)(?![\w-])/.test(location.hash);
  b.toggleAttribute("data-there", there);
  b.hidden = (there && b.dataset.why === "line") || /^#\/(play|movie|show)\/.*[?&](offline|local|here)=1/.test(location.hash);
};
window.addEventListener("aurora-route-start", bannerPlace);
window.addEventListener("hashchange", bannerPlace);
const hideOfflineBanner = () => {
  const b = document.getElementById(BANNER_ID);
  if (!b) return;
  b.remove();
  document.documentElement.classList.remove("net-off");
  dispatchEvent(new Event("aurora-net-on"));
  document.querySelector("#app .empty [data-again]")?.click(); // (a page that could not be had meanwhile asks again by itself)
};
// Aurora started from what this device keeps, as nobody answered: said at once. (On a line that
// carries nothing the socket takes minutes to find out.)
export const outOfReach = () => {
  if (state.ws && state.ws.readyState === WebSocket.OPEN) return false;
  showOfflineBanner();
  return true;
};
// The device says it lost its connection: that is known now, not after two
// failed tries. One request that asks nothing settles whether Aurora is out
// of reach too (it is not, when the server is this very computer).
const reach = () => fetch("/api/server-info", { method: "HEAD", cache: "no-store" });
window.addEventListener("offline", () => {
  if (state.ws && state.ws.readyState === WebSocket.OPEN) beat(); // (a socket that only looks open is closed by its unanswered beat)
  reach().catch(() => { if (navigator.onLine === false) showOfflineBanner(); });
});
window.addEventListener("online", () => {
  if (!document.getElementById(BANNER_ID)) return;
  // the socket never noticed: nothing will re-open it, so ask once
  if (state.ws && state.ws.readyState === WebSocket.OPEN) reach().then(hideOfflineBanner, showOfflineBanner);
  else showOfflineBanner(); // (the connection is back, Aurora not yet: the words follow)
});

// Drops the socket so the reconnect opens a new one: the server reads who a socket belongs to
// once, when it connects, so a tab that signs in AFTER connecting must connect again.
let planned = false; // a close we asked for: connect again at once, it is not an outage
export const reconnect = () => {
  if (!state.ws) return; // already between sockets — the next one connects signed in
  planned = true;
  try { state.ws.close(); } catch { planned = false; }
};

let reconnectTimer = null;
export const connect = () => {
  clearTimeout(reconnectTimer);
  // one socket per tab: a wake-up, a visibility change and the backoff timer
  // can all ask at once
  if (state.ws && (state.ws.readyState === WebSocket.CONNECTING || state.ws.readyState === WebSocket.OPEN)) return;
  try {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${location.host}`);
    state.ws = ws;
    ws.onopen = () => {
      wsUp(); // [analytics] lost → back, as a timing
      const wasDown = failedAttempts >= 2;
      const wasRestart = restartingUntil > 0;
      restartingUntil = 0;
      hideOfflineBanner();
      // Only a socket that STAYS open earns a backoff reset — the server has
      // accept-then-close paths (bans), and resetting on a doomed open would
      // hammer it at 1s forever.
      setTimeout(() => {
        if (state.ws === ws && ws.readyState === WebSocket.OPEN) {
          reconnectDelay = 1000;
          failedAttempts = 0;
        }
      }, 5000);
      // Back after a real outage or a restart: the library may have moved on, so refresh and
      // repaint, spread out like any library change.
      if (wasDown || wasRestart) scheduleRefresh();
    };
    ws.onmessage = (e) => {
      try {
        handle(JSON.parse(e.data));
      } catch {}
    };
    ws.onclose = () => {
      if (state.ws !== ws) return; // (an older socket closing after a newer one opened)
      state.ws = null;
      state.wsSince = 0;
      clearTimeout(answerTimer);
      if (planned) {
        planned = false;
        return connect();
      }
      failedAttempts++;
      wsDown(); // [analytics]
      // an announced restart is not "can't reach the server" until it has
      // really taken a while
      const expected = Date.now() < restartingUntil;
      // (no connection at all needs no second try to be believed)
      if (failedAttempts >= (expected ? 5 : 2) || navigator.onLine === false) showOfflineBanner();
      const wait = expected && failedAttempts === 1
        ? restartRetryMs + Math.round(Math.random() * 3000)
        : reconnectWait(reconnectDelay);
      reconnectTimer = setTimeout(connect, wait);
      reconnectDelay = Math.min(reconnectDelay * 2, 30000);
    };
    ws.onerror = () => {};
  } catch {}
};
