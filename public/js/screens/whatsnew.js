// What's new: the last release in at most three things, each with a way to try it; the older
// ones wait behind "Earlier". Read is read: the dot on your face goes out (news.js).
import { el, icons } from "../ui.js";
import { api } from "../api.js";
import { state } from "../state.js";
import { navigate } from "../router.js";
import { ls } from "../store.js";
import { available } from "../offline.js";

// THIS ROUND: the version the newest cards ship in; the one line to change at a release. The TV
// has the same cards in the same words (tv-native/src/screens/WhatsNew.tsx,
// test/whatsnew-parity.test.js); one that is only the website's says `webOnly: true` first.
// `to`: where "Try it" goes; without it there is nothing to press. The first three are the page.
export const ROUND = "1.15.42";
const FEATURES = [
  {
    webOnly: true, since: ROUND,
    title: "A whole new Aurora",
    what: "One evening sky, one button that plays, and far fewer things in the way. Home, titles, search, the player and Settings were all made again.",
  },
  {
    webOnly: true, since: ROUND,
    title: "Fill up for a trip",
    what: "Away for 2 hours, 5 hours or a week? Aurora puts that much of what you're watching on this device, and it plays with no internet.",
    to: "trip",
  },
  {
    webOnly: true, since: ROUND,
    title: "What you've watched, in one list",
    what: "Everything you watched, newest first. Take one off, or all of it. Only you see it.",
    to: "#/preferences/watched",
  },
  {
    webOnly: true, since: ROUND,
    title: "Your film keeps going",
    what: "The server no longer restarts in the middle of the evening, and if it ever has to, your film carries on where it was. On an iPhone, films no longer stop after a while.",
  },
  {
    webOnly: true, since: ROUND,
    title: "Continue Watching knows where you are",
    what: "A show now continues from the episode you watched last, even when you went back to an older one. Episodes you finished stay two more days, longer if someone else is about to reach them, and the next one arrives earlier.",
  },
  {
    since: ROUND,
    title: "One clean look",
    what: "Buttons, menus and sheets now look and behave the same on every screen: one set of sizes, the main action always in the same place, and nothing you can press is cut off. On the website and the phone app every button is the same clear glass, and tabs are plain words with a small light under the one you are on.",
  },
  {
    since: ROUND,
    title: "Dolby Vision, Atmos, DTS badges",
    what: "Every version of a film or episode now says what it carries, as badges: Dolby Vision, HDR10+, HDR10 and HLG for the picture (gold), Dolby Atmos, DTS:X, DTS-HD MA, TrueHD, DTS and Dolby Digital for the sound (blue).",
  },
  {
    since: ROUND,
    title: "Aurora Wrapped 2026",
    what: "Your year in Aurora, told as a story under a living night sky: your hours, your number one, your place on the household leaderboard (only you see where you stand), a loyalty card and a few awards nobody asked for. Here until the year ends.",
    to: "#/wrapped",
  },
  {
    since: ROUND,
    title: "Let Aurora pick",
    what: "In Pick together, everyone says their vibe right now and Aurora picks about three titles for the whole room from your tastes, each with a line on who it suits. Play one, ask for something else, or swipe instead.",
    to: "#/group",
  },
  {
    since: ROUND,
    title: "Smoother playing, full sound",
    what: "Jumps and skips land faster, a short Wi-Fi hiccup no longer freezes the picture, and films with 5.1 sound keep all their channels when your line has room. On the TV, very high-quality films no longer crash the app.",
  },
  {
    since: ROUND,
    title: "Quicker skips and resume",
    what: "Playing got quicker. Skips land sooner, and on the TV a film you come back to and the next episode start faster. On the website, a Wi-Fi drop or a network change no longer freezes the film for most of a minute.",
  },
  {
    webOnly: true, since: ROUND,
    title: "Fewer stops on a slow line",
    what: "When your internet is slow or busy, films now keep a lot more ready ahead of time, so busy scenes no longer stop the picture. It's the same picture and sound as before, and the quality stays higher for longer.",
  },
  {
    since: ROUND,
    title: "Pick together, fresh every night",
    what: "Every deck is new: never a title your household was dealt before, mostly films and series nobody in the room has seen, with this year's new ones mixed in. The TV votes too: press Vote here with the remote (right yes, left no, down maybe), and a TV and a phone on the same profile each get their own seat. After No match, anyone can deal more cards.",
    to: "#/group",
  },
  {
    webOnly: true, since: "1.15.41",
    title: "Get another version, steadier",
    what: "Asking for another version of a copy no longer offers a foreign voice-over (a Russian channel's re-voicing) as the best pick, and a copy in the wrong language is turned down before it replaces yours. A new version that finishes while you're still watching waits safely for you to stop. Old AVI files start faster on the TV.",
  },
  {
    since: "1.15.36",
    title: "Continue Watching, fixed",
    what: "One card per series, everywhere: back from the player it shows the next episode, never the old one beside it. It follows every device right away, keeps your spot when you open and close a title, and Undo puts a card back where it was.",
  },
  {
    since: "1.15.33",
    title: "Children mode",
    what: "One press cleans the feed for your child on every device signed in to your account: pick who is watching (All ages, 7+, 12+ or 16+) each time you turn it on. You choose a passcode the first time; leaving takes it. A younger age is one press, an older one asks for the passcode. Kids profiles are now Children mode.",
  },
  {
    since: "1.15.27",
    title: "The Calendar is a real month",
    what: "See the whole month at a glance: each release's poster on its day, a coloured edge for premieres, new episodes and films, and a tick for what's already on the server. Pick a day to see it in full, and Next up shows what's coming soonest. The list is still there: switch between Month and List.",
    to: "#/calendar",
  },
  {
    since: "1.15.20",
    title: "Play on TV, and back to your phone",
    what: "Press Play on TV on a title, an episode or in the player, and the TV starts it at the same second: it wakes from its screensaver and opens your profile, asking for its PIN or password if it has one. Your phone or computer pauses and becomes the remote, and Continue on this phone brings it back.",
  },
  {
    since: "1.15.26",
    title: "Pictures on the timeline",
    what: "Drag or skip and you see the moment you will land on. On the TV, hold left or right to glide, faster the longer you hold. The Next episode countdown is back at the credits, with Watch credits to stay.",
  },
  {
    since: "1.15.26",
    title: "Watch franchises in order",
    what: "A film's page now says where it sits in its franchise. Watch in order lists every film and series in order, with what's on the server and what you've seen, in release or story order. At the end of a film the next one is offered, and Home has Continue the franchise.",
  },
  {
    since: "1.15.17",
    title: "Hebrew subtitles for everything",
    what: "When a film or episode has no Hebrew subtitles, Aurora translates one with AI. It is called עברית (AI) in the subtitle menu and switches on by itself. Subtitles out of sync? Fix timing lines them up with what is said, and you can always go back to the file's own timing.",
  },
  {
    since: "1.15.17",
    title: "Search in Hebrew",
    what: "Type a title the way you say it, like פרנדס or ספיידרמן, or its Hebrew name, like שובר שורות, and Aurora finds it. Typed with the keyboard in the wrong language? It works that out too.",
    to: "#/search",
  },
  {
    since: "1.13.0",
    title: "Recommend to your household",
    what: "Send a film or a show to someone in your household, with a short note if you like. What the others recommend to you sits on Home under Recommended for You, the titles more of them recommended first, and one press puts it on your My List.",
  },
];

