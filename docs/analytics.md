# Aurora's usage stats — the contract

What the website, the TV app and the phone app tell the server about how they are used and what goes wrong on them; what is never told; how long it is kept; how a person switches it off; and how to add to it. The lists themselves (timings, error kinds, controls) are code: `src/lib/tel/vocab.js` and `src/lib/tel/controls-vocab.js`; `test/tel-contract.test.js` checks that the clients only use what is on them.

Everything here goes to **this household's own server** and nowhere else. It is read on the admin page: **Activity** (who watched what, when, on what), **Activity → How well it plays** (starts, errors on devices) and **Activity → What people use** (controls).

## The switch

One switch per person: **Settings → More settings → Privacy → "Usage stats to improve Aurora"** on the website, stored on the profile as `prefs.usageStats` (`false` = off; absent = on). The TV app also has a per-box switch under Settings → Privacy. It is enforced in three places:

| Where | What it does |
|---|---|
| The website (`public/js/usage.js`) | `enabled()` reads the profile's `prefs.usageStats`. Off: nothing is queued, and what was held is forgotten. No profile yet: reports are held (bounded) until one is chosen, never sent without one. |
| The TV app (`tv-native/src/usage.ts`) | **Both** the box's own switch **and** the profile's `prefs.usageStats` (read from the server each time a profile is entered) must say yes. Until the profile's choice has been read, events are held, not sent. |
| The server (`src/routes/usage.js` → `src/lib/tel/index.js` `verdict`) | Every batch names its profile. The server looks the profile up **itself**: switched off, or a profile it does not know → the whole batch is dropped, whatever the client believed, and the answer carries the header `X-Usage: off`. On that header both clients stop sending for that profile. While sign-in is required, the signed-in person's switch counts too. |

So a person who switches usage stats off on their phone has switched them off on every TV, and a client that ignores the switch (an old build, a bug) still contributes nothing.

One deliberate exception to "a session is required": while the server requires sign-in, `POST /api/usage` is reachable **without** a session — and then only the batch's *error reports* are kept, and only for a profile that exists and has the switch on. A device the sign-in wall is refusing is exactly the one worth hearing from (every TV picture answering 401 was invisible for two releases for this reason).

## Never collected

- **Titles** — not what was played, opened, searched for, downloaded, added to a list. `detail.play` says a Play button was pressed on a title page; it never says which title.
- **Search text**, or anything else a person typed.
- **Names** — profile names, people's names, device names a person chose.
- **Ids** — library ids, IMDb ids, session ids, tokens, cookies, passwords, PINs.
- **Addresses** — full URLs, host names, IP addresses. A request is reported by its *shape*: `GET /img/:id?w=256 → 401`.
- **File paths.**
- **The profile** — the batch carries a profile id so the server can check the switch; it is used for the "active profiles per day" count of the usage events and is **not** stored with error reports, timings or control counts.
- **A device fingerprint** — the website sends its browser family and major version and the system's family (`chrome 141`, `android`); the TV its model and Android level. The "install id" is a random number made on the device, tied to nothing, hashed again with a server-side salt and cut to six characters before it is stored — enough to count "three different devices", useless for anything else.

How this is held, in order:

1. **No call site hands telemetry a title, a name or typed text** (the contract test reads every reporting call in both clients).
2. **Fixed vocabularies**: a control id, a timing name, an error kind, a screen pattern, a context key or an input that is not on the lists below is dropped by the server. Screen patterns allow no digits and no capitals, so an id cannot be one.
3. **The clients reduce every message before it leaves** (`telemetry-core.js` / `telemetryCore.ts` `normMessage`): first line only; URLs, e-mail addresses, IPs, paths, hex strings, long ids, IMDb ids, episode tags, numbers, quoted phrases and all non-Latin text are replaced by placeholders. `console.error("…", thing)` keeps only its first argument when it is a string, and the name and message of an `Error`; every other argument becomes `<object>` / `<string>`.
4. **The server does it again** (`src/lib/tel/scrub.js`) — a server must never trust a client to have removed a secret — and additionally replaces any **title in this library** and any **profile name** it finds with `<title>` / `<name>`. A string that still trips a detector is stored as `<scrubbed>`.

## What is sent

One `POST /api/usage` per batch, at most every 20 seconds while there is something to send, never while someone is moving about (2.5 s without input on the site, 3 s without a key on the TV) and never while a play is starting; when the page or app goes to the background it is sent at once.

