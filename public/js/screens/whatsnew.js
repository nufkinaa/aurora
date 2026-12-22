// "New" — what Aurora can do now, and how to use it. A grid of glass cards,
// each with a small living cue, one plain sentence, a "how", and a button
// that takes you to where the feature lives. Curated by hand (the raw
// changelog stays under Settings → More settings → What's new); the cards from the
// newest release carry a NEW ribbon, and the nav's dot goes out once you've
// been here on this version.
import { el } from "../ui.js";
import { api } from "../api.js";
import { state } from "../state.js";
import { navigate } from "../router.js";
import { showReportSheet } from "../report.js";
import { ls } from "../store.js";

// `since`: the release a feature landed in — everything from NEW_FROM on
// carries the ribbon (move it forward when a new batch arrives, so the ribbon
// stays on what is actually recent). `cue`: which small animation the glyph
// tile plays. Cards are retired when the thing stops being news: the two
// looks, the keyboard shortcuts and resume-with-the-frame went 2026-10-05.
// THIS ROUND: the server version the household-recommendations round (2026-10-27) ships in. A
// placeholder until the release sets it — the one place to change: its cards
// say `since: ROUND`, and NEW_FROM = ROUND puts the ribbon on them alone.
// (The TV has the same cards: tv-native/src/screens/WhatsNew.tsx, ROUND there.
// A card about something only a browser has says `webOnly: true` first —
// test/whatsnew-parity.test.js leaves it out of the comparison.)
export const ROUND = "1.15.42";
const NEW_FROM = ROUND;
const FEATURES = [
  // ---- 1.15.56: a steadier server (on the TV with its next build) ----
  {
    since: ROUND, cue: "tap", glyph: "🌙",
    title: "Your film keeps going",
    what: "The server no longer restarts in the middle of the evening, and if it ever has to, your film carries on where it was. On an iPhone, films no longer stop after a while.",
    how: "Nothing to do: just press Play.",
    go: { label: "Go home", to: "#/" },
  },
  {
    since: ROUND, cue: "tap", glyph: "▶️",
    title: "Continue Watching knows where you are",
    what: "A show now continues from the episode you watched last, even when you went back to an older one. Episodes you finished stay two more days, longer if someone else is about to reach them, and the next one arrives earlier.",
    how: "Watch as you always do.",
    go: { label: "Go home", to: "#/" },
  },
  // ---- 1.15.55 / TV 5.9.17: one clean look (the same card, the same words, on the TV) ----
  {
    since: ROUND, cue: "tap", glyph: "✨",
    title: "One clean look",
    what: "Buttons, menus and sheets now look and behave the same on every screen: one set of sizes, the main action always in the same place, and nothing you can press is cut off. On the website and the phone app every button is the same clear glass, and tabs are plain words with a small light under the one you are on.",
    how: "Nothing to do: just look around.",
    go: { label: "Go home", to: "#/" },
  },
  // ---- 1.15.53 / TV 5.9.15: format badges on every source (the same card, the same words, on the TV) ----
  {
    since: ROUND, cue: "tap", glyph: "🎞️",
    title: "Dolby Vision, Atmos, DTS badges",
    what: "Every version of a film or episode now says what it carries, as badges: Dolby Vision, HDR10+, HDR10 and HLG for the picture (gold), Dolby Atmos, DTS:X, DTS-HD MA, TrueHD, DTS and Dolby Digital for the sound (blue).",
    how: "Open any film, then Sources.",
    go: { label: "Go home", to: "#/" },
  },
  // ---- 1.15.51 / TV 5.9.13: Aurora Wrapped 2026 (the same card, the same words, on the TV) ----
  {
    since: ROUND, cue: "tap", glyph: "⭐",
    title: "Aurora Wrapped 2026",
    what: "Your year in Aurora, told as a story under a living night sky: your hours, your number one, your place on the household leaderboard (only you see where you stand), a loyalty card and a few awards nobody asked for. Here until the year ends.",
    how: "Press Your 2026 Wrapped on Home.",
    go: { label: "See your year", to: "#/wrapped" },
  },
  // ---- 1.15.50 / TV 5.9.12: Let Aurora pick + streaming round 3 (the same cards, the same words, on the TV) ----
  {
    since: ROUND, cue: "tap", glyph: "✨",
    title: "Let Aurora pick",
    what: "In Pick together, everyone says their vibe right now and Aurora picks about three titles for the whole room from your tastes, each with a line on who it suits. Play one, ask for something else, or swipe instead.",
    how: "Open Pick together and choose Let Aurora pick.",
    go: { label: "Pick together", to: "#/group" },
  },
  {
    since: ROUND, cue: "tap", glyph: "🔊",
    title: "Smoother playing, full sound",
    what: "Jumps and skips land faster, a short Wi-Fi hiccup no longer freezes the picture, and films with 5.1 sound keep all their channels when your line has room. On the TV, very high-quality films no longer crash the app.",
    how: "Nothing to do: just press Play.",
    go: { label: "Go home", to: "#/" },
  },
  // ---- 1.15.49 / TV 5.9.11: streaming round 2, quicker skips and resume (the same card, the same words, on the TV) ----
  {
    since: ROUND, cue: "tap", glyph: "⚡",
    title: "Quicker skips and resume",
    what: "Playing got quicker. Skips land sooner, and on the TV a film you come back to and the next episode start faster. On the website, a Wi-Fi drop or a network change no longer freezes the film for most of a minute.",
    how: "Nothing to do: just press Play.",
    go: { label: "Go home", to: "#/" },
  },
  // ---- 1.15.47: fewer stops on a slow line (the website's player; web only; in this round's ribbon) ----
  {
    webOnly: true, since: ROUND, cue: "tap", glyph: "📶",
    title: "Fewer stops on a slow line",
    what: "When your internet is slow or busy, films now keep a lot more ready ahead of time, so busy scenes no longer stop the picture. It's the same picture and sound as before, and the quality stays higher for longer.",
    how: "Nothing to do: just press Play. It works best in a browser on a computer or an Android phone.",
    go: { label: "Go home", to: "#/" },
  },
  // ---- 1.15.44: Clipwave access (the admin's; a browser page, so web only; in this round's ribbon) ----
  {
    webOnly: true, since: ROUND, cue: "tap", glyph: "🎬",
    title: "Clipwave can read the library",
    what: "The Clipwave app can now search Aurora's library, read its subtitles and pull just the parts of a film or episode it needs to cut clips. It only reads: no profiles, no history, nothing changes.",
    how: "For the admin: Admin panel → Server → Clipwave access → Create key, then paste the address and the key into Clipwave's Settings.",
    go: { label: "Go home", to: "#/" },
  },
  // ---- 1.15.42: Pick together, fresh every night (the same card on the TV) ----
  {
    since: ROUND, cue: "tap", glyph: "🍿",
    title: "Pick together, fresh every night",
    what: "Every deck is new: never a title your household was dealt before, mostly films and series nobody in the room has seen, with this year's new ones mixed in. The TV votes too: press Vote here with the remote (right yes, left no, down maybe), and a TV and a phone on the same profile each get their own seat. After No match, anyone can deal more cards.",
    how: "Start Pick together on the TV or the website and share the code.",
    go: { label: "Pick together", to: "#/group" },
  },
  // ---- 1.15.41: Get another version, steadier ----
  {
    webOnly: true, since: "1.15.41", cue: "tap", glyph: "🔁",
    title: "Get another version, steadier",
    what: "Asking for another version of a copy no longer offers a foreign voice-over (a Russian channel's re-voicing) as the best pick, and a copy in the wrong language is turned down before it replaces yours. A new version that finishes while you're still watching waits safely for you to stop. Old AVI files start faster on the TV.",
    how: "In the player, open the menu and choose Problem with this copy.",
    go: { label: "Go home", to: "#/" },
  },
  // ---- 1.15.40: full real glass everywhere (website and phone app) ----
  {
    webOnly: true, since: "1.15.40", cue: "tap", glyph: "🪟",
    title: "Real glass, everywhere",
    what: "Episode cards, search and its suggestions, chips, the Calendar, Settings, menus, sheets, messages, the phone's side menu and the Remote now wear exactly the same glass as the bars: the violet and mint edge, the rim that catches the light, a soft violet glow at the foot. On a computer the search field bends what is behind it, like the top bar. The Android app has it too.",
    how: "Open a show's episodes, the search or the Calendar.",
    go: { label: "Calendar", to: "#/calendar" },
  },
  // ---- 1.15.37: real glass (website and phone app; the TV keeps its look) ----
  {
    webOnly: true, since: "1.15.37", cue: "tap", glyph: "🔮",
    title: "Real glass",
    what: "The bars and glass buttons now look like thick glass: the picture behind the top bar and the phone's bottom bar bends a little and its edges split into red and blue, the way a lens does. The rim catches the light at the sides and the foot, with no line along the top. The Android app has the new rim too.",
    how: "Open Home and scroll the posters under the bar.",
    go: { label: "Go home", to: "#/" },
  },
  // ---- 1.15.36: Continue Watching made reliable (the same card on the TV) ----
  {
    since: "1.15.36", cue: "tap", glyph: "▶️",
    title: "Continue Watching, fixed",
    what: "One card per series, everywhere: back from the player it shows the next episode, never the old one beside it. It follows every device right away, keeps your spot when you open and close a title, and Undo puts a card back where it was.",
    how: "Open Home: Continue Watching is the first row.",
    go: { label: "Go home", to: "#/" },
  },
  // ---- 1.15.34: the TV plays like a game (the same card on the TV) ----
  {
    since: "1.15.34", cue: "tap", glyph: "🎲",
    title: "Game night on the TV",
    what: "Pick together turns the TV into the party: the code as a ticket, everyone takes a seat, the votes come in with a drumroll and one burst for tonight's pick. Pick for me draws its answer on a reel, Taste is a real deck for the remote, and Your Aurora Wrapped tells your year as a story.",
    how: "On the TV: AI → Pick for me or Pick together. Swipe your taste and Your Aurora Wrapped are in the TV's Settings.",
    go: { label: "Settings", to: "#/preferences" },
  },
  // ---- 1.15.33: Children mode, on the website, the TV and the phone app ----
  {
    since: "1.15.33", cue: "tap", glyph: "🧸",
    title: "Children mode",
    what: "One press cleans the feed for your child on every device signed in to your account: pick who is watching (All ages, 7+, 12+ or 16+) each time you turn it on. You choose a passcode the first time; leaving takes it. A younger age is one press, an older one asks for the passcode. Kids profiles are now Children mode.",
    how: "Your profile menu (More on a phone) → Children mode.",
    go: { label: "Go home", to: "#/" },
  },
  // ---- 1.15.31: the clearer glass (website and phone app); the two of 1.15.29 that reach every screen; the chooser of 1.15.30 ----
  {
    webOnly: true, since: "1.15.31", cue: "tap", glyph: "🪟",
    title: "A clearer glass",
    what: "The bars and buttons that float over pictures are clearer now: the picture's colour comes through them, the tab you are on is violet, and there is no bright line along the top. Menus, sheets and the phone's side menu keep their look. The Android app has it too.",
    how: "Nothing to do. Open Home and look at the bars over the picture.",
    go: { label: "Go home", to: "#/" },
  },
  {
    since: "1.15.29", cue: "tap", glyph: "▶️",
    title: "Continue Watching, tidied",
    what: "One card per show: the episode you watched last, whether it was downloaded or streamed. Anything you have finished leaves the row, and stopping in the end credits counts as finished. When you finish an episode, the card moves on to the next one you have not seen.",
    how: "Open Home: Continue Watching is the first row.",
    go: { label: "Go home", to: "#/" },
  },
  {
    since: "1.15.29", cue: "tap", glyph: "🔎",
    title: "Film or series, at a glance in search",
    what: "On the website, the TV and the phone app, every result and every suggestion in search now carries a small sign: a gold film strip for a film, a blue screen for a series. A show's page on the TV also lists its genres, as a film's page always did.",
    how: "Search → type a few letters.",
    go: { label: "Search", to: "#/search" },
  },
  {
    webOnly: true, since: "1.15.30", cue: "offline", glyph: "📲",
    title: "Choose the episodes to save",
    what: "Pick exactly which episodes of a series go onto this device — for a flight, a train, a weekend away. The next ones you haven't watched come ticked; ones not on the server yet are saved by themselves when they arrive.",
    how: "Open the series and press Save episodes. Tick what you want (Select all for the whole season), pick the size once, then Save.",
    go: { label: "Open Shows", to: "#/shows" },
  },
  {
    webOnly: true, since: "1.15.29", cue: "tap", glyph: "⬇️",
    title: "Downloads stays beside Settings",
    what: "On a computer the Downloads button no longer comes and goes: it sits beside Settings all the time. It shows the progress while something downloads, and how many are ready once they land, until you open them.",
    how: "On a computer: the round download button at the top right, next to Settings.",
    go: { label: "My downloads", to: "#/downloads" },
  },
  // ---- the 2026-11-11 round: two for the website and the TV; five for the website alone (the apps follow) ----
  {
    since: "1.15.28", cue: "tap", glyph: "🧾",
    title: "A report tells us what happened",
    what: "Report a problem now carries the last things you did, your device and what the player was doing, so a problem can be found without asking you questions. Nothing you type is recorded (no passwords, names or messages; the words of a search are the one exception), and you can read exactly what will be sent before you send it.",
    how: "Your profile menu → Report a problem → See what will be sent.",
    go: { label: "Report something", to: "report" },
  },
  {
    since: "1.15.28", cue: "tap", glyph: "🧹",
    title: "Small things put right",
    what: "A sweep through every screen: words that were cut, rows that sat too close to the edge, a clock that was hard to read, Back that went to the wrong place. Nothing has moved. It just sits right now.",
    how: "Nothing to do. Use Aurora as always.",
    go: { label: "Go home", to: "#/" },
  },
  {
    webOnly: true, since: "1.15.28", cue: "tap", glyph: "🎲",
    title: "Wrapped, Pick for me, Taste and Pick together play like games",
    what: "Wrapped is a story you tap through, with numbers that count up and a card to share at the end. Pick for me draws your film like a reel that slows and lands. Taste is a deck of cards: throw one right to like it, left to pass. Pick together plays in turns, with a tally and a reveal. The TV and the phone app get the same look in their next update.",
    how: "Your profile menu (More on a phone) → Your Aurora Wrapped, Swipe your taste or Pick together. AI → Pick for me.",
    go: { label: "Open Wrapped", to: "#/wrapped" },
  },
  {
    webOnly: true, since: "1.15.28", cue: "tap", glyph: "📥",
    title: "Watching with no connection, made simple",
    what: "One name and one sign everywhere: Save to this device. A small ring on the poster fills as it saves and turns solid when the copy is here. Ask for a title before the server has it, and it saves itself when the server's copy is ready. Pack for a trip saves what you are in the middle of in one go. With no connection, Aurora shows what is on this device instead of an empty page. Nothing is ever removed from your device by itself.",
    how: "A title's page → Save to this device. Your copies: the menu → On this device.",
    go: { label: "On this device", to: "#/saved" },
  },
  {
    webOnly: true, since: "1.15.28", cue: "tap", glyph: "📱",
    title: "Home on a phone sits right",
    what: "The big picture starts below the settings and profile buttons, and the greeting sits on it, top left, readable over any picture. The Aurora mark's box fits the mark. The bar at the bottom is a little taller, and the row of buttons on a title's page shows that it scrolls sideways.",
    how: "Open Aurora on a phone.",
    go: { label: "Go home", to: "#/" },
  },
  {
    webOnly: true, since: "1.15.28", cue: "tap", glyph: "😏",
    title: "Aurora has a lot more to say",
    what: "The line under the greeting now has hundreds of new things to say, and it notices more: the hour, the day, a show you left, a long night, a week away. It teases your habits and your taste, never you. Kids get friendly lines only.",
    how: "Open Home and read the line under your name. It changes through the day.",
    go: { label: "Go home", to: "#/" },
  },
  {
    webOnly: true, since: "1.15.28", cue: "tap", glyph: "✨",
    title: "Smoother to look at",
    what: "The sky behind the pages keeps moving while you scroll on a computer. A picture that arrives sharper now fades in softly. Pages and the server answer a little faster, and nothing looks different for it.",
    how: "Scroll Home on a computer and watch the sky.",
    go: { label: "Go home", to: "#/" },
  },
  // ---- the 2026-11-10 round: the month on the website, the TV and the phone app; two for the website alone ----
  {
    since: "1.15.27", cue: "tap", glyph: "🗓️",
    title: "The Calendar is a real month",
    what: "See the whole month at a glance: each release's poster on its day, a coloured edge for premieres, new episodes and films, and a tick for what's already on the server. Pick a day to see it in full, and Next up shows what's coming soonest. The list is still there: switch between Month and List.",
    how: "The menu → Calendar (on a phone: More → Calendar).",
    go: { label: "Open Calendar", to: "#/calendar" },
  },
  {
    webOnly: true, since: "1.15.27", cue: "tap", glyph: "🖼️",
    title: "Posters ready as you scroll",
    what: "On a computer, the posters further down the page are fetched while you look at the top, so a quick scroll meets pictures instead of empty tiles. A shelf your mouse rests on gets the rest of its row ready too.",
    how: "Scroll Home with a mouse, or rest it on a shelf.",
    go: { label: "Go home", to: "#/" },
  },
  {
    webOnly: true, since: "1.15.27", cue: "tap", glyph: "🧭",
    title: "Icons in the phone menu",
    what: "Every line in More now has its icon, the same ones as the Aurora phone app, so you find your place at a glance.",
    how: "On a phone: More.",
    go: { label: "Go home", to: "#/" },
  },
  // ---- [play-on-tv] Play on TV / Continue on this phone: the same card, the same words, on the TV ----
  {
    since: "1.15.20", cue: "tap", glyph: "📺",
    title: "Play on TV, and back to your phone",
    what: "Press Play on TV on a title, an episode or in the player, and the TV starts it at the same second: it wakes from its screensaver and opens your profile, asking for its PIN or password if it has one. Your phone or computer pauses and becomes the remote, and Continue on this phone brings it back.",
    how: "Title page, an episode or the player → Play on TV. On the remote: Continue on this phone.",
    go: { label: "Your TVs", to: "#/remote" },
  },
  // ---- the 2026-11-09 round: the same cards, the same words, on the TV ----
  {
    since: "1.15.26", cue: "tap", glyph: "🎚️",
    title: "Pictures on the timeline",
    what: "Drag or skip and you see the moment you will land on. On the TV, hold left or right to glide, faster the longer you hold. The Next episode countdown is back at the credits, with Watch credits to stay.",
    how: "In the player: drag the bar, or use the arrow keys.",
    go: { label: "Go home", to: "#/" },
  },
  {
    since: "1.15.26", cue: "tap", glyph: "📅",
    title: "Calendar",
    what: "New episodes, season premieres and film release dates for everything in your list and the shows you follow, by day: Coming up and Recently out. It shows what is already on the server, with Play, and Save & watch for what is not.",
    how: "The menu → Calendar (on a phone: More → Calendar).",
    go: { label: "Open Calendar", to: "#/calendar" },
  },
  {
    since: "1.15.26", cue: "tap", glyph: "🎞️",
    title: "Watch franchises in order",
    what: "A film's page now says where it sits in its franchise. Watch in order lists every film and series in order, with what's on the server and what you've seen, in release or story order. At the end of a film the next one is offered, and Home has Continue the franchise.",
    how: "Open a film from a franchise → Part of … → Watch in order.",
    go: { label: "Go home", to: "#/" },
  },
  {
    since: "1.15.18", cue: "tap", glyph: "🍿",
    title: "Pick together",
    what: "What do we watch tonight? Start it on the TV, everyone joins with the code on their phone and swipes yes, maybe or no. Aurora shows what you all want, and one press plays it.",
    how: "Your profile menu → Pick together, or on the TV: AI → Pick together.",
    go: { label: "Pick together", to: "#/group" },
  },
  {
    since: "1.15.17", cue: "tap", glyph: "🔤",
    title: "Hebrew subtitles for everything",
    what: "When a film or episode has no Hebrew subtitles, Aurora translates one with AI. It is called עברית (AI) in the subtitle menu and switches on by itself. Subtitles out of sync? Fix timing lines them up with what is said, and you can always go back to the file's own timing.",
    how: "In the player: Subtitles → עברית (AI), or Fix timing.",
    go: { label: "Go home", to: "#/" },
  },
  {
    since: "1.15.17", cue: "tap", glyph: "🔎",
    title: "Search in Hebrew",
    what: "Type a title the way you say it, like פרנדס or ספיידרמן, or its Hebrew name, like שובר שורות, and Aurora finds it. Typed with the keyboard in the wrong language? It works that out too.",
    how: "Search → type in Hebrew, or use the microphone.",
    go: { label: "Open Search", to: "#/search" },
  },
  {
    since: "1.15.17", cue: "tap", glyph: "🌙",
    title: "Tonight's episodes, ready tomorrow",
    what: "Aurora now downloads the next episode of the shows you are watching ahead of time, and at night makes it ready for your device, so it starts faster.",
    how: "Nothing to do: keep watching a show and its next episode is waiting.",
    go: { label: "Go home", to: "#/" },
  },
  // ---- tv-reports-nov (2026-11-09: Bigmakdaddy's and Jesse's reports): the same cards, the same words, on the TV ----
  {
    since: "1.15.14", cue: "tap", glyph: "⬇️",
    title: "Save & watch saves, then plays",
    what: "On a title that isn't on the server yet, Save & watch downloads the best copy and the page shows how far it has got; Play plays it once it is in. Nothing streams from a torrent by itself, and the Home billboard never starts a download for you.",
    how: "Open a title you don't have → Save & watch. My downloads shows it too.",
    go: { label: "My downloads", to: "#/downloads" },
  },
  {
    since: "1.15.14", cue: "tap", glyph: "✍️",
    title: "Say what's wrong with a copy",
    what: "Pick Other under Problem with this copy and Aurora asks what is wrong first. Then you choose: get another version, or just send your words to the admin and keep the copy you have.",
    how: "In the player: ⚙ → Problem with this copy? → Other. Or on a film you own: Problem with this copy? under its buttons.",
    go: { label: "My downloads", to: "#/downloads" },
  },
  // ---- downloads-next (2026-11-06): the same cards, the same words, on the TV ----
  {
    since: "1.15.12", cue: "tap", glyph: "🎧",
    title: "Checked for the right language",
    what: "When a copy you reported as Wrong language arrives, Aurora reads its sound tracks first. If it is in the wrong language again, it is not swapped in and the next version is fetched. If the copy doesn't say its language, it is swapped in and Aurora tells you so.",
    how: "In the player: Report a problem → Problem with this copy → Wrong language. The new copy is checked before it replaces yours.",
    go: { label: "My downloads", to: "#/downloads" },
  },
  {
    since: "1.15.12", cue: "tap", glyph: "🔔",
    title: "Tell me when it's ready",
    what: "When something you asked for has downloaded, Aurora says so on the website, the TV and the phone. Switch it off once and it is off on every device you use.",
    how: "Settings → More settings → Downloads → Tell me when it's ready. For a notification with Aurora closed, also switch on Notifications on this device.",
    go: { label: "Open Preferences", to: "#/preferences" },
  },
  // ---- Niso's reports (2026-11-02): the same cards, the same words, on the TV ----
  {
    since: "1.15.7", cue: "tap", glyph: "⏹️",
    title: "Cancel a download, anywhere",
    what: "Cancel is on My downloads, on the title page and on the versions list, and it always asks first, so a stray press changes nothing. What is on its way now sits at the top of My downloads.",
    how: "Title page or My downloads → Cancel download → Yes, cancel.",
    go: { label: "My downloads", to: "#/downloads" },
  },
  {
    since: "1.15.7", cue: "tap", glyph: "🔢",
    title: "See how many downloads you have",
    what: "One line shows yours: how many are downloading, how many are waiting and how many are ready. It only counts them; there is no limit.",
    how: "My downloads, at the top, and your profile menu.",
    go: { label: "My downloads", to: "#/downloads" },
  },
  {
    since: "1.15.7", cue: "tap", glyph: "🗣️",
    title: "Wrong language? It looks for the right one",
    what: "Report a copy as Wrong language and the list leaves out copies naming that language, with the language you want first. If a try is cancelled or fails, Aurora says who or why and offers the next version.",
    how: "In the player: Report a problem → Problem with this copy → Wrong language.",
    go: { label: "My downloads", to: "#/downloads" },
  },
  // ---- the sign-in round (auth-round, 2026-10-31): the same cards, the same words, on the TV ----
  {
    since: "1.15.6", cue: "tap", glyph: "🔑",
    title: "Forgot your password? Reset it yourself",
    what: "Forgot password? on the sign-in screen lets you choose a new password without the old one. Confirm it's you with Google, ask the admin and carry on here as soon as they approve, or type the reset code they give you. Every other device is signed out unless you untick it.",
    how: "Sign-in screen → Forgot password?. Still signed in on this browser or your phone? Edit profile & password → Forgot your current password?",
    go: { label: "Open Preferences", to: "#/preferences" },
  },
  {
    since: "1.15.6", cue: "tap", glyph: "🛡️",
    title: "Every profile has a password",
    what: "Requests made with Google now set a password as well, so you can sign in on devices without Google. A profile that only had Google is asked to set one at its next sign-in.",
    how: "Sign-in screen → Request access → Sign up with Google.",
    go: { label: "Open Preferences", to: "#/preferences" },
  },
  {
    since: "1.15.6", cue: "tap", glyph: "✨",
    title: "A clearer sign-in screen",
    what: "Sign in and Request access have the same look on the TV, the website and the phone app: a label on every field, the reason next to the field when something is wrong, Show to see the password you typed, and the code to scan with your phone beside it.",
    how: "Shown when this browser needs to sign in, and on the profile wall's password.",
    go: { label: "Go home", to: "#/" },
  },
  // ---- the household-recommendations round (2026-10-27): the same card, the same words, on the TV ----
  {
    since: "1.13.0", cue: "tap", glyph: "📨",
    title: "Recommend to your household",
    what: "Send a film or a show to someone in your household, with a short note if you like. What the others recommend to you sits on Home under Recommended for You, the titles more of them recommended first, and one press puts it on your My List.",
    how: "On any title press Recommend, pick the faces and press Send. On Home, press + on a recommended card, or hold it for Not for me. To mute someone: Settings → More settings → Recommendations.",
    go: { label: "Go home", to: "#/" },
  },
  {
    since: "1.13.0", cue: "smart", glyph: "📬",
    title: "See what became of your picks",
    what: "Show all recommended lists everything the household recommended to you, by person, and its second tab what you sent: whether each person saw it, put it on their list or watched it. Not for me tells nobody.",
    how: "Settings → More settings → Recommendations → What you sent. Show all recommended also sits under the row on Home once there are more than 15.",
    go: { label: "What you sent", to: "#/household/sent" },
  },
  // ---- end of the household-recommendations round ----
  // ---- the watch-party round (2026-10-27): the same cards, the same words, on the TV ----
  {
    since: "1.12.0", cue: "party", glyph: "👥",
    title: "Watch together, calmly",
    what: "Everyone in a watch party joins in step and stays there: a pause, a play or a jump reaches the whole room, and nobody's film speeds up or slows down. When a friend's film stalls, the party waits for them and starts again together. Share the invite, send a reaction, and a host who has to go hands the party to the next person.",
    how: "In the player press 👥 → Start a party, then Share the invite. The reactions sit in the same panel; to go while the others watch on, press Leave — the next person hosts.",
    go: { label: "Join a party", to: "join-party" },
  },
  {
    since: "1.12.0", cue: "hold", glyph: "⏯️",
    title: "Fewer freezes mid-film",
    what: "A film that stops because the connection went quiet for a moment picks up again by itself in a few seconds, where it was, instead of freezing for half a minute or starting over from the beginning.",
    how: "Nothing to do. On an iPhone, if the server is away for longer, the film waits where it is and offers Try again.",
    go: { label: "Open Movies", to: "#/movies" },
  },
  // ---- end of the watch-party round ----
  // ---- the reports round (2026-10-26): the same cards, the same words, on the TV ----
  {
    since: "1.10.0", cue: "smart", glyph: "🎞️",
    title: "Get another version",
    what: "A copy with burned-in subtitles, a bad picture, bad sound or the wrong language? Say what is wrong and pick another version: it downloads and takes the old copy's place, and your place, My List and ratings stay. The copy you have plays until the new one is in.",
    how: "On a film you own: Problem with this copy? under its buttons. For an episode, hold it and open its sources; in the player: ⚙ → Problem with this copy?",
    go: { label: "Open Movies", to: "#/movies" },
  },
  {
    since: "1.10.0", cue: "look", glyph: "🎬",
    title: "Cinema copies are never picked for you",
    what: "A film that is only out as a cinema recording says \"Not out in good quality yet\" instead of downloading it. Those copies are marked CAM or TS and asked about first, and nothing Aurora picks for you is ever one of them. Adding a film to My List no longer downloads it.",
    how: "Open a film that is still in cinemas: the line sits where Save & watch was, and its sources below carry the yellow mark.",
    go: { label: "Open Movies", to: "#/movies" },
  },
  {
    since: "1.10.0", cue: "hold", glyph: "🔎",
    title: "Search that doesn't give up",
    what: "When the catalogue is slow, search keeps the matches from your library on screen, says Still searching… and tries again by itself, so a film is no longer “not found” only because the answer came late. If the catalogue can't be reached, it says so, with Try again.",
    how: "Nothing to do. Aurora also stopped calling a good connection slow while it opens; it tells you only when a film has to start at a lower quality.",
    go: { label: "Open Search", to: "#/search" },
  },
  {
    webOnly: true, since: "1.10.0", cue: "tap", glyph: "📺",
    title: "AirPlay from an iPhone, fixed",
    what: "Sending a film from an iPhone to an Apple TV brings the picture along, not only the sound, and on a slow line the iPhone recovers where it is instead of dropping to a blurry copy or starting over.",
    how: "In the player press AirPlay and pick your Apple TV. Still only sound? Press No picture there? on the message the phone shows.",
    go: { label: "Go home", to: "#/" },
  },
  // ---- end of the reports round ----
  // ---- the TV round (2026-10-19/20): the same cards, the same words, on the TV ----
  {
    since: "1.9.0", cue: "smart", glyph: "🎞️",
    title: "The screen follows the film",
    what: "A film made at 24 frames a second plays at 24 on the TV, so slow pans glide instead of stuttering. The TV switches its refresh rate while the film plays and back when you leave.",
    how: "It happens in the Aurora TV app — a browser can't change your screen's refresh rate. To turn it off for you: Settings → More settings → On the TV → Match frame rate.",
    go: { label: "On the TV", to: "#/preferences" },
  },
  {
    since: "1.9.0", cue: "trailer", glyph: "🔊",
    title: "Dolby sound, as it is",
    what: "Films with Dolby or DTS sound go to your TV or soundbar as they are, in full surround, and most films now play straight from the file — the server makes fewer copies, so they start sooner.",
    how: "In the Aurora TV app, nothing to do; in a browser the sound stays stereo. For plain stereo on the TV too: Settings → More settings → On the TV → Surround sound.",
    go: { label: "On the TV", to: "#/preferences" },
  },
  {
    since: "1.9.0", cue: "look", glyph: "🌙",
    title: "Night mode and dialogue boost",
    what: "Night mode brings loud bursts down and quiet voices up, for late evenings; dialogue boost makes voices clearer over music and effects. Your choice follows you to every screen.",
    how: "In the player: ⚙ → Audio, or Settings → Sound. Not on iPhone, iPad or Safari — the switches are greyed there and the film plays its normal sound.",
    go: { label: "Sound settings", to: "#/preferences" },
  },
  {
    since: "1.9.0", cue: "subs", glyph: "💬",
    title: "Subtitles your way",
    what: "Choose the size, colour, background and position of subtitles once — the TV and every browser show them the same way.",
    how: "In the player: Subtitles → Subtitle style, with a live sample. Or Settings → Subtitles.",
    go: { label: "Subtitle settings", to: "#/preferences" },
  },
  {
    since: "1.9.0", cue: "tap", glyph: "📱",
    title: "Your phone is the remote",
    what: "Steer the TV from your phone — swipe to move, tap for OK, pause, scrub, subtitles and sound — and send any film to the TV with Play on TV, at the second you were at.",
    how: "Sign the TV in to your profile. On your phone: Remote in the menu, or Play on TV on a title. To name this device: Settings → More settings → Phone as a remote.",
    go: { label: "Open the remote", to: "#/remote" },
  },
  {
    since: "1.9.0", cue: "hold", glyph: "🎙️",
    title: "Search by voice",
    what: "Say a title instead of typing it, in Hebrew or English — \"Breaking Bad season two\" goes straight to the show.",
    how: "Press the microphone in the search field (Chrome, Edge and Safari). On the TV: Voice on Search, or the microphone button on the remote.",
    go: { label: "Open Search", to: "#/search" },
  },
  {
    since: "1.9.0", cue: "skip", glyph: "⚡",
    title: "Home opens at once",
    what: "Home appears straight away with what you saw last time, and fresh news slips in without moving the row you are looking at.",
    how: "Nothing to do.",
    go: { label: "Go home", to: "#/" },
  },
  {
    since: "1.9.0", cue: "smart", glyph: "🧈",
    title: "Smoother on the TV",
    what: "Holding a direction on the remote glides through shelves and grids at an even pace, the words on the cards are drawn sooner, and no card turns up late at the end of a row.",
    how: "In the Aurora TV app, nothing to do.",
    go: { label: "Go home", to: "#/" },
  },
  // ---- end of the TV round ----
  {
    since: "1.6.12", cue: "look", glyph: "🔍",
    title: "X-Ray",
    what: "Who is in it, who made it and what people thought — the cast with their characters and faces, ratings side by side, director, writers, awards. For a series it is about one episode at a time, guest stars included.",
    how: "Press X-Ray on any title's page, or the X-Ray button in the player — the film pauses and picks up again when you close it.",
    go: { label: "Open a title", to: "#/movies" },
  },
  {
    since: "1.6.20", cue: "smart", glyph: "📶",
    title: "Quality that follows your connection",
    what: "Aurora watches how fast the film is arriving. When the line falls behind it moves to 720p or 480p before the picture freezes, and back up when there is room again — the film keeps playing through the change.",
    how: "Nothing to do. A small \"Auto 720p\" in the corner tells you, with Revert on it. To choose yourself: the player's gear → Quality, or Settings → More settings → Internet → Internet use.",
    go: { label: "Internet use", to: "#/preferences" },
  },
  {
    since: "1.6.13", cue: "trailer", glyph: "✅",
    title: "Ready to watch",
    what: "When something you saved finishes downloading, Aurora tells you once, wherever you are in the app, with Play right on the message.",
    how: "For a notification while Aurora is in the background: Settings → More settings → Downloads → Tell me when it's ready.",
    go: { label: "My downloads", to: "#/downloads" },
  },
  {
    since: "1.6.13", cue: "hold", glyph: "🏠",
    title: "Popular in this house",
    what: "Search, before you type anything, shows what the household has been watching these last six weeks — minus what you have already finished.",
    how: "Open Search and look under your recent searches.",
    go: { label: "Open Search", to: "#/search" },
  },
  {
    since: "1.6.6", cue: "look", glyph: "🧭",
    title: "More like this, by feel",
    what: "The row under a title now looks for the same vibe — shared themes, tone and quality — not just whatever is popular in the genre.",
    how: "Hover a card in the row to see why it was picked: \"Same vibe: alien contact · scientist\".",
    go: { label: "Browse movies", to: "#/movies" },
  },
  {
    since: "1.6.6", cue: "smart", glyph: "⬇",
    title: "Smart downloads tidy up after you",
    what: "Two-thirds into an episode, the next one downloads to the server. Once you have finished an episode it fetched and started a later one, it is removed again.",
    how: "Never touches anything downloaded by hand, or an episode someone else is part-way through. Both switches are under Settings → More settings → Downloads.",
    go: { label: "My downloads", to: "#/downloads" },
  },
  {
    since: "1.6.0", cue: "trailer", glyph: "🎬",
    title: "Trailers on the billboard",
    what: "Let a title sit on the home hero for four seconds and its trailer plays, quietly, then the billboard moves on.",
    how: "Press Unmute above the dots for sound — that gives it 50 seconds. A dot, a swipe or scrolling ends it.",
    go: { label: "Go home", to: "#/" },
  },
  {
    since: "1.4.0", cue: "hold", glyph: "👆",
    title: "Hold a card to peek",
    what: "Hold any poster (or right-click it) and it opens as a sheet: what it is, how much is left, the synopsis.",
    how: "Play, Details and My List are right there. Back, the backdrop or ✕ puts you exactly where you were.",
    go: { label: "Try it on Movies", to: "#/movies" },
  },
  {
    since: "1.1.0", cue: "party", glyph: "👥",
    title: "Watch together",
    what: "A few devices, one title, in step. Play, pause and jumps happen for everyone.",
    how: "In the player press 👥 → Start a party, and share the four-letter code. Others join from the profile menu. Up next carries the whole room along.",
    go: { label: "Join a party", to: "join-party" },
  },
  {
    since: "1.3.0", cue: "skip", glyph: "⏭",
    title: "Skip intro, Up next — detected",
    what: "Aurora listens to every episode and finds the theme and the credits by itself, so the buttons appear at the right moment.",
    how: "Nothing to set up — the Skip intro button appears by itself while the theme plays.",
    go: { label: "Open Shows", to: "#/shows" },
  },
  {
    since: "1.4.0", cue: "subs", glyph: "💬",
    title: "Subtitles that find themselves",
    what: "Pick a language once and it follows your profile everywhere. A title you own that lacks it gets one fetched and switched on.",
    how: "Settings → Subtitles → Subtitle language.",
    go: { label: "Set a language", to: "#/preferences" },
  },
  {
    since: "1.1.0", cue: "offline", glyph: "📱",
    title: "Save a title for the road",
    what: "Keep a phone-playable copy inside Aurora on this device. It plays with no server in reach.",
    how: "On an https address, press 📱 on any title you own. Your copies live under Saved — Skip intro, Up next and X-Ray come along with them.",
    go: { label: "Saved on this device", to: "#/saved" },
  },
  {
    since: "1.4.0", cue: "tap", glyph: "👉",
    title: "Phone gestures",
    what: "Double-tap the left or right of the picture to skip ten seconds, with a ripple where your finger landed.",
    how: "Dragging the scrubber ticks under your finger where the intro ends and the credits start.",
    go: null,
  },
  {
    since: "1.5.0", cue: "report", glyph: "🛠️",
    title: "Report a problem",
    what: "A few words is enough. Where you were, what was playing and the last errors this page saw come along by themselves.",
    how: "Profile menu → Report a problem, or the player's gear menu → Help.",
    go: { label: "Report something", to: "report" },
  },
];

