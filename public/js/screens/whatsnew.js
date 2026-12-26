// What's new: the last release in at most three things, each with a way to try it; the older
// ones wait behind "Earlier". Read is read: the dot on your face goes out (news.js).
import { el, icons, keysAt } from "../ui.js";
import { api } from "../api.js";
import { state } from "../state.js";
import { navigate } from "../router.js";
import { ls } from "../store.js";
import { available } from "../offline.js";

// The one list to change at a release: three things. What was there moves to the top of EARLIER.
// The TV and the phone keep the same list (tv-native/src/news.ts), each with what is
// theirs. `to`: where "Try it" goes; without it there is nothing to press.
const NOW = [
  {
    title: "On the server, or not yet",
    what: "A green play mark on a poster says that it starts right away. A movie's page says it in words, with 4K, Dolby Vision, HDR, Atmos and DTS beside them. Press that line for every version there is.",
    to: "#/movies",
  },
  {
    title: "Can't agree? Choose together",
    what: "It stands right beside Help me choose now, in Search and at the end of Home. Everyone says yes or no on their own phone, and Aurora shows what you all like.",
    to: "#/group",
  },
  {
    title: "Downloads have their real page",
    what: "A poster on Downloads opens the movie's or the show's own page, with its picture, its story and all its episodes. It works without internet too.",
    to: "#/downloads",
  },
];
const EARLIER = [
  { title: "A character for every mood", what: "Happy, Chill, Cozy, Cheeky, Angry, Dreamy, Neon or Movie night: pick a mood, then your face. Fifty are new, from a boxing kangaroo to a cow that meditates.", to: "#/you" },
  { title: "Your episode, at a glance", what: "On a show's page the one you stopped in says You're here, or Up next when you finished the one before it. A small play mark before the length says that an episode is downloaded." },
  { title: "Trailers on the iPad", what: "What Home suggests plays its trailer after a few seconds, on a tablet as on a computer, without sound until you turn it on. Settings, Watching turns them off.", to: "#/" },
  { title: "Your movie goes on where it was", what: "After a power cut or a crash it goes back about five seconds, not half a minute. A line that drops or a drive that goes away for a moment no longer spoils what you're watching." },
  { title: "Search finds what you mean", what: "A number written as a word, a wrong year, a name in another language, or Hebrew typed with the keyboard still on English: Aurora understands. You can also ask in your own words.", to: "#/search" },
  { title: "Together, and in step", what: "Who joins a movie comes in right where the others are, and one slow screen no longer stops everybody again and again.", to: "#/group" },
  { title: "Home has a new idea every time", what: "The large picture is something you haven't seen, and it says why it is there. What you're watching stands right under it.", to: "#/" },
  { title: "Quicker everywhere", what: "Opening Aurora, going from page to page, search and Play take a fraction of the time they took." },
  { title: "At home on the iPad", what: "Made for a tablet, upright and on its side. In Safari, Share and then Add to Home Screen makes it an app." },
  { title: "Good copies stay", what: "Short movies and dubbed copies you picked are no longer thrown away, and Get another version never leaves you without one." },
  { title: "You, in one place", what: "What you've watched, your year, your taste and every setting, each one press away.", to: "#/you" },
  { title: "Downloads is what's on this device", what: "What Aurora still fetches stands over it as Getting ready, and what has come waits on Home as Ready to watch.", to: "#/downloads" },
  { title: "A whole new Aurora", what: "One evening sky, one button that plays, and far fewer things in the way. Home, titles, search, the player and Settings were all made again." },
  { title: "It knows your taste better", what: "Say how a movie was when it ends, and what people like you loved comes first. Can't decide? Help me choose offers one title at a time.", to: "#/choose" },
  { title: "Fill up for a trip", what: "Away for 2 hours, 5 hours or a week? Aurora puts that much of what you're watching on this device, and it plays with no internet.", to: "trip" },
  { title: "Best is the movie as it is", what: "Choose Best while a movie plays, and this device keeps it: the original picture, never a smaller one, with the movie's own 5.1 where it can." },
  { title: "The Calendar fills itself", what: "What is in your list, the shows you watch, and the sequels of movies you watched, each on the day it comes out. Follow is gone: My List is the one list.", to: "#/calendar" },
  { title: "Watch together with who you ask", what: "Pick the people, and only they are invited. A link still works for anyone else." },
  { title: "What you've watched, in one list", what: "Everything you watched, newest first. Take one off, or all of it. Only you see it.", to: "#/preferences/watched" },
  { title: "Your movie keeps going", what: "The server no longer restarts in the middle of the evening, and on an iPhone movies no longer stop after a while." },
  { title: "Continue Watching knows where you are", what: "A show goes on from the episode you watched last, even when you went back to an older one." },
  { title: "Finished episodes stay a little longer", what: "Two more days, and longer when somebody else is about to reach them. The next one arrives earlier." },
  { title: "Aurora Wrapped 2026", what: "Your year in Aurora, told as a story. Here until the year ends.", to: "#/wrapped" },
  { title: "Choose together, with Aurora", what: "Everyone says what they feel like, and Aurora picks three titles for the whole room.", to: "#/group" },
  { title: "Dolby Vision, Atmos and DTS", what: "Every copy of a movie says what its picture and its sound carry." },
  { title: "Quicker skips and resume", what: "Skips land sooner, and a short drop of the Wi-Fi no longer stops the picture." },
  { title: "Full sound", what: "Movies with 5.1 sound keep all their channels when your line has room." },
  { title: "Children mode", what: "One press, and every device signed in as you shows only what suits your child.", to: "#/you" },
  { title: "Play on the TV, and back to your phone", what: "The TV starts at the same second, and your phone becomes the remote." },
  { title: "Watch a series of movies in order", what: "A movie that belongs to one says so on its page." },
  { title: "Hebrew subtitles for everything", what: "When a title has none, Aurora makes them. Out of step? One press lines them up." },
  { title: "Search in Hebrew", what: "Type a title the way you say it, like פרנדס, or by its Hebrew name.", to: "#/search" },
];