```jsonc
{
  "profile": "…", "sid": "a1b2c3d4",             // whose switch to check · this tab / this run
  "device": "tv", "look": "tv",                  // phone | tablet | desktop | tv · glass | legacy | tv
  "iid": "9f3c…", "app": "tv", "v": "5.1.31",    // random install id · web | tv · app version
  "model": "Xiaomi MiTV-MSSP3", "os": "android 30", // web: "chrome 141", "android"
  "net": "ok", "auth": "closed",                 // slow | ok | fast · open | transition | closed (the sign-in mode the client saw)
  "flags": ["lite", "lowram"],                   // ≤ 6: look:glass, installed, sw, lite, lowram, impl:…, exp:…
  "events": [ { "n": "route", "t": 1760000000000, "p": { "r": "/movie/:id", "ms": 412 } } ],
  "tel": {
    "s": 1,                                      // this session's first batch
    "e": [ { "k": "img", "l": "error", "m": "/img/:id?w=256", "n": 37, "t0": …, "t1": …, "r": "tv:home", "c": { "status": 401 } } ],
    "t": [ ["play_first_frame", 2100, "direct"], ["nav_paint", 420, "tv:detail"] ],
    "u": [ ["tv:detail", "detail.play", "remote", 2, 1] ]   // screen, control, input, presses, first-time-this-session
  }
}
```

### Usage events (`events`)

| `n` | Fields | Meaning |
|---|---|---|
| `route` | `r` pattern, `ms` | a screen was shown; `ms` = navigation start → content painted on both clients (the same measurement as `nav_paint`; absent on the TV for a return to a mounted screen) |
| `feat` | `f` name, sometimes `hits`, `s`, `st`, `w` | a feature was used (`peek`, `skip_intro`, `quality_720` …) |
| `nav` | `to` | a nav tab was tapped (website) |
| `play` | `kind`, `path`, `ms` | a play reached its first frame |
| `error` | `m` | the reduced first line of an uncaught error (5 per run) — superseded by the reports below, kept for the Analytics tab |
| `net` | `tier`, `src`, `kbps`, `rtt` | the connection as the app measured it |
| `perf` | `screen`, frame numbers, the box | the TV's frame monitor |
| `app` | `v` | the TV app was opened |

100 events a batch, names `^[a-z][a-z0-9_]{0,31}$`, 10 props each, strings cut at 120.

### Error and warning reports (`tel.e`)

One entry per **kind of thing that went wrong**, with a count — forty failed pictures are one entry that says 40.

| Field | Meaning |
|---|---|
| `k` | the kind: `js` uncaught error · `promise` unhandled rejection · `console` console.error / console.warn · `http` a request answered ≥ 400 or not at all · `img` a picture that would not load · `media` the video element, hls.js or ExoPlayer · `sw` service worker · `stall` the main/JS thread or the player stood still · `crash` the last run ended while on screen (an uncaught error that closed the app is said by the next run, as `js` with `fatal`) · `mem` the system asked for memory back · `ws` the live socket · `update` the TV's self-update |
| `l` | `error` or `warn` |
| `m` | the reduced message. For `http` and `img`: the method and the address's shape — the server builds the sentence (`GET /api/item/:id → 404`) itself |
| `s` | where, website only: the first two frames in the app's own files as `screens/player.js:onStall` — no line, column, host or version stamp. The TV sends none (Hermes stacks are byte offsets) |
| `r` | the screen pattern on show |
| `n`, `t0`, `t1` | occurrences in this batch, first and last time |
| `c` | a few numbers, from this list only: `status`, `code`, `ms`, `level`, `attempt`, `online`, `fatal` |

The fingerprint — the id a kind is known by — is made **on the server**: `sha1(app | kind | reduced message | reduced location)`, ten characters. Because numbers, ids, hosts, paths and line numbers are gone before it is computed, the same fault from any device in any week is the same fingerprint, and a new release does not make every error "new".

Client limits: one entry per kind (repeats count up), 40 kinds a session (an app that runs on into another day begins again), 120 kinds a device a day, 20 entries a batch; a batch that did not get through keeps its reports for the next one; nothing is sent offline; everything held is forgotten when the switch is off.

### Timings (`tel.t`)

