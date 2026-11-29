# Streaming round 3 — the TV app (Mi TV)

*2026-11-29 · branch `stream-tv-3` from master `797c65d6` (server 1.15.49 / TV 5.9.11). Every number is from the
Mi TV (adb 192.168.50.31), 3 plays per cell, against a private server of this branch (`tv-instance.js --direct`,
profile "Claude QA"). **Source of every number:** the film read from the TV's own storage through
`tools/stream-net-rig/tv-local.sh` — "fast" = disk speed (~128 Mbit/s), "N Mbit/s" = the same film paced by
`tv-local.sh rate`. API calls (item, state) cross this PC's ~2 Mbit/s Wi-Fi to the TV, which is why the start's
`meta` step varies 30–470 ms from play to play; the "source handed over → picture" column takes that out.
Builds: master = QA vc283; this branch = QA vc288 (both debug-signed, see "For the orchestrator"). Nothing here is
released.*

## In plain words

- **Seeking is much faster** (the TV's most used control: 618 presses, 51 % of TV sessions in November).
  - A seek now lands on a keyframe (or an HLS segment start) within ±1.5 s of where it was sent, chosen inside
    ExoPlayer. It no longer decodes seconds of picture unseen. A seek deep into a long GOP: **1.21 s → 0.29 s**.
  - A D-pad tap seeks **at once** when that part is already loaded, instead of after the 0.7 s pause.
    One +10 s tap: **0.96 s → 0.14 s** press → picture. Holding the button is unchanged.
- **A Wi-Fi freeze no longer stalls the picture.** A connection that goes silent mid-film is dropped after 8 s
  and asked again; the buffer covers the gap. 25 s freeze on a 6 Mbit/s line: **7.6–8.0 s stalled → 0 s**.
- **A start is quicker on a line that is plainly faster than the film** (the household's start-time regression,
  below). H.264 film on an 8 Mbit/s line: **2.0 s → 1.56 s**. On thin lines it waits for the full 2.5 s as before,
  so it never adds a stall.
- **The player reports its real buffer level** (not whole percents of the film).
- **A progress save that did not arrive is sent again** (the 502s in the household's stats).
- **Kept off:** preparing the next episode inside the player. A second prepared player would need ~200 MB more on
  a TV that has ~270 MB free while one plays.
- **Sound:** the Mi TV plays 5.1 as it is. It decodes AAC 5.1 itself (6-channel PCM out) and passes E-AC-3 / AC-3
  through to its Dolby decoder. Codec strings and channel counts for the WEB agent are under "Sound".
- Nothing a viewer would see changed except what the brief asked for: seeks land up to 1.5 s from the exact
  second, a tap moves the picture at once, and the scrubber's buffered bar moves smoothly instead of in steps.

## Before / after (master vc283 → this branch vc288)

Medians of 3 plays, with every play in brackets where it matters. "ff" = the player's mount → first frame.
"armed → frame" = the source handed to ExoPlayer → first frame (the network/API wait before it taken out).

| Cell | Source | Master | This branch |
|---|---|--:|--:|
| Start thevc (HEVC 4.4 Mbit/s, E-AC-3 5.1) | fast | ff 1315 [1511 1188 1315] · armed→frame 953 | ff 1245 [1414 1140 1245] · 913 |
| Start tmp4 (H.264 2.5 Mbit/s, AAC 5.1) | fast | ff 1150 [1467 1150 950] · 729 | ff 995 [1056 995 951] · 674 |
| Start tjit (H.264 MKV, AC-3) | fast | ff 1309 [1374 1217 1309] · 926 | ff 1326 [1326 1124 1338] · 898 |
| Resume thevc at 66 s (profile's position) | fast | ff 1336 [2109 1336 1231] | ff 1191 [1371 1191 1153] |
| **Seek → 79 s** (9.9 s into a 10.3 s GOP; a keyframe 0.5 s after) | fast | **1210** [1210 1190 1257] | **286** [300 200 286] |
| Seek → 30 s (back, outside the buffer) | fast | 791 [788 797 791] | **370** [370 375 370] |
| Seek → 200 s (forward, outside the buffer) | fast | 476 [464 508 476] | **387** [387 388 369] |
| Seek → 75 s (no keyframe within 1.5 s: exact either way) | fast | 973 [973 968 1025] | 802 [802 790 805] |
| **D-pad tap +10 s** (press → picture), tap 1 / 2 / 3 | fast | 964 / 1832 / 965 | **142 / 950 / 244** |
| Start thevc | 8 Mbit/s | ff 3023 [3002 3053 3023] · 2550 · 0 stalls | ff 2952 [2916 2987 2952] · 2509 · 0 stalls |
| **Start tmp4** | 8 Mbit/s | ff **2013** [2013 2138 1895] · 1435 · 0 stalls | ff **1564** [1530 1564 1626] · 1051 · 0 stalls |
| Start thevc (60 s watched) | 4 Mbit/s | ff 4734 · 4234 · 1 stall / 4.9 s each play | ff 4704 · 4208 · 1 stall / 4.9 s each play |
| Start tmp4 (60 s) | 4 Mbit/s | ff 2844 [2810 2924 2844] · 2316 · 0 | ff 2933 [2933 2939 2762] · 2340 · 0 |
| thevc, 90 s watched | 3 Mbit/s | 2 stalls, 12.3 s (13.4 %) ×3 | 2 stalls, 12.3 s (13.4 %) ×3 |
| tmp4, 90 s watched | 1.5 Mbit/s | 4 stalls, 28.3 s (30.8 %) | 4 stalls, 27.9 s (30.5 %) ¹ |
| **Freeze 25 s** (the line goes silent, 20 s in) | 6 Mbit/s | **7.6 / 8.0 / 8.0 s stalled**, picture back 21 s after | **0 / 0 / 0 s stalled** |
| Encoder starts (whole session, both builds) | — | 0 | 0 |

¹ One play counted a 5th "stall" that began at 97.5 s, after its 90 s window (the rig counts a wait that opens
in the last half second). The total stalled time is lower than master's in every play.

Readings on the cells that did not move: the fast-source starts are within noise (the TV's start is ExoPlayer, the
decoder and the audio set-up). On 4 Mbit/s the tmp4 first frame is +89 ms in the median, the source → picture
+24 ms: noise in the API step over the slow Wi-Fi, on code that takes the same path as master there.

## The household's start-time regression (orchestrator #1)

- **Cause, confirmed on the rig:** `startBufferMs` 1000 → 2500 (1.15.47, server tuning). Master, same build, server
  setting 1000 vs 2500 (3 plays each):
  - fast source: ff 1281 / 1097 / 1260 vs 1315 / 1150 / 1309 ms (the buffer fills in a blink);
  - 8 Mbit/s: thevc **2022 vs 3023**, tmp4 **1553 vs 2013**, 0 stalls both ways;
  - 4 Mbit/s: thevc **2708 vs 4734**, tmp4 2024 vs 2844. One stall per play both ways on this rig. Round 1 measured
    more early stalls at 1000 with real latency (70 ms), which is why 2500 was chosen.
- **Built, improve-only by construction:** the start may begin on 1 s only when the line is plainly faster than
  the film (≥ 1.5× real time). Otherwise it is the stock 2.5 s rule, unchanged. A rebuffer always waits for the
  full threshold.
  - A **start** compares everything buffered against the time since its first answer began to arrive. The
    request's round trip and the server's wait are behind that; a second request for the index and the decoder's
    set-up still count against the line.
  - A **seek** counts only what grew since the first sample after it.
- **Measured:** tmp4 on 8 Mbit/s 2013 → 1564 ms; thin lines exactly as master.
  - thevc on 8 Mbit/s stays at 2.5 s. Its opening runs at ~5.1 Mbit/s (video 4.75 in the first 3 s, plus sound
    0.38), so 8 Mbit/s is ~1.55× on paper. The measured fill, with the index request and the decoder's set-up
    counted against the line, stays just under 1.5×.
  - The 1000-ms setting would save 1 s there with no stall in these plays: "for elia" 2.
- **What went wrong first (kept for the record):** the first version compared everything buffered with the time
  since the request.
  - On a 3 Mbit/s line the stall nudge's seek found seconds of film already in the buffer, read it as a fast line
    and restarted on 1 s: an extra stall.
  - A second version measured growth only from the first buffer sample. That sample comes when ~1.7 s is already
    buffered, so it never fired.
  - The third (shipped) reads the first answer's arrival from the data source's transfer listener.

## What was built (commits on `stream-tv-3`)

| Commit | What |
|---|---|
| `48a9cb63` | **The native player patch** + the tuning plumbing: seek tolerance, the real buffer level, the fast start, the silent-body timeout; `AvModule.setPlayerTuning`; server keys. A viewer's seeks carry the window; resumes, the stall nudge, watch parties, Skip intro, Restart stay exact. |
| `f4211fd0` | The fast start's final rule (first answer's arrival / growth), tv-local-srv.sh logs film requests |
| `36bf0bac` | A D-pad tap seeks at once when loaded (`scrubAccel.tapLoaded`, `scrubAlreadyThere`); BACK after it goes back |
| `52e877d4` | The decode-stall watchdog with the real buffer: "stuck" = more than rebufferMs + 2 s ahead and the clock still |
| `3a679af1` | A failed progress save goes again at 2 s and 8 s, carrying when it was made (`progressRetry.ts`) |
| `78fa9f36` | The copy/encode address carries `&caps=<id>` (for WEB's sound check) |
| `1506ca45`, `cc34391e` | Rig: D-pad taps, the fast-start line, per-play values, a freeze that tolerates gone pids |
| `5c2b859c` | profile-scope table entry for the retry map |

### 1. Seek parameters (item 1)
- react-native-video dropped the `tolerance` of `seek(time, tolerance)` on Android. `VideoManagerModule.seekCmd`
  now passes it on, and `ReactExoplayerView.seekTo(ms, tolMs)` sets `SeekParameters(tol, tol)`, or `EXACT` for 0.
- Every prepare sets `EXACT`, so a start or resume lands where it was sent.
- ExoPlayer picks the closest sync point inside the window:
  - Matroska Cues / MP4 sync samples for a file;
  - segment starts for jit's HLS (`#EXT-X-INDEPENDENT-SEGMENTS`).
  - With nothing inside the window, the seek is exact.
- The window: `tvPlayer.seekWindowMs`, default 1500, 0 = exact.
- Only the viewer's seeks carry it: tap, hold, skip buttons, the phone's scrub and seek, and the phone's touch bar.
  Not a watch party (sync needs exactness).
- Measured above. The no-snap seek (→ 75) also got faster, 973 → 802. A far seek on a fast line now gets the fast
  start too.

### 2. D-pad taps (item 2)
- A tap whose target is ahead of the film and inside the buffer seeks immediately.
  - It needs the window plus 1 s to spare.
  - For a copy or encode, the target must also be inside the playlist.
- The session stays open: more taps keep moving the marker. The usual commit after 0.7 s seeks only if the marker
  moved since.
- BACK during the session returns to where it began (checked on the TV: 47.8 → 57.8 → back to 47.8).
- Unchanged:
  - backward taps (the back buffer is short and starts on no particular keyframe);
  - holds;
  - OK;
  - torrents.
- **Holds:** adb cannot produce a real long press on this TV (`--longpress` and `--duration` both arrive as taps,
  as in earlier rounds). The hold path is untouched code (scrubHoldStart/Release/Tick), covered by its jest tests
  plus a new one. Its final seek carries the seek window like every viewer seek.
- `tapSeekNow` (default true) turns it off.

### 3. Silent connections (item 3)
- The 20 s OkHttp read timeout stays for the wait for an answer (a drive waking up, a segment being made).
- Once the answer has begun, a network interceptor sets the body's timeout to `bodyTimeoutMs` (8000, 0 = off). It
  resets on every byte, so a slow line that still sends is never cut.
- ExoPlayer retries the read at once on a fresh connection (its error count resets on progress; 50 retries).
- **Proof that it cuts nothing alive:** `tv-local-srv.sh` now logs every film request.
  - 90 s at 1.5 Mbit/s: 1 request.
  - 60 s at 3 Mbit/s: the start's own 3 (header, Cues at the end, the film).
  - In the freeze play, one new request for byte 18,157,785 came 8 s after the freeze began, and the picture
    never stopped.

### 4. The real buffer level (item 4)
- `playableDuration` is now `player.getBufferedPosition()`; `realBuffer false` brings the old figure back.
- Everything that reads it was checked:
  - the scrubber's buffered bar (now smooth);
  - the phone remote's "ahead" figure;
  - the torrent paths' readiness (incidental — no torrent code was changed);
  - the decode-stall watchdog.
- The watchdog had to change: with the real level, any rebuffer wait passes "3 s ahead" while it fills to its
  5 s threshold. On a thin line near the start that would have switched to an encode.
  - It now needs rebufferMs + 2 s ahead with a frozen clock.
  - The old stepped figure was always far above 3 s when it fired, so it never fired earlier than now.
- Thin-line cells: identical stalls, 0 encoder starts.

### 5. The next episode (item 5): kept off
Mi TV memory (`dumpsys meminfo com.auroratv`, `/proc/meminfo`):

| | App PSS | Native heap | Graphics | MemAvailable (TV) |
|---|--:|--:|--:|--:|
| Home, no player | 192 MB | 59 MB | 48 MB | 630 MB |
| thevc playing, 45 s in | 408 MB | 98 MB | 145 MB | **267 MB** |

- One player costs ~216 MB of the app, and ~360 MB of what the TV has free (decoder buffers included).
- A second prepared player for the next episode means a second hardware decoder and a second buffer, while
  ~270 MB is left. On a 2 GB TV that is a low-memory kill waiting to happen, and most household TVs are 2 GB.
- It needs Media3's PreloadManager, which react-native-video does not have; a second ExoPlayer is the expensive
  version.
- Round 2's API-level warm-up (item, state, the file's first 256 KB) stays.

### 6. Progress saves (orchestrator #5)
- The TV did not retry. Now a save that failed on the way (no answer, any 5xx) goes again at 2 s and 8 s.
- It carries `at` (when it was made) and `sentAt`, the server's existing rule for late saves, so an old save never
  wins over a newer one.
- A newer save of the same title stops the retry. A 4xx is never repeated.

### 7. The low-RAM memory cap (orchestrator follow-up: "for elia" 4, fixed)
- **The problem, proven on the Mi TV.** The app gives 2 GB TVs a buffer cap: 30 % of the heap class, about
  77 MB of a 256 MB heap on the Mi TV, plus a 10 % free-heap reserve (`BUFFER_CONFIG_LOW_RAM`). react-native-video
  checks it in the three-argument `shouldContinueLoading`, which media3 1.8 never calls, so the cap never ran.
  - The test film is Tvs Big: 80 s of 1080p H.264 at 40 Mbit/s CBR (a 4K remux's rate), served from the TV's
    storage. Before the fix (vc288), 3 plays of 70 s:
    - the Java heap reached the 256 MB limit;
    - ExoPlayer's loader threw OutOfMemoryError;
    - **the app crashed twice** (`am_crash … OutOfMemoryError`, at 05:48:34 and 05:50:05);
    - peak PSS 448 MB;
    - 2 stalls in the play that survived;
    - the launcher's search app was trimmed (`onTrimMemory 40`) throughout.
- **The fix** (react-native-video patch). The overload media3 1.8 does call now asks the stock rule first (it
  keeps its own loading state), then react-native-video's memory rules (`auroraMemoryAllows`, shared with the old
  overload).
  - As before, it never stops below the rebuffer threshold. The free-memory-0 branch now has that guard too.
  - `tvPlayer.bufferCap` (default true) turns it off; it reaches the player as the `aurora.buffer.cap` property.
- **After (vc289), 3 plays:**
  - the cap holds at 77 MB, about 5.8 s ahead plus the 10 s back buffer (logcat `AuroraBuffer`);
  - peak Java heap 94 MB;
  - peak PSS 240–259 MB;
  - **no OutOfMemoryError, no crash, 0 stalls**;
  - first frame 1430 / 1147 / 1266 ms.

| Normal films, cap on (vc289) | Master (vc283) | Branch before the cap (vc288) | With the cap (vc289) |
|---|--:|--:|--:|
| Start, fast source: thevc / tmp4 / tjit (ff median) | 1315 / 1150 / 1309 | 1245 / 995 / 1326 | 1289 / 1016 / 1308 |
| thevc at 3 Mbit/s, 90 s | 2 stalls, 12.3 s | 2, 12.3 s | 2, 12.4 s [12426 12266 12467] |
| tmp4 at 1.5 Mbit/s, 90 s | 4 stalls, 28.3 s | 4, 27.9 s | 4, 28.1 s ¹ |
| thevc at full speed, 70 s: peak Java heap, peak PSS | — | — | 73 MB, 246 MB; the cap never held (no `AuroraBuffer` line) |

¹ Again one play counted a 5th wait that began at 97.5 s, after the 90 s window.

- On a normal film (4.4 Mbit/s HEVC: 120 s is ~66 MB) the cap never holds, so the buffer ahead is unchanged by
  construction.
- It starts to hold at ~20 Mbit/s (a Blu-ray remux), leaving ~20 s ahead.
- **Start times, the same build (vc289) with the cap off then on**, 4 plays each, thevc from the TV's storage:
  - first frame: off 1351 / 1212 / 1357 / 1193 ms, on 1369 / 1357 / 1300 / 1186 ms;
  - source handed over → picture: off 982–1056 ms, on 908–1215 ms.
  - The ranges overlap. The cap cannot act during a start: it never stops below the 5 s rebuffer threshold.
  - The first-frame medians in the table are at least as good as master's.

#### 7b. A bigger share for the cap: 45 % of the heap (now the default)
- **Why:** at 30 % the cap held the 40 Mbit/s film at only ~5.8 s ahead. A 10 s freeze of the line mid-play (the
  tv-local freeze blip) then stalled 2.5 s, 3 of 3.
- **Two variants measured**, same film (Tvs Big, from the TV's storage), on one build (vc290) switched by the
  server's tuning. Each variant: 3 plays of 70 s, then 3 plays of 60 s with the 10 s freeze at 30 s.
- **Buffer ahead:** read from the player's `AuroraBuffer` log line while the cap holds, every 10 s, 18–21
  readings per variant.

| Variant | Ahead while held (median, range) | Java heap peak | App PSS peak | Min MemAvailable (TV) | OOM / crash | Stalls | 10 s freeze |
|---|--:|--:|--:|--:|---|--:|---|
| 30 %, back buffer 10 s (the first fix) | **5.8 s** (5.7–5.9) | 94–95 MB | 240–265 MB | 464 MB | none | 0 | **2.5 s stalled**, 3 of 3 |
| (a) **45 %**, back buffer 10 s | **13.8 s** (13.6–13.9) | 136 MB | 281–290 MB | 416 MB | none | 0 | **0 s**, 3 of 3 |
| (b) 30 %, back buffer 5 s on capped films | 10.8 s (10.8–11.1) | 94 MB | 248–252 MB | 462 MB | none | 0 | 0 s, 3 of 3 |

- In every variant the only trim was the launcher's search app in the background (`onTrimMemory 40`), as in every
  play this round. Nothing was killed. The two crashes in the TV's event log date from the "before" plays
  (05:48 / 05:50).
- **Picked: (a) 45 %.** It holds the most film ahead.
  - The Java heap stays at 136 of 256 MB, so 120 MB of headroom, with the 10 % free-heap reserve still guarding.
  - The TV keeps 416 MB available.
  - Normal films are untouched: the cap never holds on them, and backward seeks keep their 10 s back buffer.
  - (b) is built too (`capBackBufferMs`, default 10000 = off; `playback/memCap.ts` only shortens it for a film
    whose size / length says the cap will hold). It stays available as a lever.
- **Where it is set:** `BUFFER_CONFIG_LOW_RAM.maxHeapAllocationPercent` 0.3 → 0.45; tvPlayer `capHeapPct`
  (default 45, range 10–60; the server sends 45, an older server sends nothing and the app's 45 holds).
- **Confirmed on the final build (vc291)** with the server's defaults (no tuning set):
  - the cap holds at 115 MB, 13.8 s ahead;
  - the 10 s freeze stalled 0 s;
  - Java heap 138 MB peak.
- **A normal 1080p film with the 45 % cap**, thevc from the TV's storage:
  - start ff 1402 / 1226 / 1292 ms (master median 1315);
  - on a 3 Mbit/s line for 90 s, 2 stalls, 12.6 s (master 2, 12.3–12.6 s);
  - the cap never held (0 `AuroraBuffer` lines).
- On a TV with a 192 MB heap class (MIBOX-class boxes) 45 % is 86 MB, against the ~20 MB of Java heap the app's UI
  uses while a film plays.

## Sound on the TV (item 6): what the Mi TV decodes and takes as it is

Read from the app's own capability report (AvModule `getCapabilities`: MediaCodecList and media3
`AudioCapabilities`, the answer ExoPlayer acts on), as the Mi TV posted it to the rig server (`POST /api/caps`).
Checked against what the TV's mixer really opened during plays (`dumpsys media.audio_flinger`).

| | Mi TV (MiTV-AFMU0, Android 14, Amlogic) |
|---|---|
| Decodes (`audio.decode`) | `aac`, `ac3`, `eac3`, `dts`, `dtshd`, `flac`, `mp3`, `opus`, `vorbis`, `pcm` |
| Takes as a bitstream (`audio.passthrough`) | `ac3`, `eac3`, `eac3-joc` (Atmos), `dts`, `dtshd`, `truehd` |
| `audio.maxChannels` (AudioCapabilities) | 10 |
| AAC LC 5.1, 384k (tmp4) | decoded by the app, sent as **6-channel PCM** to a DIRECT output: `Channel count: 6`, mask `0x3f` (FL FR FC LFE BL BR) |
| E-AC-3 5.1, 384k (thevc) | **passed through**: DIRECT output, `HAL format: 0xa000000 (AUDIO_FORMAT_E_AC3)`, 6 channels — the TV's Dolby decoder renders it |
| AC-3 2.0, 192k (tjit) | passed through: `HAL format: 0x9000000 (AUDIO_FORMAT_AC3)` |
| Speakers | stereo: the TV downmixes itself. A soundbar on HDMI ARC would get the 5.1 / the bitstream |

**For WEB's capability check (the server's copy for a TV):**
- The TV already says what it plays: `client: "tv"`, `audio.decode`, `audio.passthrough`, `audio.maxChannels`.
  Every title read carries `?caps=<id>`, and from this branch the copy/encode address carries `&caps=<id>` too.
- Keep the film's own track when its codec is in `audio.decode` or `audio.passthrough`.
  - On the Mi TV that is AAC, AC-3, E-AC-3 (also with JOC), DTS, DTS-HD, FLAC, Opus, MP3 and Vorbis.
  - TrueHD only as a bitstream.
- If the sound has to be re-encoded, use **AAC-LC at the film's channel count (5.1 = 6 ch)**.
  - Every Android TV plays it: the platform AAC decoder takes up to 8 channels, and the mixer downmixes to stereo
    speakers.
  - HLS codec strings ExoPlayer reads: `mp4a.40.2` (AAC-LC), `ac-3`, `ec-3`; `CHANNELS="6"` on the rendition.
- Stereo only when the report proves it: empty `passthrough` with `maxChannels` 2, or the person's
  "Surround sound: Stereo only" (the server already reads that, `routes/avcaps.js prefsFor`).
- The TV's direct play is unchanged: the film's own track (bitstream or decoded at its channel count).
- The TV's copy fallback (a damaged file, 5.9.10) plays whatever jit puts in `v=copy`. On master that is
  `-ac 2` AAC 192k, so WEB's change reaches the TV with no TV change.

## For elia

1. **This needs a new APK (TV 5.9.12) and a pulled server.** Each change can be switched off without an APK in
   config.json `"tvPlayer"`: `seekWindowMs: 0`, `tapSeekNow: false`, `bodyTimeoutMs: 0`, `fastStartMs: 0`,
   `realBuffer: false`.
2. **The start buffer on an HEVC film at 8 Mbit/s.** It still waits the full 2.5 s: 3.0 s here, 2.0 s with 1000,
   no stall either way in these plays.
   - `fastStartRatioPct: 125` would catch it, at the price of starting on 1 s on lines only 1.25× the film's rate.
   - Measured safe here, but round 1 saw early stalls at 1000 with real latency. Your call; it is one config key.
3. **A seek window of 1.5 s is visible.** A +10 s tap can land between +8.5 and +11.5. A smaller window (1000)
   keeps most of the gain on GOPs like these. `seekWindowMs` sets it.
4. **Low-memory boxes had no buffer cap: FIXED in this branch** (section 7). A 40 Mbit/s film crashed the app on
   the Mi TV twice in 3 plays; with the cap it holds at 77 MB and plays. Original finding, kept for the record:
   - react-native-video's `RNVLoadControl` overrides the 3-argument `shouldContinueLoading`, which media3 1.8 no
     longer calls. So `maxHeapAllocationPercent` / `minBufferMemoryReservePercent` (BUFFER_CONFIG_LOW_RAM) are
     dead on every household TV.
   - A 40 Mbit/s 4K remux buffers its full 50 s: ~250 MB on a 192 MB heap class. That may be part of the stalls
     and restarts on MIBOX4 (91 stalls) and the Mi TV (66).
   - The fix is a few lines (route the `Parameters` overload to that logic). I did not change it: none of my
     cells reach the cap, so I cannot prove it here. It wants a high-bitrate film on a 2 GB box.
5. **Next episode inside the player: no**, for memory (above). If ever, only with Media3's PreloadManager, and only
   on TVs with ≥ 3 GB.
6. **ws_reconnect p50 25 s (orchestrator #6).** Not chased.
   - The backoff resets correctly (1 s → 30 s, back to 1 s after 5 s up).
   - The timer runs from the socket's loss to its return, so a TV that sleeps or sits in the background with the
     socket gone counts the whole time. That would make the number grow with use, not with a fault.
   - Worth a "paused while not visible" before believing it.

## For the orchestrator

- **Native files changed**, for the release tree:
  - `tv-native/patches/react-native-video+6.19.2.patch`. Inside it: `DataSourceUtil.kt` (interceptor, transfer
    listener), `ReactExoplayerView.java` (seekTo with tolerance, EXACT on prepare, real buffered position, fast
    start in RNVLoadControl), and `VideoManagerModule.kt` (tolerance passed on). ExoPlayerView.kt is unchanged
    since round 2.
  - `tv-native/android/app/src/main/java/com/auroratv/AvModule.kt` (`setPlayerTuning`).
  - No package.json, lockfile or gradle change: rel57 needs `npx patch-package` after the merge, not a reinstall.
- **The Mi TV now has a debug-signed QA build** (vc291 after the memory cap, 127.0.0.1:4000 only). This worktree has no release
  keystore and must never copy it, so the release-signed vc282 was uninstalled first.
  - The next rel57 QA build needs `adb uninstall com.auroratv` before its install. That clears the app's data:
    pick "Claude QA" again.
  - The shared versionCode counter moved to 292.
- The relay on the TV (tv-local.sh) was stopped. The films stay in /data/local/tmp/aurora-qa/media for the next
  round, including `tbig.mp4` (404 MB; it takes ~25 min to push over this Wi-Fi). The library copy is in
  `E:/aurora-agents/stream-tv-3/media`.

## How it was measured

- Rig: `tools/stream-net-rig/tv-rig2.js` (warm plays sent like Play on TV; logcat on the TV's clock), batch
  script in this round's scratch, summaries with `tv-rig2-report.js base-<cell> n5-<cell>`. The rows are in
  `tools/stream-net-rig/.runs/` (not in git).
- New this round: `--tap 10:right` (adb key, the TV's clock read in the same shell), the native `AuroraStart`
  line per play, per-play values in the report, `tv-local-srv.sh` logging film requests.
- Films: `thevc` (HEVC 10-bit + E-AC-3 5.1, 4.4 Mbit/s, keyframes 1–10.4 s apart), `tmp4` (H.264 + AAC 5.1,
  2.5 Mbit/s), `tjit` (H.264 MKV + AC-3 2.0).
- Encoder starts: the server's `[rig-encode]` marks over the whole session (`count-encodes.js`): 0.

## Tests

- Root `npm test` in the worktree, after the last code commit: 3,042 tests, 3,041 pass. The one failure,
  `drives-mover.test.js` ("Stop using this drive…"), is the same load flake as round 2; it passed 9/9 run alone,
  twice. Nothing in this branch touches it. After the memory cap: 3,043 tests, 3,042 pass, the same flake again
  (9/9 alone); TV jest 132 suites / 1,516 tests green; tsc clean. After the 45 % cap: root 3,043 / 3,043 pass;
  TV jest 133 suites / 1,522 tests green (new `mem-cap.test.ts`); tsc clean.
- TV: `npx jest -c jest.logic.config.js`: 132 suites, 1516 tests, all green after the profile-scope entry.
  New: `stream-round3.test.ts` (tuning keys, tap-at-once session rules) and `progress-retry.test.ts`.
  `npx tsc --noEmit -p .` clean.
- Root tests touched: `tvtuning.test.js`, `tvtuning-server.test.js`, new `tv-player-round3-patch.test.js` (the
  patch's four changes and AvModule's properties), `tv-player-timeouts-patch.test.js` still green.
