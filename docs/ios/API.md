# What the app asks the server

The Android phone app is the working example. Shapes: the types at the top of `tv-native/src/api.ts`. Every call with its reasons: `export const api` in the same file. Words and rules for the player: `tv-native/src/playerRules.ts`. Read those before inventing anything. This page is what is different or easy to get wrong on an iPhone.

## Only what is here

Aurora's website also offers titles that are not on the server. The app never does.

- Send `X-Aurora-App: ios` with every request. A server that knows the app answers with library titles only and refuses the rest (`src/`, being built in a branch of its own; see "What the server still needs").
- **The app filters as well**, always, because a server may be older: a card stays only if it has a library file. `source == "stream"`, `away == true`, an id beginning with `torrent|`, or an `imdbId` with neither a library `id` nor `inLibrary` is dropped while decoding. A row left with nothing is dropped too.
- **These may not appear anywhere in the app's code:** `/api/torrents/*`, `/stream/torrent/*`, `/api/downloads*`, `/api/replace/*`, `/api/trailer*`, `/api/ai/*`, `/api/offline/wish-options`, `*/offline-wishes*`, `/api/catalog*`, `/api/discover/*`, `/api/admin/*`. A test reads the source and fails on any of them.

## The address

- What people type: `movies.example.com`, `192.168.1.20:4000`, `http://nas.local:4000/`, with spaces, with a capital first letter. No scheme: a local name or address tries `http` first, any other tries `https` only. The port is 4000 for a local address without one.
- `GET /api/ping` → `{ok:true, name:"aurora", authMode}`. `name` tells an Aurora server from anything else. 6 s limit.
- `GET /api/server-info` → `authMode`, `adminName`.
- Invite link: `aurora://connect?url=<address>`. It fills in the address and shows it; the person presses Connect. Nothing connects by itself.

## Signing in

| | |
|---|---|
| Password | `POST /api/auth/login {username, password}` → `{user, profile, profileToken, session, mustReset}`. Keep `session` and `profileToken` |
| Code | `POST /api/auth/device/start` → `{code, secret, expiresIn, linkPath}`; show the code and a QR of address + `linkPath`; `POST /api/auth/device/poll {code, secret}` about every 3 s until it brings the same answer as a login; 410 = expired |
| Still valid? | `GET /api/me` at launch, behind the kept Home. `user: null` = signed out; `passwordResetRequired` = a new password first |
| Sign out | `POST /api/auth/logout`, then forget the session, the caches and the copies' keys of that person |

- Headers from then on: `X-Session: <session>`, `X-Profile: <profile id>`, `X-Profile-Token: <profileToken>`, `X-Aurora-App: ios`, `X-Aurora-Viewer: <random per launch>`.
- **No cookies.** The server also sets one. Use a `URLSession` with `httpShouldSetCookies = false` and no cookie storage: an old cookie beside a new session has caused "no pictures" before.
- A session lasts 90 days from its last use.
- `authMode` is `open`, `transition` or `closed`. In `closed` every answer needs the session. In the other two, people pick a face (`GET /api/profiles`); one with a password is opened with `POST /api/profiles/:id/unlock {password}` → `token`, sometimes `session`.
- 401 with `signinRequired` = to sign-in, and back here after. 429 = say the server's own words, do not try again by yourself. An error's text for people is in `error`.
- Children mode: the server filters everything and answers 403 with `kids: true`. The header `X-Aurora-Kids` says for whom an answer was filtered; **a kept Home of a grown-up must never be shown to a child**: keep it per profile and per that header. Leaving Children mode asks for the passcode (`childMode…` calls).

## Reading

| Page | Call |
|---|---|
| Home | `GET /api/home?profile=<id>&slim=1`, with `If-None-Match`. The row `continue` is taken exactly as sent; others are merged in place (`tv-native/src/homeMerge.ts`) |
| Browse | `GET /api/library?slim=1&type=movie` or `type=show` |
| Title | `GET /api/item/<id>?profile=<id>&caps=<id>`. A show has `seasons[].number` and `episodes[]`; a movie or episode has the file's facts, `subtitles`, `audioTracks`, `play` |
| History | `GET /api/profiles/<id>/state` (places), `/watch-history` |
| My List | `GET /api/profiles/<id>/watchlist?slim=1`; add or take off with `POST …/watchlist {itemId, add}`. Adding never downloads anything |
| Search | `GET /api/search?v=2&q=…&profile=…`. Ask while typing, cancel the one before; do not send `wait=1` (that is for titles that are not here) |
| Next episode | `GET /api/next-episode?id=<id>` |
| Skip | `GET /api/intro/auto/<id>` → `recap`, `intro`, `credits`; it may still be looking: `AUTO_ASK_MS` in playerRules.ts |
| Preview pictures | `GET /api/scrub/<id>`, sheets at `/img/scrub/<id>/<n>` |

- An episode in Continue Watching has no `type`. `showId` + `season` + `episode` say what it is.
- Places are objects (`position`, `duration`), never a fraction. Over 95 % is finished.
- **Pictures:** `/img/<id>?w=<px>`, with px from 256, 360, 480, 640, 800, 960, 1280, 1600, 1920, rounded up. Pictures on other hosts go through `/img/ext?u=<address>&w=<px>`; the list of hosts is in api.ts (`artPath`). The app itself speaks to no host but the server. WebP is fine from iOS 14 on.