`[name, milliseconds, split]`. The same names and the same definitions on the website and the TV, so the two compare. In the apps, what the app was left in the middle of (another app, the TV switched off) is not timed; an update is.

| Name | From → to | Split |
|---|---|---|
| `app_start_home` | the page's navigation start / the TV bundle starting to run → **Home usable**: the first row's cards are in the layout and one frame has been drawn. Only when the app opened straight onto Home (no profile wall), in the foreground | – |
| `gate_home` | a profile accepted at the wall (password and PIN already answered) → Home usable | – |
| `nav_paint` | **navigation start → first content painted**: the route change is dispatched → the first frame after the destination screen has rendered its content. Website: the router's own clock around the screen's render. TV: ONE clock, `tv-native/src/routeTiming.ts` — the press that asked for the screen (or the navigator's state change when nothing was pressed) → the screen says its content is on (`useRouteShown`: its first list has arrived and is committed). The same number is the `route` event's `ms`, as on the website; a return to a screen that is still mounted is counted (`route` without `ms`) and not timed. | screen pattern |
| `title_content` | a title page asked for → its hero block (title, buttons) laid out, plus a frame | `library` `catalogue` |
| `title_backdrop` | a title page asked for → its backdrop picture loaded | `library` `catalogue` |
| `grid_first_poster` | a screen with a grid or shelves asked for → the first card poster loaded | screen pattern |
| `search_results` | the **last** keystroke → results on the screen; once for the library's answer, once for the catalogue's | `library` `catalogue` |
| `play_first_frame` | the player mounted (Play pressed) → the first frame — the same clock as the play marks in the server log | `direct` `remux` `transcode` `torrent` `offline` |
| `seek_resume` | a seek committed → the picture moving again at the new place | the play's path |
| `play_freeze` | the picture stopped by itself mid-film → moving again (the website from 0.7 s up, the apps from 0.25 s; not a seek, a pause or a start). A freeze the viewer leaves counts up to that moment. Frozen time per hour watched = its sum over the hours of the same days | the play's path |
| `ws_reconnect` | the live socket lost → open again | – |
| `update_check` | TV: asking the server for a newer build → the answer | – |
| `update_download` | TV: the update's download | – |
| `update_installed` | TV: an update first offered → the new build running (across the restart) | – |
| `srv_home` `srv_search` `srv_suggest` `srv_item` `srv_library` `srv_catalog` `srv_discover` | measured **in the server**: request in → response finished (refusals are not counted) | – |
| `srv_img` | the same for `/img/*` | `variant` `original` |
| `dl_wait_approval` | server: a download asked for → approved | `auto` `asked` |
| `dl_wait_slot` | server: approved → started | – |
| `dl_transfer` | server: started → in the library | – |
| `dl_total` | server: asked for → in the library | – |

A client cannot send a `srv_*` or `dl_*` value. A value outside its metric's range, or with a split that is not one of the metric's own, is dropped (or counted under `other` / `?`).

### Control counts (`tel.u`)

`[screen, control, input, presses, first]` — how many times a tagged control was pressed since the last batch. Inputs: `remote`, `touch`, `mouse`, `keyboard`, `pen`. `first` is 1 the first time a session reports a control (for "share of sessions that used it").

A control is tagged where it is built:

- website: `"data-ui": "detail.play"` on the element (one delegated click listener reads it; nothing is ever guessed from a control's text). A control that is not a click on an element — a keyboard shortcut, a tap zone — calls `uiHit("player.seek.fwd")`.
- TV: `uiId="detail.play"` on a `Focusable`, `Btn` or `Chip` (and the small wrappers that pass it through). Without it nothing happens.

The ids, and which app has which, are in `src/lib/tel/controls-vocab.js` (`w` the website, `t` the TV app, `p` the phone app). The phone reuses an id when the control means the same as on the TV or the site; the ones only it has start with `phone.`.

## What the server keeps (Retention)

Aggregates, not logs. Nothing below grows with use beyond its cap.

| Store (under `data/usage/`) | Holds | Bounds |
|---|---|---|
| `events-YYYY-MM.jsonl` | the usage events, one line per batch (no `tel`) | 30 MB a month, 3 months |
| `tel-errors.json` | per fingerprint: message, where, counts, versions, models, screens, sign-in mode, connection, context numbers, per-day and per-hour counts, hashed device ids per day, first seen / first version, known-or-ignored | 300 fingerprints (the stalest goes first), 30 days of days, 48 h of hours, 40 device ids a day, 12 values per breakdown; a fingerprint unseen for 30 days is dropped |
| `tel-timings.json` | one histogram per metric × app × version × device class × connection × split: 140 buckets, each 15 % wider than the last (a percentile is within ±7 %) | 3000 histograms, the 4 newest versions per app, 45 days untouched |
| `tel-controls.json` | per day × app × control: presses, sessions that used it, by screen, by input | 30 days |

Each is written whole: the errors at most twice a minute, the other two every ten minutes, all three when the server stops.

Per device per day the server accepts at most 3000 batches, 400 error reports, 3000 timings and 4000 control rows; one address may post 60 batches a minute.

## Alerts

The healer's check "Errors on people's devices" (`src/lib/healer-checks/clients.js`) raises **one** alert — through the healer's own alert path (`lib/notify.js`: ntfy / Telegram) — when:

- a **new** kind (first seen in the last day, not marked known or ignored) shows up on **2 devices** or **20 times** within **30 minutes**; or
- an existing kind is **spiking**: at least **5×** its own usual hour (its mean over the last week) and at least **20** in the hour.

One alert carries everything that qualified since the last one; at most one per **30 minutes** and **6 a day**; a kind is announced as new once, and as spiking at most every six hours; what had to wait goes with the next alert. The numbers are for a household of five to thirty devices: two devices with the same brand-new error inside half an hour is a release that broke something; one device repeating itself twenty times is a loop. Change them in `config.json`:

```json
{ "healer": { "clientErrors": { "alert": true, "newDevices": 2, "newCount": 20, "windowMin": 30, "spikeFactor": 5, "spikeMin": 20, "cooldownMin": 30, "maxPerDay": 6 } } }
```

"I know about it" keeps a kind in the lists and stops it being announced as new; "Hide it" keeps counting it but takes it out of the lists and the alerts. A few kinds are born ignored (`BENIGN` in `src/lib/tel/vocab.js`): the browser's "ResizeObserver loop" notice, "Script error." from another origin, aborted requests, refused autoplay, a cut-short page cross-fade, React Native's development notices, and a 401 / 403 / 429 answer to a password, PIN or code (somebody's slip, not a fault — still counted, and visible under Hidden, where a sign-in that broke for everyone would show as a very large number).

## Watch time and presence

Kept apart from the usage stats (`src/lib/watchtime.js`, `data/watch-sessions.json`), and shown in the admin under Activity.

- **Watch time is media that really played**, times the server's clock allows: each report adds at most what the clock let through since the last one, never more than 60 seconds, and a session never counts more than twice the title's length plus five minutes. A paused player, a sleeping laptop and a device with a wrong clock add nothing.
- **A session ends** after 45 seconds without a report (two minutes when it is not playing: a browser lets a silent tab that is out of sight speak once a minute), after 30 minutes on pause, or when the player closes; its end is the last moment something played.
- **Two screens of one person on one title** count once. Two people count twice.
- **A saved copy watched offline** is reported when the server can be reached again, one record per sitting.
- **Connected** means the screen's socket answers. The server pings every 30 seconds; a client that says nothing for 150 seconds is gone. "Not answering" is a screen that said it was playing and then went quiet for 45 seconds (two minutes when it was not playing).

## How to add

**A control.** Tag it (`"data-ui": "area.thing"` / `uiId="area.thing"`), and add the id to `src/lib/tel/controls-vocab.js` with the letters of the apps that have it (`"wt"`, `"tp"`, `"wtp"`…). `npm test` fails until the two agree. Use an existing id when the other app already has the same control.

**A timing.** Add it to `TIMINGS` in `src/lib/tel/vocab.js` (label, longest value kept, the split if any) and to the table above with its exact from → to; then one line where it ends: `tmStart("x")` … `tmEnd("x", split)` for a span, `sinceNav("x", split)` for "since this screen was asked for", `tmValue("x", ms, split)` for a value measured elsewhere. Define it once and use the same definition on both apps — a timing that means two things compares nothing.

**An error source.** `reportError(kind, message, { ctx })` with a kind from the list and a message **written in the code** — never a title, a name, or text from the page. Numbers go in `ctx` under a whitelisted key.

**A path word.** A new server route's static path words go in `SEGMENTS` (`src/lib/tel/vocab.js`), or a failing request to it is reported as `/:id` (the contract test says which).