const canTry = (f) => !!f.to && (f.to !== "trip" || available()) && !(state.profile?.kids && f.to === "#/group");
const tryIt = (f) => (f.to === "trip" ? import("../offlinePack.js").then((m) => m.openTrip()) : navigate(f.to));

export const renderWhatsNew = async (root) => {
  const list = el("div", { class: "wn-old", hidden: true }, EARLIER.map((f) => el(canTry(f) ? "button" : "div", { class: `line${canTry(f) ? " focusable" : ""}`, type: canTry(f) ? "button" : null, "data-ui": canTry(f) ? "whatsnew.go" : null, onclick: canTry(f) ? () => tryIt(f) : null },
    el("span", { class: "line-words" }, el("b", {}, f.title), el("small", {}, f.what)),
    canTry(f) ? el("span", { class: "val" }, el("i", { class: "line-go", "aria-hidden": "true", html: icons.chevronRight })) : null)));
  const earlier = el("button", {
    type: "button", class: "btn small focusable", "data-ui": "whatsnew.earlier",
    onclick: () => { const keys = keysAt(earlier); list.hidden = false; earlier.remove(); if (keys) list.querySelector(".focusable")?.focus({ preventScroll: true }); },
  }, "Earlier");

  root.append(el("div", { class: "screen page-pad wn" },
    el("h1", { class: "page-title" }, "What's new"),
    NOW.map((f, i) => el("article", { class: "wn-one" },
      el("h2", {}, f.title), el("p", {}, f.what),
      canTry(f) ? el("button", { type: "button", class: `btn${i === NOW.findIndex(canTry) ? " btn-primary" : ""} focusable`, "data-ui": "whatsnew.go", onclick: () => tryIt(f) }, "Try it") : null)),
    earlier, list));

  const { version } = await api.version().catch(() => ({}));
  if (version) { ls.set("aurora-seen-version", version); dispatchEvent(new Event("aurora-news")); }
};
