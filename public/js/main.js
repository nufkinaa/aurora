// Aurora boot: profile gate -> router -> screens.
import "./focus.js";
import "./player/element.js"; // (a press anywhere makes a film's element ready: Safari)
// A weak device (two cores, 2 GB, or data saver on) gets glass without the
// live blur, from its first frame.
try {
  const n = navigator;
  const lite = (n.deviceMemory && n.deviceMemory <= 2) || (n.hardwareConcurrency && n.hardwareConcurrency <= 2) || !!(n.connection && n.connection.saveData);
  document.documentElement.dataset.fx = lite ? "low" : "full";
} catch {}
import { toast } from "./ui.js";
import { startSky } from "./sky.js";
import { initShell, paintFace } from "./shell.js";
import { openFaceMenu } from "./face.js";
import { askNews } from "./news.js";
import { watchDownloads } from "./arrivals.js";
import { route, startRouter, navigate, cameFrom } from "./router.js";
import { reload } from "./back.js";
import { state, loadProfiles, setProfile, refreshPersonPrefs, isKids, viewer } from "./state.js";
import { api, setAuthToken, forgetWarm, trustEarly, fromDevice } from "./api.js";
import { connect, reconnect, onMessage, outOfReach } from "./ws.js";
import { appRunning, bringToken, onSigninRequired, onSignedOut } from "./session.js";
import { showResetWall, resetWallUp } from "./resetwall.js";
import { renderHome } from "./screens/home.js";
import { showProfileGate } from "./screens/profiles.js";
import { openDoor, firstStop } from "./door.js";
import { showLoginScreen } from "./screens/login.js";
import { showClaim } from "./claim.js";
import { showShortcutsOverlay } from "./screens/shortcuts.js";
import { initPrefetch } from "./prefetch.js";
import { track } from "./usage.js";
import "./telemetry.js"; // [analytics] error reports, timings, control counts — behind the same switch
import { onNet, netInfo } from "./net.js";
import { ls, forgetProfile, savedToken } from "./store.js";

startSky();
initShell({ onFace: openFaceMenu });

// "The first screen is done": it has painted and the pictures in view have
// arrived (or enough time has passed that waiting longer helps nobody). Work
// that is for LATER — the other screens' code, the offline worker and its
// copy of the app — hangs off this instead of off "the browser is idle",
// so it never competes with what the person is looking at for the line or
// for the processor.
const whenIdle = () => new Promise((resolve) =>
  (window.requestIdleCallback || ((fn) => setTimeout(fn, 200)))(() => resolve(), { timeout: 2000 }));
const firstScreen = new Promise((resolve) => {
  let done = false;
  const finish = () => { if (!done) { done = true; whenIdle().then(resolve); } };
  const picturesIn = () => {
    for (const img of document.images) {
      if (img.complete) continue;
      const r = img.getBoundingClientRect();
      if (r.width > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth) return false;
    }
    return true;
  };
  window.addEventListener("aurora-route", () => {
    // (a slow line gets longer: there the pictures are what the line is for)
    const giveUpAt = performance.now() + (document.documentElement.dataset.net === "slow" ? 12000 : 6000);
    const look = () => {
      if (done) return;
      if (picturesIn() || performance.now() > giveUpAt) return finish();
      setTimeout(look, 300);
    };
    setTimeout(look, 300);
  }, { once: true });
  // No screen at all yet — the profile door or the sign-in page is up, and
  // may stay up: the rest is warmed behind it, as it always was.
  setTimeout(() => { if (!done && !document.querySelector("#app .screen")) finish(); }, 4000);
  setTimeout(finish, 30000);
});