const firstSentence = (s) => s.split(/(?<=[.!?])\s/)[0];
const canTry = (f) => !!f.to && (f.to !== "trip" || available()) && !(state.profile?.kids && f.to === "#/group");
const tryIt = (f) => (f.to === "trip" ? import("../offlinePack.js").then((m) => m.openTrip()) : navigate(f.to));

export const renderWhatsNew = async (root) => {
  const now = FEATURES.filter((f) => f.since === ROUND).slice(0, 3);
  const older = FEATURES.filter((f) => !now.includes(f));

  const list = el("div", { class: "wn-old", hidden: true }, older.map((f) => el(canTry(f) ? "button" : "div", { class: `line${canTry(f) ? " focusable" : ""}`, type: canTry(f) ? "button" : null, "data-ui": canTry(f) ? "whatsnew.go" : null, onclick: canTry(f) ? () => tryIt(f) : null },
    el("span", { class: "line-words" }, el("b", {}, f.title), el("small", {}, firstSentence(f.what))),
    canTry(f) ? el("span", { class: "val" }, el("i", { class: "line-go", "aria-hidden": "true", html: icons.chevronRight })) : null)));
  const earlier = el("button", {
    type: "button", class: "btn small focusable", "data-ui": "whatsnew.earlier",
    onclick: () => { const keys = earlier.matches(":focus-visible"); list.hidden = false; earlier.remove(); if (keys) list.querySelector(".focusable")?.focus({ preventScroll: true }); },
  }, "Earlier");

  root.append(el("div", { class: "screen page-pad wn" },
    el("h1", { class: "page-title" }, "What's new"),
    now.map((f, i) => el("article", { class: "wn-one" },
      el("h2", {}, f.title), el("p", {}, f.what),
      canTry(f) ? el("button", { type: "button", class: `btn${i === now.findIndex(canTry) ? " btn-primary" : ""} focusable`, "data-ui": "whatsnew.go", onclick: () => tryIt(f) }, "Try it") : null)),
    older.length ? [earlier, list] : null));

  const { version } = await api.version().catch(() => ({}));
  if (version) { ls.set("aurora-seen-version", version); dispatchEvent(new Event("aurora-news")); }
};