## How a movie plays

Tell the server what the device plays, once per launch: `POST /api/caps` → `{id}`, sent as `caps=<id>` when a title is read. Until the server knows `client: "ios"`, send `client: "web"`: containers `mp4` and `mov` with `h264`, `hevc` (and `av1` where `VTIsHardwareDecodeSupported` says so); sound `aac, ac3, eac3, mp3, alac, flac`. Never say MKV.

The answer's `play.mode` is `direct`, `remux` or `transcode`. The order of ways, first one that works:

1. `direct` → `/stream/video/<id>` (the file as it is, with ranges).
2. `prepared` is there → its `url` (made overnight, plays as a file).
3. `remux` → `/stream/transcode/<id>/jit/index.m3u8?seg=fmp4&vtag=hvc1` (picture copied; `vtag` only for HEVC). Also when a `direct` file fails.
4. `transcode` → `/stream/transcode/<id>/jit/index.m3u8?v=h264&seg=fmp4` (`h264-720`, `h264-480` for a lower one).
5. No usable index (404 from 3 and 4) → `/stream/transcode/<id>/<second>/index.m3u8?…`: begins at that second, so its clock starts at 0 there.

- `&a=<n>` another sound track. `&snd=mc` the movie's own 5.1, when the route has more than two channels.
- **Resume:** `&start=<second>&until=<now + 300, in seconds>` on `jit/index.m3u8` puts the start into the playlist. Without it the player begins at 0 and jumps: 3.9 s instead of 0.9 s. For a file, seek before play.
- 503 with `Retry-After` = the server is converting for others. Wait that long; say so after 8 s.
- On leaving or on the next episode: `POST /stream/transcode/<id>/jit/bye`. It frees the server's encoder.

**Playing without headers.** `AVPlayer` sends none of ours, and the key that makes it is not public. The way, on every kind of server:

`POST /api/airplay/link {path: "/stream/…"}` → `{url: "/air/<token>/stream/…", expiresAt, needed, origin?}`

- That address carries its own permission, for this one title, for hours. Play it from the start, always: then PiP, the background and an Apple TV need no change of address in the middle.
- A server restart ends every link. A 401, 403 or 404 on an address that worked → a new link, the same place, without a word. Also get a new one before `expiresAt`.
- `origin` is there when the app speaks to `localhost` (simulator): use it for AirPlay only.
- The bye goes to the plain address, with our headers and `{link: "/air/…"}` as body (see the route).

**Subtitles.** `item.subtitles[]`: `url` gives WebVTT. In the app they are drawn by us. For PiP and an Apple TV there is a master playlist with all of them inside: `/stream/airplay/<id>/master.m3u8?seg=fmp4&vtag=hvc1&s=<key>` (key = last part of the subtitle's address, the one that is on). Play that master from the start whenever the title has subtitles and is not `direct`, with the system's subtitle track off while ours is drawn, and swap when PiP or AirPlay begins and ends. For a `direct` file, change to the master at that moment and measure the gap.
Choosing one: the person's language, not `forced`, `star` first (`lang.ts bestTrackIndex`). Hebrew is right to left, also with a dot at the end of the line.

## Writing

- `POST /api/profiles/<id>/progress {itemId, position, duration}`. Sent late: with `at` (when it was reached) and `sentAt` (this device's clock now); the server drops what is older than it knows.
- `POST /api/presence/bye`, `POST /api/play-mark/<id> {name, ms, …}`: names `start-up` (with `steps`), `stall`, `error` as in the website (`public/js/startline.js`). At most a handful per play. They go to the person's own server and nowhere else.

## Live

WebSocket at the server's address (`ws://` or `wss://`, no path), with the header `X-Session`. First message: `{type:"hello", profile, profileId, hb:<seconds>, visible}` plus what the device is; then something at least every `hb` seconds. `library_updated` and `home_moved` = read Home again quietly. `watch_history_update` = places changed on another device. `password_reset_required` = to that page. Reconnect after 1, 2, 5, 10, 30 s with some chance in it, at once when the app comes to the front or the network changes. In the background: closed, except while something plays.

## Copies on the device

`GET /api/offline/options/<id>?q=original&hevc=1&caps=<id>` (sizes, sounds, `age`) → `POST /api/offline/prepare/<id>?q=…` → `GET /api/offline/status/<id>?q=…` until ready → `url` (`/offline/file/<id>?q=…`, with ranges and an ETag). A background `URLSession` fetches it with our headers. Keep the title's facts, picture, subtitles and `age` with it, in Application Support, not backed up. The bye is `POST /api/offline/cancel/<id>`.

## What the server still needs

Built on the server's side in a branch `srv-ios`; the app works without them, a little worse:

1. `X-Aurora-App: ios`: library titles only, the other routes refused, "iPhone" or "iPad" in the list of devices.
2. `client: "ios"` in `/api/caps`, judged as AVPlayer plays (HDR10, HLG, Dolby Vision 5 and 8, Dolby sound).
3. `start` and `until` in the AirPlay master.
4. `app: 1` in `/api/ping`: which version of this page the server speaks, so that an old one can be told from a broken one.
5. A page with the invite link and its QR code.

Anything else that is missing or odd: write it down with the request and the answer, and send it over. Do not work around it in the app.