// Only what boot needs is imported statically: home, the profile door, the
// sign-in screen and the shared chrome. Every other screen loads on first
// navigation, the same shape as pair.js below — the player (150 KB), the
// unified detail page, preferences, and now the browse pages, search,
// requests, Wrapped, taste, the AI tab and the New page too (another ~70 KB
// a cold phone load was parsing before it could paint the door). Safe
// because the router AWAITS handlers (router.js), so the resolved cleanup
// function still reaches current.cleanup; they're all warmed right after
// boot (see the idle callback at the bottom) so a real click never waits
// on the network.
// (a title's page: its address may name an episode, `?s=2&e=5`)
const titlePage = (root, opts) =>
  import("./screens/title.js").then((m) => (root.isConnected ? m.renderTitle(root, opts) : null));
// A page that is still on its way (the screen's code, then its first data)
// shows its outline instead of an empty dark page: its name (a bar where the
// name is not known yet) and, where posters come, the posters. Gone the moment the screen has painted.
const routeSkeleton = ({ name = "", posters } = {}) => {
  const d = document.createElement("div");
  d.className = "route-skel";
  d.setAttribute("aria-hidden", "true");
  d.innerHTML = `<div class="page-head">${name ? `<div class="page-title">${name}</div>` : '<i class="skeleton"></i>'}</div>` + (posters ? `<div class="grid">${'<i class="skeleton"></i>'.repeat(18)}</div>` : "");
  return d;
};
const withSkeleton = (run, look) => (root, p) => {
  const sk = routeSkeleton(look);
  // only if the wait is long enough to notice — a flash of skeleton is worse than none
  const t = setTimeout(() => { if (!root.querySelector(".screen")) root.append(sk); }, 140);
  const done = () => { clearTimeout(t); sk.remove(); };
  let out;
  try { out = run(root, p); } catch (e) { done(); throw e; }
  const mo = new MutationObserver(() => { if (root.querySelector(".screen")) { done(); mo.disconnect(); } });
  mo.observe(root, { childList: true });
  Promise.resolve(out).then(() => { done(); mo.disconnect(); }, () => { done(); mo.disconnect(); });
  return out;
};
// (a page's code that arrives when the page is no longer wanted, after a quick Back, draws nothing)
const load = (file, draw) => (root, p) => import(file).then((m) => (root.isConnected ? draw(m, root, p) : null));
const lazy = (file, name, look) => withSkeleton(load(file, (m, root, p) => m[name](root, p)), look);