const cmpVersion = (a, b) => {
  const pa = String(a).split(".").map(Number), pb = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
};

const NEW_SEEN_KEY = "aurora-new-seen";

export const renderWhatsNew = async (root) => {
  const screen = el("div", { class: "screen whatsnew" });
  root.append(screen);

  let version = null;
  try { version = (await api.version()).version || null; } catch {}
  const isNew = (f) => cmpVersion(f.since, NEW_FROM) >= 0;
  // "Dolby Vision, Atmos, DTS [badges New]": the last word and the badge in one unbreakable piece
  const titleWithNew = (title) => {
    const cut = title.lastIndexOf(" ");
    return [title.slice(0, cut + 1), el("span", { class: "wn-tail" }, title.slice(cut + 1), " ", el("span", { class: "wn-ribbon" }, "New"))];
  };
  if (version) ls.set(NEW_SEEN_KEY, version);
  document.getElementById("nav-new")?.classList.remove("has-new");

  const act = (f) => {
    if (!f.go) return null;
    const onclick = () => {
      if (f.go.to === "join-party") return document.dispatchEvent(new CustomEvent("aurora-join-party"));
      if (f.go.to === "report") return showReportSheet();
      navigate(f.go.to);
    };
    return el("button", { "data-ui": "whatsnew.go", class: "btn small focusable wn-go", onclick }, f.go.label);
  };

  const card = (f, i) =>
    el("article", { class: `wn-card${isNew(f) ? " is-new" : ""}`, style: { "--i": i } },
      el("div", { class: `wn-cue cue-${f.cue}` }, el("span", { class: "wn-glyph" }, f.glyph), el("i"), el("i"), el("i")),
      el("div", { class: "wn-body" },
        el("div", { class: "wn-head" },
          // the "New" badge rides on the title's last word: the two never part
          // at a line's end, so the badge sits in the same place on every card
          el("h2", { class: "wn-title" }, ...(isNew(f) ? titleWithNew(f.title) : [f.title]))),
        el("p", { class: "wn-what" }, f.what),
        el("p", { class: "wn-how" }, el("b", {}, "How "), f.how),
        act(f)));

  screen.append(
    el("div", { class: "wn-hero" },
      el("div", { class: "wn-kicker" }, version ? `Aurora ${version}` : "Aurora"),
      el("h1", { class: "wn-h1" }, "New in Aurora"),
      el("p", { class: "wn-sub" }, `Hi ${state.profile ? state.profile.name : "there"} — here's what you can do now, and how. The full changelog lives under Settings.`)),
    el("div", { class: "wn-grid" }, FEATURES.map(card)),
    el("div", { class: "wn-foot" },
      el("button", { class: "btn focusable", onclick: () => navigate("#/preferences"), html: "<span>Full changelog</span>" }),
      el("button", { class: "btn btn-primary focusable", onclick: () => navigate("#/"), html: "<span>Back to browsing</span>" })),
  );
};

// The nav's dot: on until this version's page has been seen.
export const paintNewDot = async () => {
  const nav = document.getElementById("nav-new");
  if (!nav) return;
  try {
    const { version } = await api.version();
    nav.classList.toggle("has-new", !!version && ls.get(NEW_SEEN_KEY) !== version);
  } catch {}
};
