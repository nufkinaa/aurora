# Aurora for iPhone and iPad: the plan

A native Swift app that plays what is on your own Aurora server. You type the server's address, sign in, and watch. Like Plex or Jellyfin, the app comes empty: no server address, no movies, no account inside it.

Read with it: [API.md](API.md) (what to ask the server, with the traps) and [IPHONE-CHECK.md](IPHONE-CHECK.md) (the website on an iPhone, a separate job).

## 1. What it does, and what it never does

**1.0**

- Connect: type an address, or open an invite link or QR code from the server's own page. Several servers can be kept.
- Sign in with username and password, or with a code approved on a device that is already signed in.
- Home, Browse, Search, My List, title pages, seasons and episodes, Continue Watching.
- A player with everything a phone should have: Picture in Picture, AirPlay, lock screen, headphones, subtitles, sound tracks, Skip intro, next episode.
- Copies on the device, made by the person's own server, for watching without a line.
- Profiles, characters, Children mode, watch history, settings.
- iPhone and iPad, upright and on the side.

**Later (1.1 and on):** play on the TV and remote control, widgets, Siri and Spotlight, calendar, X-Ray, Watch together, Pick together, recommendations between people (these carry people's own words, so they need Report and Block first: rule 1.2).

**Never in this app.** It plays the library, and nothing else:

- no search for sources, no torrents, no "download to the server", no "get another version", no titles that are not on the server;
- no trailers taken from Apple's or YouTube's own players (a later version may open a trailer in YouTube's app or official player);
- no accounts made in the app, nothing sold, no ads, no tracking, no outside analytics;
- no hidden switch, and nothing a server can turn on later. If a feature is in the app, it is visible and it is in the review notes.

This is a rule about the code, not about the words on the screen: there is no code in the app for any of it. The app also drops every card from the server that has no file in the library (API.md, "Only what is here").

## 2. Apple's review

Rules as of 16 October 2026. Nobody can promise an approval; this is how every known reason to refuse is taken away.

| Rule | What it asks | What we do |
|---|---|---|
| 2.1 | A way in for the reviewer, with a server that is up | A demo server with openly licensed movies only (the Blender Foundation's, CC BY), and its own reviewer account. Never a real household's server |
| 2.3.1, 2.5.19 | Nothing hidden, dormant or undocumented | Section 1. Every feature is listed in the notes |
| 4.2, 4.2.3 | More than a website; works by itself | All native. The first screen says what is needed (an Aurora server) and offers "What is this?" |
| 4.3 | No near copies, one app | One bundle id |
| 4.8 | Another sign-in beside Google or Facebook | No Google button in the app. Username and password, or a code |
| 5.1.1(i) | A privacy policy, in the store and in the app | A public page, and Settings, Privacy |
| 5.1.1(v) | Accounts made in the app can be deleted in it | None are made in the app. "Your account lives on this server; its owner can delete it" with Sign out and Remove this server |
| 5.1.2(i) | Consent before personal data goes to somebody else's AI | No AI in the app |
| 5.2.1, 5.2.5 | No foreign names, no copy of Apple's look | Our own name, icon and characters. System symbols only as Apple allows. Store pictures show the open movies only |
| 5.2.3 | No saving or streaming from third parties without the right to | Only the person's own server. Copies on the device come from that server, as in Plex |
| 2.5.4 | Background modes only for their purpose | `audio` for playing on (PiP, AirPlay, lock screen); background URLSession for copies |
| 2.5.1 | Public APIs only | Nothing private, no undocumented key. `AVURLAssetHTTPHeaderFieldsKey` is undocumented: do not use it (API.md shows the way without) |
| 1.3, 2.3.8 | "For kids" only in the Kids category | Not in that category. Called "Children mode" inside, not mentioned in the store's title or subtitle |
| 2.3.6 | An honest age rating | Unrestricted content of the user's own: answer so, whatever rating that gives |

**The review notes tell the whole truth.** Draft, to be adjusted to what is built:

> This is a player for Aurora, a media server that people run on their own computer. The app contains no media and no server address. On the first screen, enter the demo address and account below; that server holds three openly licensed films by the Blender Foundation. The app shows and plays what is in the library of the server it is connected to, and can keep a copy made by that server on the device. It cannot search for, add or fetch media from anywhere else. The server is separate open source software with its own website and features, which the app does not include or link to. Accounts are made by the server's owner, not in the app. Local network access is used to reach a server at home. Background audio is used for Picture in Picture and AirPlay.

If a reviewer asks about the server, the answer is the plain truth.

**Technical musts**

- Built with Xcode 27 and the iOS 27 SDK (required from April 2027). Runs on iOS 17 and later.
- `ITSAppUsesNonExemptEncryption = NO` (only the system's HTTPS).
- `PrivacyInfo.xcprivacy` with the required reasons really used (UserDefaults, file dates, free space). No tracking.
- `NSLocalNetworkUsageDescription`: "Aurora connects to your server at home." Asked only when the address is a local one, after the person pressed Connect.
- App Transport Security: `NSAllowsLocalNetworking` only. A server on the internet needs https; plain http there is refused with one sentence that says why. Prove early that `http://192.168.x.x:4000` works for both URLSession and AVPlayer on 17.5, 26 and 27 with this key alone. If it does not, bring the finding before widening anything.
- Dynamic Type, VoiceOver, Reduce Motion, Increase Contrast, right-to-left text: from the first screen on, not at the end.

## 3. How it is built

- **Swift 6 with strict concurrency, SwiftUI, AVFoundation. No package from anybody else.** Nothing to download, nothing to go stale, nothing to explain to Apple. UIKit where it is measurably better (the player's layer; a row that will not scroll cleanly).
- **One Xcode project** `ios/Aurora.xcodeproj` with folders that follow the disk (synchronized groups), so files are added without touching the project. Bundle id, team and version live in `ios/Config/*.xcconfig`; the team id goes in `Local.xcconfig`, which git ignores.
- **Local Swift packages**, so most of it is tested on the Mac in seconds with `swift test`, without a simulator:

| Package | Holds |
|---|---|
| `AuroraKit` | addresses, sign-in, the API client, models, cache, saved places, live updates, copies. No UI |
| `AuroraPlayer` | choosing the stream, the AVPlayer engine, recovery, subtitles, Now Playing |
| `AuroraUI` | colours, type, glass, cards, rows, characters, sheets |
| `App` | screens and navigation only |

- **One owner per thing.** `ServerSession` (an actor: address, sign-in, profile), `API` (an actor), `Library` (what is known, observable), `Places` (what was watched and how far), `Copies`, `Playback`. Views read; they never fetch by themselves.
- **Every answer has three states on screen:** what is kept, what is fresh, and what went wrong in one plain sentence with one way on. No spinner where something kept can be shown.
- **Secrets** (the session) in the Keychain, `AfterFirstUnlockThisDeviceOnly`, one entry per server. Never in UserDefaults, never in a log.

### Fast from the first day

These are built in from the start, not added later:

1. **Home is on screen from the last answer** before anything is asked; the new answer is merged in place. Nothing under the finger may move: a new row goes in only above or below what is on screen, or on the next visit.
2. **Conditional requests** (`ETag`, 304), one flight per address, stale while revalidate, HTTP/2 kept open, and a connection warmed at launch.
3. **Pictures** are asked for at the size they are drawn (the server's width ladder), decoded off the main thread to that size (`CGImageSourceCreateThumbnailAtIndex`), kept in memory by cost and on disk. Asked ahead for the next row and the next cards; cancelled when they leave.
4. **A title page opens with what the card already knows**, in the same frame, with the picture growing out of the card. The rest fills in without moving anything.
5. **Playing begins before the press ends:** the title page fetches the item, the link and the playlist; finger down on Play makes the player item.
6. **Lazy rows**, stable ids, small views, no work in `body`. 120 Hz allowed (`CADisableMinimumFrameDurationOnPhone`).
7. Decoding JSON off the main thread; nothing over 8 ms on it while a list moves.

### Never flimsy

- Every request has a time limit and says what happened. Reads are tried again (0.5 s, 1.5 s, 4 s) and only while the person is still there; writes go into a small queue on disk and arrive later, in order, with the time they were made.
- A place in a movie is saved every 10 seconds, on pause, on leaving, on going to the background and before the system ends the app. The newest one wins, also from another device.
- The server restarts, the Wi-Fi changes, the phone sleeps: the app goes on where it was, without a message, unless it lasts longer than 8 seconds.
- A session that ended leads to sign-in, and after it back to the very page.
- One bad card never empties a page: models decode leniently, item by item, and count what they dropped.
- Killed at any moment, it opens again where it was.

## 4. The look

Aurora's own: a night sky, a planet's edge, and one light that says how far you are. Not a copy of Apple's TV app or of anybody else, and also not a website in a frame: tabs, sheets, menus, swipes back and the share sheet are the system's, because that is what a hand on an iPhone knows.

- Colours, radii and times: `public/css/n/tokens.css` and `tv-native/src/phone/theme.ts`. Copy the values, not new ones by eye. Always dark.
- Type: the same family as the website (`public/fonts`, open licence beside it) if it scales well with Dynamic Type, else the system's. Try both and show both.
- The track of light (green just begun, violet nearly done) on every card, the player's time line and the copies' progress.
- **Glass is clear, never grey**: iOS 26 and later use the system's own clear glass; before that, our recipe (blur, more colour, a little darker, light on the upper edge). No fade or box behind buttons. No pill inside a pill.
- The tab bar: Home, Browse, My List, Downloads, You. Search has its own place in it on iOS 26 and later, else a button at the top of Home and Browse.
- The hero on Home is a suggestion, never what is in Continue Watching.
- Characters come from the server (`/api/profiles`, pictures by address) in all three styles, chosen by mood.
- Haptics: light on a hold, on the end of the time line and on a switch. Nowhere else.
- Words: short and plain. "Movie" and "show". One name for one thing. Look at how the website says it and use the same words.

**A picture before a build.** Gate A below: nothing beyond the first four screens is built until their pictures were seen.

## 5. The player

The heart of the app. Our own controls over an `AVPlayerLayer`; the system does the playing, PiP, AirPlay, lock screen and headphones.

- **On screen:** Play, 10 seconds back and on, the time line with preview pictures, subtitles and sound, episodes, AirPlay, PiP, close. Lock. Everything within a thumb's reach.
- **Hands:** tap shows and hides; double tap at a side skips 10 s, more taps add up; drag on the line with a slower mode when the finger moves away; pinch fills the screen; swipe down closes. Holding speeds up to 2x while held.
- **Resume** begins at the place, not at the start with a jump. The first picture seen is the right one.
- **Skip intro, Skip recap, the next episode** at the credits (API.md), "Still watching?" after three episodes nobody touched.
- **Subtitles** are drawn by us on the phone (own style, delay, Hebrew right to left) and by the system in PiP and over AirPlay, from the same track. The change between the two must not be noticed.
- **Best quality is never lowered by itself.** With "Automatic" the app may start lower on a line it has measured as too slow, and says so in the menu. With "Best" it never does; it waits instead.
- **Sound is never sacrificed.** 5.1 is asked for when the route takes it (`AVAudioSession` output channels, spatial headphones).
- **Interruptions:** a call, an alarm, headphones pulled out, another app's sound: pause and come back as iOS expects.
- **Recovery, in this order:** wait (up to 4 s, small light), ask for the same thing at the same place, a new link, the next way of playing (API.md, "How a movie plays"), then one sentence with Try again. Every step is counted and sent to the person's own server as a play mark, so a bad start can be found later.
- The engine is a state machine in `AuroraPlayer` with the clock and AVPlayer behind protocols, so every path above is a unit test.

## 6. Numbers it has to meet

Measured with `XCTest` metrics and signposts, in Release builds. The simulator only shows better or worse; the real numbers come from a real iPhone.

| What | On an iPhone from 2021 or later |
|---|---|
| Open the app to Home with pictures (opened before) | under 0.8 s |
| Tap a poster to its page | the next frame; everything there under 0.3 s at home |
| Play to first picture, file as it is or repackaged | under 1.0 s at home, under 2.0 s at 50 Mbit/s and 40 ms |
| Play to first picture, converted | under 3.5 s |
| Skip 10 s inside what is loaded | under 0.15 s |
| Jump anywhere | under 1.2 s |
| Scrolling Home and Browse | under 5 ms of hitches per second |
| Memory while browsing | under 200 MB |
| Size of the app | under 20 MB |

A change that makes one of them worse by more than 10 % is not done.

## 7. Tests

- `swift test` for the packages: models against real answers of the test server, the choice of stream, the recovery, the queue of places, addresses typed in every odd way.
- **A pretend server inside the tests** (`URLProtocol`) that is slow, cuts lines, restarts, answers 401, 404, 500, 503, half a JSON and a very old version.
- **UI tests** against the private test server (`node scripts/ui-test-server.js`): connect, sign in, find, play, resume, next episode, copy and play without a line, sign out. On a small iPhone with iOS 17.5, a middle one with 26, a large one with 27, and an iPad.
- **The robot:** opens every page, presses everything, turns the phone, makes the text largest, and fails on a control under 44 points, cut-off words or a crash.
- Leaks after opening and closing the player 20 times. Thread Sanitizer once per milestone.
- Look at every picture that is taken, also for what was not being looked for.

## 8. Milestones

Each ends with: everything green, the numbers, the pictures, a commit and a push to the branch `ios-app`, and a short report.

| | Milestone | Done when |
|---|---|---|
| M0 | Ground | The project builds for simulator and device from the command line; packages, tests, xcconfigs, privacy manifest, icon from `docs/brand`; an empty app opens |
| M1 | Connect and sign in | `AuroraKit` with the pretend server; address, invite link, code, password; http on the local network proven; wrong address, old server, server down, wrong password each say one right sentence |
| **Gate A** | **Pictures** | Connect, Home, a title page and the player, on an iPhone and an iPad, real data of the test server. **The owner looks before M2 goes on** |
| M2 | Look and find | Home, Browse, Search, title page, seasons, My List, profiles. Budgets for opening and scrolling met |
| M3 | Play | Section 5, whole. All recovery paths tested. PiP and lock screen work |
| M4 | Copies on the device | Background, resumed after a restart of phone and server, plays with no line, places sent later |
| M5 | You and Children mode | History, settings, devices, faces by mood, subtitle look, privacy, about |
| M6 | iPad, access, languages | Side by side windows, keyboard and trackpad, VoiceOver walk-through, largest text, right to left |
| **Gate B** | **A real iPhone** | Installed from Xcode with a development signature; AirPlay, HDR, sound, calls, heat and battery, real numbers of section 6 |
| M7 | The store | Archive, `.ipa`, demo server, texts, pictures, notes. TestFlight first |

A signed `.ipa` comes from `xcodebuild archive` and `-exportArchive`. Up to Gate B a development build is enough. Making certificates, uploading and pressing Submit are the owner's to do or to say yes to, each time.

## 9. How we work

- Branch `ios-app`; the app lives in `ios/`. Do not touch `src/`, `public/` or `tv-native/` there: what the server needs is written down in API.md and built in a branch of its own.
- The repository is public. No name, address, account, team id, token, device id or private path in code, tests, pictures, commits or messages. Pictures only of the test library's made-up titles.
- No download of anything (tool, package, runtime, font, test movie) without the owner's yes, with its name, source and size.
- Small commits that say what changed for the person. A finished, tested step is pushed.
- A failing test is mended, not skipped. What was not tried is said so.
- Question a design that is already there when there is a better one, and show a picture of it.