route("/", renderHome);
route("/movies", lazy("./screens/browse.js", "renderMovies", { posters: true }));
route("/shows", lazy("./screens/browse.js", "renderShows", { posters: true }));
route("/list", lazy("./screens/mylist.js", "renderMyList", { name: "My List", posters: true }));
route("/search", lazy("./screens/search.js", "renderSearch"));
// a search someone else started for you (a cast member's card in X-Ray)
route("/search/:q", load("./screens/search.js", (m, root, p) => {
  m.presetSearch(p.q);
  history.replaceState(null, "", "#/search"); // Back returns to plain Search
  return m.renderSearch(root);
}));
// One detail page for everything — a title looks the same whether it is on
// disk, streamable, or both (see screens/title.js).
route("/movie/:id", (root, p) => titlePage(root, { source: "library", type: "movie", address: p.id }));
route("/show/:id", (root, p) => titlePage(root, { source: "library", type: "show", address: p.id }));
route("/play/:id", load("./screens/player.js", (m, root, p) => m.renderPlayer(root, p)));
route("/downloads", lazy("./screens/downloads.js", "renderDownloads", { name: "Downloads" }));
// Join a watch party by code: look the party up, hand its item to the
// player (a torrent play-item travels with the party; a library id is
// enough on its own), and open the player in party mode.
route("/saved", lazy("./screens/downloads.js", "renderDownloads", { name: "Downloads" })); // (its old address)
route("/party/:code", async (root, p) => {
  const code = String(p.code || "").toUpperCase();
  let party = null;
  try { party = await api.party(code); } catch {}
  if (!root.isConnected) return;
  if (!party || !party.item) {
    toast("No party with that code");
    return location.replace("#/");
  }
  if (String(party.item.id).startsWith("torrent|")) state.pendingItems[party.item.id] = party.item;
  // (in the place of this address: Back from the film must not join again)
  location.replace(`#/play/${encodeURIComponent(party.item.id)}?party=${code}`);
});
route("/discover/:type/:id", (root, p) => titlePage(root, { source: "discover", type: p.type, address: p.id }));
route("/preferences", lazy("./screens/preferences.js", "renderPreferences"));
route("/preferences/:group", lazy("./screens/preferences.js", "renderPreferences"));
route("/you", lazy("./screens/preferences.js", "renderYou")); // (a phone's and a tablet's: Settings stands on it)
route("/wrapped", lazy("./screens/wrapped.js", "renderWrapped"));
route("/taste", lazy("./screens/taste.js", "renderTaste"));
route("/choose", lazy("./screens/choose.js", "renderChoose")); // "Help me choose": one title, and why
// (addresses from before: the AI page's questions are asked in Search now)
for (const [was, now] of [["/pick", "#/choose"], ["/surprise", "#/choose"], ["/ai", "#/search"], ["/settings", "#/preferences"]]) route(was, () => location.replace(now));
route("/new", lazy("./screens/whatsnew.js", "renderWhatsNew", { name: "What's new" }));
route("/group", lazy("./screens/group.js", "renderGroup")); // "What do we watch tonight?" — start or join
route("/group/:code", load("./screens/group.js", (m, root, p) => m.renderGroup(root, p))); // where the TV's QR code lands a phone
route("/franchise/:id", lazy("./screens/franchise.js", "renderFranchise")); // a franchise in order (js/franchise.js)
route("/calendar", lazy("./screens/calendar.js", "renderCalendar")); // releases of what is in your list (src/media/calendar.js)
route("/household", lazy("./screens/household.js", "renderHousehold")); // "Show all recommended" (js/recommend.js)
route("/household/sent", withSkeleton(load("./screens/household.js", (m, root) => m.renderHousehold(root, { tab: "sent" })))); // …on its "You sent" tab
route("/pair/:code", load("./screens/pair.js", (m, root, p) => m.renderPair(root, p)));
// no code in the address ({host}/link, typed by hand off the TV): the code field
route("/pair", load("./screens/pair.js", (m, root) => m.renderPair(root, {})));
// [phone-remote] the remote (screens/remote.js): this phone driving a TV
route("/remote", load("./screens/remote.js", (m, root, p) => m.renderRemote(root, p)));
route("/remote/:id", load("./screens/remote.js", (m, root, p) => m.renderRemote(root, p)));
// [/phone-remote]

// "?" anywhere opens the keyboard shortcuts overlay
document.addEventListener("keydown", (e) => {
  if (e.key === "?" && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName || "")) {
    showShortcutsOverlay();
  }
});

// The letters came too late for the first page (font-display: optional: it stays in the device's
// own, and nothing jumps): they go in with the next page, instead of at the next visit.
{
  const ours = [...document.fonts].filter((f) => f.family.includes("Aurora Text"));
  const file = document.querySelector('link[rel="preload"][as="font"]');
  if (file && ours.length && !ours.some((f) => f.status === "loaded")) {
    const { unicodeRange } = ours[0];
    addEventListener("hashchange", () => {
      new FontFace("Aurora Text", `url("${file.href}")`, { weight: "200 900", unicodeRange }).load().then((f) => document.fonts.add(f)).catch(() => {});
    }, { once: true });
  }
}

initPrefetch(); // the next screen's data, fetched while this one is read
// The connection (net.js): one usage event per tab once it is known, another
// when it changes — so the admin can see how many sessions are on a thin
// line. NOT a toast: lighter pictures are not worth interrupting anyone for. The viewer hears about the line
// only when it changes what they watch — the player says so when it starts a
// film on a lighter stream (net.js slowNoteDue).
{
  const report = () => {
    const n = netInfo();
    track("net", { tier: n.tier, src: n.source, ...(n.kbps != null ? { kbps: n.kbps } : {}), ...(n.rtt != null ? { rtt: n.rtt } : {}) });
  };
  setTimeout(report, 15000); // after the first screens have given it something to measure
  onNet(() => report());
}
// a library change can flip a catalogue item's "in library" mark — start over
onMessage("library_updated", () => forgetWarm("/api/catalog"));

// Toasts ride into (and out of) the fullscreen element: anything outside
// the top layer never paints while the player is fullscreen.
{
  const toasts = document.getElementById("toasts");
  const home = toasts && toasts.parentElement;
  document.addEventListener("fullscreenchange", () => {
    if (!toasts) return;
    (document.fullscreenElement || home).append(toasts);
  });
}

watchDownloads();

// This profile's settings changed on another device: the ones that follow the
// person are read again and applied here.
onMessage("profile_updated", ({ profileId }) => { if (state.profile && state.profile.id === profileId) refreshPersonPrefs(); });
onMessage("server_notice", ({ message }) => { if (message) toast(message); });
// Children mode went on or off for this account on another device
onMessage("child_mode", (msg) => {
  if (state.profile && msg && msg.profileId === state.profile.id) childMod().then((m) => m.onWord(msg)).catch(() => {});
});

// Offline copies: the worker that serves the app and saved titles with no
// server in reach, the "Saved" nav entry (shown once something is saved,
// or whenever the server is unreachable), and the flush of progress made
// offline the moment the server is back.
{
  import("./offline.js").then((offline) => {
    // The worker is for later (offline, the next visit): it registers once
    // the first screen is done, so its install — which copies the app's code
    // into its cache — does not share a thin line with that screen.
    firstScreen.then(() => offline.registerWorker());
    // [offline-look] what "on this device" looks like — the mark on posters,
    // the ring in the nav, a save landing (js/offlineUi.js). After the first
    // screen, and in an idle moment of its own (not the one the worker's
    // registration takes): nothing of it is in the way of that screen.
    const look = firstScreen.then(whenIdle).then(() => import("./offlineUi.js")).then((ui) => { ui.start(); return ui; });
    look.catch(() => {});
    // [offline-look] a screen that could not be made with no connection (its
    // making failed with the worker's "offline" and it drew nothing) rests —
    // never a blank page (js/offlineRest.js)
    window.addEventListener("unhandledrejection", (e) => {
      const err = e.reason;
      if (!err || !(err.net || navigator.onLine === false)) return;
      const at = location.hash;
      setTimeout(() => {
        const app = document.getElementById("app");
        if (location.hash !== at || !app || app.querySelector(".screen, .player") || (app.innerText || "").trim()) return;
        import("./offlineRest.js").then((rest) => rest.restBlank()).catch(() => {});
      }, 300);
    });
    // minutes watched with no line reach the server when it is back; said once
    const deliver = () => offline.flushProgress().then((n) => { if (n > 0) look.then((ui) => ui.delivered(n)).catch(() => {}); }).catch(() => {});
    // Saves that stopped (a reload, a closed tab, a phone that froze the page,
    // no line) carry on by themselves from where they were, and this device's
    // "save it here too" wishes the server made ready are saved (offlineWish.js)
    // — whenever Aurora opens, the line or the socket comes back, or the app
    // returns to the front.
    let carried = false;
    const carryOn = () => {
      carried = true;
      if (state.profile) offline.rememberWho(state.profile);
      offline.resumeSaves().catch(() => {});
      import("./offlineWish.js").then((w) => w.syncWishes()).catch(() => {});
    };
    firstScreen.then(() => setTimeout(() => { if (!carried) carryOn(); }, 1500));
    // (another profile on this device has its own wishes — asked for once the switch is over)
    window.addEventListener("aurora-profile", () => setTimeout(carryOn, 0));
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && navigator.onLine !== false) carryOn(); });
    onMessage("offline_wish", (m) => import("./offlineWish.js").then((w) => w.onWishMessage(m)).catch(() => {}));
    onMessage("offline_wish_removed", (m) => import("./offlineWish.js").then((w) => w.onWishMessage(m)).catch(() => {}));
    window.addEventListener("online", () => { deliver(); carryOn(); });
    // the socket coming back is the surest "server is there" signal — also
    // the moment to fetch skip-intro / X-Ray for copies saved before those
    // travelled with them
    onMessage("welcome", () => {
      deliver();
      offline.backfillExtras().catch(() => {});
      look.then((ui) => ui.keepPages(6000)).catch(() => {});
      carryOn();
    });
  }).catch(() => {});
}

// Web Push follows the profile: this browser has ONE subscription, and it was
// filed under whoever switched notifications on. Every time a profile is
// entered (boot, a switch at the wall, a sign-in) it is filed again under
// that profile; signing out takes it off the server (signOutHere below).
// push.js is only loaded where the switch is on.
const pushOn = () => ls.get("aurora-push") === "1";
window.addEventListener("aurora-profile", () => {
  if (pushOn()) import("./push.js").then((m) => m.rebind()).catch(() => {});
});
// "Sign out", from the profile menu and from Settings: out means out.
const signOutHere = async () => {
  // while the server still knows who this is; never allowed to hold the sign-out up
  if (pushOn()) {
    await Promise.race([
      import("./push.js").then((m) => m.release()).catch(() => {}),
      new Promise((r) => setTimeout(r, 2000)),
    ]);
  }
  try { await api.logout(); } catch {}
  // forget the device's shortcuts back in
  forgetProfile(state.profile && state.profile.id);
  reload();
};
document.addEventListener("aurora-sign-out", () => signOutHere());

// Back behaves like a TV app: leave sub-pages toward home, never exit blindly.
// Overlays (player, game stage, modals, profile gate) own Back themselves -
// they carry .ui-overlay, and this handler registered first can't rely on
// their preventDefault, so it checks the DOM instead.
document.addEventListener("ui-back", (e) => {
  const hash = location.hash || "#/";
  if (hash.startsWith("#/play/")) return; // the player owns Back
  if (document.querySelector(".ui-overlay")) return;
  e.preventDefault();
  if (hash === "#/" || hash === "") return;
  if (cameFrom()) history.back();
  else navigate("#/");
});

// [phone-remote] "Your TVs" (js/remote.js): loaded once the app is up, at idle —
// it learns whether a TV is on, and this computer becomes one the phone can
// play on. Nothing of it is on the boot path.
let remoteMod = null;
const startRemote = () => import("./remote.js").then((m) => { remoteMod = m; m.initRemote(); return import("./remotebar.js").then((b) => b.start()); }).catch(() => {});
state.tvs = () => (remoteMod ? remoteMod.getDevices() : []); // (the menus ask)
// [/phone-remote]

// Children mode (js/childmode.js, loaded when first needed): the menu's
// line, the socket's word from another device of the account, and an answer
// that says the account changed while this tab was not looking.
const childMod = () => import("./childmode.js");
const openChildMode = () => childMod().then((m) => m.openChildMode()).catch(() => toast("Couldn't open Children mode"));
document.addEventListener("aurora-child-mode", () => openChildMode());
window.addEventListener("aurora-kids-answer", (e) => {
  const said = e.detail ? e.detail.kids : null;
  const mine = isKids() ? String(state.profile.kids.maxAge) : null;
  if ((said || null) !== mine) childMod().then((m) => m.onAnswer(e.detail || {})).catch(() => {});
});

// The sign-in wall went up under a running app (api.js saw a 401
// { signinRequired }): to the sign-in screen, not a page of failed requests.
window.addEventListener("aurora-signin-required", () => onSigninRequired());
// The admin signed this profile out and the tab was still showing it.
window.addEventListener("aurora-profile", () => paintFace(state.profile));
window.addEventListener("aurora-signed-out", () => onSignedOut());

// A new password is due on the profile this tab is using: the server refused
// a request for that reason (api.js), or said so to the socket. Whatever the
// screen, the blocking "pick a new password" screen goes up — once; /api/me
// says whose it is (and that it is still due: a burst of refusals can outlive
// the save). The app behind it is full of failed requests by now, so a saved
// password ends in a reload: boot walks straight back in on the fresh
// credentials.
let askingReset = false;
const raiseResetWall = async () => {
  if (askingReset || resetWallUp()) return;
  askingReset = true;
  try {
    const me = await api.me(state.token || undefined);
    if (!me.passwordResetRequired || !me.resetProfile) return;
    // Raised meanwhile by whoever asked for it (the wall's unlock, boot):
    // theirs to finish — they walk in on the fresh unlock. Waiting on the same
    // screen here would reload the page under them the moment it is saved.
    if (resetWallUp()) return;
    await showResetWall({ profile: me.resetProfile, token: state.token, passwordSetup: !!me.passwordSetup });
    reload();
  } catch {
    // no answer: nothing is known — the next refusal asks again
  } finally {
    askingReset = false;
  }
};
const resetRefused = () => { if (booted && !bootProbing) raiseResetWall(); };
window.addEventListener("aurora-password-reset", resetRefused);
onMessage("password_reset_required", resetRefused);
// (until boot has asked /api/me itself, it is boot that decides — and when
// boot is trying the remembered profile's unlock, the answer is boot's too)
let booted = false;
let bootProbing = false;

// Google was asked from inside the app (Settings, Children mode's passcode), and answers now.
let afterStart = null;
const googleCameBack = async ({ got, error }) => {
  if (error) return toast(error);
  if (got.linked) { state.user = got.user || state.user; return toast("Google is connected"); }
  if (got.childReset) return (await childMod()).forgotWithGoogle(got.childReset.token);
};

const boot = async () => {
  connect();

  // Sign-in comes before the profile wall ONLY when the wall is closed.
  // "open" boots exactly as always; "transition" also boots normally — the
  // one-time claim step appears at the profile door instead (the wall, and
  // the auto-entry path below), so the household migrates at its own pace.
  // A throw here (older server without /api/me) is treated as open.
  // ACCOUNT = PROFILE: a successful login hands back the profile AND an
  // unlock token (login verified the very same password), so we walk
  // straight in — no wall, no second password prompt.
  let loginEntry = null;
  try {
    // Asked with what this tab remembers — the sign-in cookie rides by
    // itself, the unlock token of the remembered profile is sent along — so
    // a reload (or a deep link) of a profile that owes a new password lands
    // on the "pick a new password" screen again, and nowhere else.
    const lastId = ls.get("aurora-profile");
    const remembered = lastId ? savedToken(lastId) : null;
    const me = await api.me(remembered || undefined);
    state.authMode = me.authMode || "open";
    state.user = me.user || null;
    // (remembered for the next load: index.html's early requests ask for the
    // profile list only where this visit could read it)
    ls.set("aurora-authmode", state.authMode);
    if (me.passwordResetRequired && me.resetProfile) {
      // Saved: this tab holds fresh credentials (the token is kept where an
      // unlock keeps it, the profile is the remembered one) and boot goes on
      // as for any returning tab. "Sign out" reloads instead.
      const fresh = await showResetWall({ profile: me.resetProfile, token: remembered, passwordSetup: !!me.passwordSetup });
      state.user = fresh.user || null;
      setAuthToken(null); // boot attaches it again when it enters the profile
    }
    booted = true;
    // An emailed reset link (#/reset/<token>): the new-password
    // step first, in every sign-in mode; once saved, this tab is signed in.
    const link = /^#\/reset\/([A-Za-z0-9_-]{20,200})$/.exec(location.hash || "");
    if (link) {
      try { history.replaceState(history.state, "", "#/"); } catch {}
      const res = await showLoginScreen({ view: "reset", token: link[1], stay: true });
      if (res && res.profile) {
        state.user = res.user || null;
        loginEntry = res;
      }
    }
    // Google's answer to a page that is gone (google.js oneWindow): finished here, and then
    // on to where it was asked.
    const back = /^#\/google\/([0-9a-f]{32}(?:\.[0-9a-f]{32})?)$/.exec(location.hash || "");
    if (back) {
      const { googleFinishHere } = await import("./google.js");
      const came = await googleFinishHere(back[1]);
      try { history.replaceState(history.state, "", came.asked.back || "#/"); } catch {}
      const { intent } = came.asked;
      if (intent === "link" || intent === "childmode") afterStart = () => googleCameBack(came);
      else if (!state.user || (came.got && came.got.reset)) {
        const res = await showLoginScreen({ view: "google", google: came, stay: true, skippable: state.authMode !== "closed" });
        if (res && res.profile) { state.user = res.user || null; loginEntry = res; }
      }
    }
    if (state.authMode === "closed" && !state.user) {
      // No sign-in on a server that requires one: until somebody is in again
      // the next load asks nothing early as the remembered profile (it would
      // only be refused — index.html; setProfile says when it may again).
      ls.drop("aurora-early");
      const res = await showLoginScreen({ stay: true });
      state.user = (res && res.user) || null;
      if (res && res.profile) loginEntry = res;
    }
  } catch {}
  booted = true;

  try {
    await loadProfiles();
  } catch {
    // No server in reach: Downloads holds what is on this device, and plays it from the
    // device's own store. The page says that Aurora is out of reach, with Try again.
    state.noServer = true;
    // (replaceState: no hashchange — setting location.hash here fired one
    // AFTER startRouter's own first render, and the screen was built twice)
    try { history.replaceState(history.state, "", "#/downloads"); } catch { location.hash = "#/downloads"; }
    openDoor();
    startRouter(document.getElementById("app"));
    // It answers again: the page fills itself in, unless something from this device plays.
    const back = async () => {
      if (document.hidden || !/^#\/downloads/.test(location.hash) || document.querySelector(".ui-overlay")) return;
      if ((await fetch("/api/server-info", { method: "HEAD", cache: "no-store" }).catch(() => ({}))).ok) reload();
    };
    addEventListener("online", back);
    setInterval(back, 10000);
    return;
  }

  const start = async () => {
    const kept = fromDevice();
    const stop = kept ? null : await firstStop();
    if (stop) history.replaceState(history.state, "", stop);
    openDoor(); // (nobody was asked anything: the app simply shows)
    paintFace(state.profile);
    startRouter(document.getElementById("app"));
    appRunning(); // from here on, losing the sign-in is session.js's business
    if (afterStart) { afterStart(); afterStart = null; }
    // What this browser can play, said to the server once per load, as the
    // TV app does: the title reads after it come back
    // with how each file plays HERE (avcaps.js, src/media/playpath.js).
    import("./avcaps.js").then((m) => m.reportCaps()).catch(() => {});
    // Booted from the worker's cached answers with no network: Home would be a wall of titles
    // that can't play. What can is on Downloads.
    const home = () => (location.hash || "#/") === "#/";
    const away = kept && outOfReach();
    if (!home() || (navigator.onLine && !away)) return;
    // (a device that believes it has a connection goes there only for something to play)
    const { listSavedFor } = await import("./offline.js");
    if ((!navigator.onLine || (await listSavedFor(viewer()).catch(() => [])).length) && home()) navigate("#/downloads");
  };

  // Transition-mode migration must also reach devices that AUTO-enter a
  // remembered profile (they never touch the wall, so the wall's claim step
  // would never fire for them). Same question, same rules; Back is the faces, and
  // nobody is kept. setProfile has already run here, so the profile token is
  // attached for the claimable check.
  const claimGateThenStart = async (p) => {
    if (state.authMode === "transition" && !(state.user && state.user.claimed)) {
      let claimable = null;
      try { claimable = (await api.claimable(p.id)).claimable; } catch {}
      if (claimable) {
        showClaim(claimable, {
          profileId: p.id,
          onDone: () => start(),
          onCancel: () => { if (state.user) api.logout().catch(() => {}); state.user = null; showProfileGate(start); },
        });
        return;
      }
    }
    start();
  };

  // Fresh login on a closed wall: enter the signed-in profile directly.
  if (loginEntry) {
    // the socket above connected before there was a session: connect again,
    // signed in, or the server keeps treating it as a stranger's (ws.js)
    reconnect();
    await setProfile(loginEntry.profile, loginEntry.profileToken || null);
    start();
    return;
  }

  // Enter a profile without the gate when we safely can: password-free ones
  // freely, protected ones if this browser session still holds a valid
  // unlock token (survives reloads, not a browser restart) — or at once if the
  // SIGNED-IN account is this profile.
  const enterProtectedWithToken = async (p, afterReset = false) => {
    // Signed in as this very profile: the cookie opens everything of it, so nothing is waited for.
    // The unlock token follows by itself.
    if (state.user && state.user.profileId === p.id) {
      trustEarly();
      await setProfile(p, savedToken(p.id));
      bringToken();
      await claimGateThenStart(p);
      return true;
    }
    const tok = savedToken(p.id);
    if (tok) {
      setAuthToken(tok);
      bootProbing = true;
      let owed = false;
      try {
        await api.profileState(p.id); // 200 = token still valid
        bootProbing = false;
        await setProfile(p, tok);
        await claimGateThenStart(p);
        return true;
      } catch (e) {
        owed = !!(e && e.passwordResetRequired);
        setAuthToken(null);
      } finally {
        bootProbing = false;
      }
      // The unlock this tab remembers owes a new password, and boot's own
      // "who am I" (above) went unanswered, so this is the first that is
      // heard of it: the same screen boot raises, asked with that unlock —
      // and once saved, the tab walks in on the fresh unlock it kept, as
      // after boot's own. (Left to the refusal's listener, the screen went up
      // holding no unlock at all: saving was refused, and it came back.)
      if (owed && !afterReset) {
        const fresh = await showResetWall({ profile: p, token: tok });
        if (fresh.user) state.user = fresh.user;
        setAuthToken(null);
        return enterProtectedWithToken(p, true);
      }
    }
    return false;
  };

  // Admin-locked profiles never auto-enter — back to the gate, where the tile
  // shows as locked.
  const p = state.profile || (state.profiles.length === 1 ? state.profiles[0] : null);
  if (p && p.locked) {
    showProfileGate(start);
  } else if (p && !p.hasPassword) {
    await setProfile(p);
    await claimGateThenStart(p);
  } else if (p && p.hasPassword && (await enterProtectedWithToken(p))) {
    // entered via saved session token
  } else {
    showProfileGate(start);
  }
};

boot();

// Warm the lazy screens — but only once the FIRST screen is done, and one at
// a time. A requestIdleCallback at boot is not enough: the main thread is idle
// every time boot waits on the network (who am I, the profiles, the watch
// state, Home), and these modules — the player's 250 KB among them — would come
// in the middle of that chain, at the priority of the code the page is waiting
// for: on a slow line some 160 KB ahead of Home's own data and pictures, on a
// slow phone a few hundred milliseconds of compiling before the first screen
// can build. A tap on a screen whose code is still on its way loads it then.
firstScreen.then(async () => {
  await whenIdle();
  startRemote(); // [phone-remote]
  for (const f of [
    "./screens/browse.js", "./screens/search.js", "./screens/title.js",
    "./screens/player.js", "./screens/preferences.js",
    "./screens/wrapped.js", "./screens/taste.js", "./screens/mylist.js", "./screens/choose.js",
  ]) {
    await whenIdle();
    await import(f).catch(() => {});
  }
});
// Is there something new to read about? (a dot on your face)
firstScreen.then(askNews);
