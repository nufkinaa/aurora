# Streaming round 2 — the website and the server's delivery (WEB)

*2026-11-28 · branch `stream-web-2` (from master `6ef9d4db`, server 1.15.48). Measured on this PC's shaped-line rig
(tools/stream-net-rig, real Linux TCP through WSL netem, 70 ms round trip, CUBIC as on nufurora.com), real Chrome 158,
a private instance per play, 8 real cores. Nothing released, no version bump.*

## In plain words

Round 1 fixed how Aurora picks a picture for the line. This round measured the moments round 1 never did — a skip,
a click far along the timeline, Wi-Fi dropping, the network changing under the viewer, the server restarting, a
busy house — against what the big services aim for. What it found, in order of harm:

1. **A connection that dies silently froze the picture for 40–57 s**, then often stepped down onto an encode.
   hls.js waits 60 s for a segment (set that long long ago for encode waits) and then took the 60 s as the line's
   speed; a file played as itself froze until the stall rule read the silence as a thin line and started 720p and
   480p encodes. **Fixed (C, E, G): 0–2 s on 8 Mbit/s, 12–17 s on 3 Mbit/s, no encoder.**
2. **Seeks and outages started encoders the line did not need.** After a seek the buffer is empty, and hls.js's
   empty-buffer rule (a whole segment in 4 s) cannot be met by Aurora's 6–16 s segments, so it chose a lighter
   rung — a live encode. **Changed (B): on the H.264 ladder no encoder starts for a seek; but each far seek then
   waits on the film's own bigger segment (≈ +2–4 s on 8 Mbit/s). That trade is elia's call — it has an off switch.**
3. **Every skip waited 250 ms before it was even given to the player.** **Fixed (A): 0.01–0.16 s.**
4. **Far seeks take 4–8 s even on a good line, because hls.js fetches the previous segment as well** (found, with a
   repro; not fixed — the fix needs care, §3).
5. Back from offline the stream waited out hls.js's back-off — **fixed (D)**.

Server restarts (2–6 s down, nothing stopped), a busy house (8 viewers, 2 encodes: the event loop's worst block
6 ms) and the next episode (ttff round) were already where the big services are. Encoder starts went **down or stayed** in
every cell measured (two thin-line seek cells +3 and +1, the same step-downs, within noise).

| Moment (rig, medians) | master | this branch | encoder starts (all plays of the cell) |
|---|--:|--:|--:|
| a skip inside the buffer, to its picture (8 and 3 Mbit/s, every film) | 0.27–0.40 s | **0.01–0.16 s** | — |
| a network change under the viewer, H.264 ladder, 8 Mbit/s (time frozen) | 40.9 s | **0 s** | 8 → **0** |
| the same, the film played as its file, 8 Mbit/s | 15.0 s | **1.8 s** | 10 → **0** |
| the same, 3 Mbit/s, the copy-first MP4 | 56.7 s | **11.9 s** | 0 → 0 |
| the same, 3 Mbit/s, on the 480p rung | 53.8 s | **16–17 s** | 4 → 3 |
| Wi-Fi gone 20 s, H.264 ladder, 8 Mbit/s (frozen; moving again after the line is back) | 7.3 s; 3.4 s | **3.3 s; 1.5 s** | 4 → **0** |
| the same on 3 Mbit/s | 20.9 s; 9.0 s | **16.9 s; 5.2 s** | 6 → 6 |
| the device offline 15 s, H.264 ladder, 8 Mbit/s (the buffer carried it in both) | 709p after, 31 % on the film's own picture | **800p, 100 %** | 8 → **0** |
| four far seeks a play, H.264 ladder, 8 Mbit/s | 3.6–5.5 s each, mostly on fresh encodes | 1.7–8.4 s (three of four 7.1–8.4 s), on the film's own picture (B — **elia decides**) | 26 → **0** |
| the mid-film drop (10 → 2 → 10 Mbit/s) from the busiest stretch | 0–1.3 s stalled | **0 s** | 12 → **10** |
| a server restart | nothing stopped | nothing stopped | — |

---

## 1. Where Aurora stands against the big services (Chrome desktop, this rig)

Medians on the rig, 70 ms round trip (Israel ⇄ Germany), CUBIC as on nufurora.com. "Target" is what the big
services aim for (§2, *lit.*), not something this rig measured on them.

| Moment | Target (big services) | Aurora master | This branch | Where it stands now |
|---|---|---|---|---|
| First frame, a film from its start | 1–2 s | 0.54–0.82 s (8 Mbit/s), 0.70–1.04 s (3 Mbit/s) | the same | **at or better than target** (earlier rounds) |
| First frame with 4 others watching and an encode running | — | 0.62–0.88 s | the same | **at target** |
| A skip inside the buffer (±10 s) to its picture | instant (< 0.2 s) | 0.27–0.40 s (a 250 ms debounce first) | **0.01–0.16 s** | **at target** (A) |
| A click far along the timeline, 8 Mbit/s | ~1 s | the file 0.9–7.2 s; the ladders 2.6–8.2 s, often on a freshly started encode | the file the same; the H.264 ladder on its own copy, no encoder (see B: slower, 7–8 s); the HEVC ladder as master | **below target.** The cause found: hls.js goes back for the whole previous segment after a far seek (§3, "found, not fixed") |
| A click far along the timeline, 3 Mbit/s | ~2–3 s on the low rung | 4–19 s | the same | **far below**: megabytes of a long segment from its keyframe; only short segments (encoding) fix that |
| Wi-Fi gone 20 s, the same connection lives (8 Mbit/s, 19 s in hand) | no stop; moving again ≤ 1–2 s after | stopped 7.3 s; moving 3.4 s after the line was back; 4 encoder starts | **3.3 s; 1.5 s after; 0 encoder starts** | **near target** (C) |
| A network change: open connections dead for good (8 Mbit/s, 19 s in hand) | no stop, or a few seconds | **41 s stopped**, then onto an encode | **0 s, no encode** | **at target** (C) |
| The same on a file played as itself | a few seconds | 15.0 s stopped, 5 encoder starts a play | **1.8 s, 0** | **at target** (E) |
| The same on 3 Mbit/s (the copy-first MP4; on the 480p rung) | a few seconds | 56.7 s; 53.8 s stopped | **11.9 s; 16.7 s** | better; below target (7 s in hand) |
| Server restart | not a viewer event | down 2–6 s, nothing stopped | the same | **at target** |
| Rebuffer ratio, outside seeks, steady line | < 0.5 % (industry ≈ 0.3–1 %) | 0 % on 8 Mbit/s in every seek play | 0 % | **at target** on a steady line; outages above |
| Encoder starts (all sets measured) | — | see the tables | **fewer or equal in every cell, except two thin-line seek cells (3 Mbit/s: 18 → 21 and 9 → 10, the same step-downs onto 480p, a fast-start ffmpeg more or less — noise)** | elia's rule held |

---

## 2. What the big services aim for, and what applies here

Round 1 (docs/qa/streaming-efficiency/REPORT.md §3.6, §7) covered encoding ladders, BBR, buffer sizes and why
Netflix's CDN, per-shot encoding and AV1 do not fit one household server. This round looked at the moments
round 1 did not measure — a seek, a lost connection, a restart, a busy server — and at how the big players
handle them. Figures marked *lit.* come from the published work below, not from this rig.

| Moment | What the big services do | Aurora (website) before this round | Applies? |
|---|---|---|---|
| Start | Netflix and YouTube aim for 1–2 s from press to picture on broadband; Conviva's industry figure is ~3–4 s (*lit.*). Preconnect, the manifest fetched before the press, a small first segment or a low first rung. | 0.6–1.0 s on 8 Mbit/s (round 1 and the ttff round already did preconnect-equivalents, early playlists, progressive first segment). | Already there. |
| Seek inside the buffer | Instant: the player moves the clock, nothing is fetched. | Every seek waited out a 250 ms debounce first (made for a remote's burst of presses), then the decoder's own time. | **Yes — built (A).** |
| Seek outside the buffer | YouTube and Netflix fetch the target segment on the current rung, or a lower PRE-ENCODED rung for a moment; ~1 s on broadband (*lit.*: YouTube's seek work, dash.js/Shaka "fast switching"). Short segments (2–4 s) keep the first frame close. | hls.js's empty-buffer rule asks that a whole segment arrive within 4 s; jit segments are 6–16 s, so it steps down — onto a LIVE ENCODE that has to be made first. | **Yes — built (B).** A lower rung is never cheaper here, unlike on a CDN. |
| A connection that dies (Wi-Fi off and on, router restart, network change) | Players watch the download's progress and give up a stalled request in seconds (Shaka's `stallTimeout`, dash.js's abandon rules, ExoPlayer's per-chunk read timeout of ~8 s); then ask again on a fresh connection, same quality. | hls.js waited its 60 s timeout (set that long for encodes being made), then counted the wait as the line's speed and stepped down to an encode. | **Yes — built (C).** |
| Server restart | Not a viewer-facing event at Netflix scale (many servers). | The keeper brings it back in ~2 s; a deep hls.js buffer rides it out. | Measured: nothing to build (§3). |
| Buffer-based ABR (BBA, BOLA) | Netflix's BBA (Huang et al. 2014): choose by buffer level, −10–20 % rebuffers. dash.js's default "DYNAMIC" switches between throughput and BOLA by buffer (Spiteri et al. 2019). | hls.js 1.6: throughput EWMA, with the buffer in its "will this fragment arrive in time" test; round 1 added the average-with-deep-buffer rule for two-codec ladders. | **Partly.** The failures found were not the ABR's model but the cases where it misreads a seek or an outage as a thin line. Fixing those (B, C) was cheaper and safer than replacing hls.js's ABR, and a buffer-based rule that steps down more readily would mean more encodes here. |
| Next episode / likely title | Netflix pre-buffers the next episode during credits; title pages pre-fetch on hover (*lit.*). | Built in the ttff round: the title page, the hover on Play and Up next warm the start (0.8 s autonext on a far line). | Already there. |
| Segment size | Apple: 6 s; Netflix 2–4 s chunks; CMAF chunks for low latency. | 6–16 s, cut on the film's own keyframes (a copy can only be cut there). | Only with re-encoding: not allowed (elia). |
| HTTP caching, keep-alive | Immutable chunk URLs, long keep-alive. | Copy segments named for the file's version are already `immutable` for a day; keep-alive 75 s (server round). | Already there. |
| Disk read-ahead, event loop | Netflix: sendfile + kTLS on FreeBSD. | 1 MB turn-taking reads per disk (lib/diskread.js), playlists gzipped, index work off the loop (server rounds). | Measured under load (§3): no gap found worth the risk. |
| HTTP/3, request pipelining | QUIC for YouTube; many parallel connections at Netflix. | Caddy offers h3; round 1: BBR matters more, admin switch exists. | Left with elia (round 1). |

Sources (in addition to round 1's §10):
- Huang, Johari, McKeown, Trunnell, Watson — *A Buffer-Based Approach to Rate Adaptation*, SIGCOMM 2014: https://web.stanford.edu/class/cs244/papers/sigcomm2014-video.pdf
- Spiteri, Urgaonkar, Sitaraman — *BOLA: Near-Optimal Bitrate Adaptation for Online Videos*, INFOCOM 2016 / IEEE ToN 2020: https://arxiv.org/abs/1601.06748
- Spiteri, Sitaraman, Sparacio — *From Theory to Practice: Improving Bitrate Adaptation in the DASH Reference Player*, ACM TOMM 2019: https://dl.acm.org/doi/10.1145/3336497
- Yan et al. — *Learning in situ: a randomized experiment in video streaming* (Puffer), NSDI 2020: https://www.usenix.org/conference/nsdi20/presentation/yan
- Shaka Player config (`streaming.stallTimeout`, `retryParameters`): https://shaka-player-demo.appspot.com/docs/api/shaka.extern.html#.StreamingConfiguration
- ExoPlayer/Media3 `DefaultHttpDataSource` read timeout (8 s default): https://developer.android.com/reference/androidx/media3/datasource/DefaultHttpDataSource
- hls.js API — `fragLoadPolicy`, `maxStarvationDelay`, `maxLoadingDelay` (defaults 4 s): https://github.com/video-dev/hls.js/blob/master/docs/API.md
- Apple HLS Authoring Specification (6-s segments, 2-s IDR): https://developer.apple.com/documentation/http-live-streaming/hls-authoring-specification-for-apple-devices

---

## 3. What was built (all on by default, invisible, none adds encoding)

| # | What | Where | Gain (measured, §3 tables) | Cost / risk | Visible? | Encoding |
|---|---|---|---|---|---|---|
| A | A skip or a timeline click that needs no request lands at once (no 250 ms debounce); the skip still shows its scrub picture | `public/js/screens/player.js` (`seekTo`, `seekBuffered`, `skip`) | in-buffer skip 0.27–0.40 s → 0.01–0.16 s, every film, every line, Android and the iPhone stand-in too | none; not in a watch party (its seeks are timed), not on offset transcodes | no (sooner) | none |
| B | A seek, or a buffer an outage emptied, does not step down onto an encode the line does not need — one-codec ladders only (the H.264 copy over H.264 rungs), while the measured line carries the copy's average × 1.25 and brings its segment in 4 s | `public/js/playstart.js` `seekHold`, player `PatientAbr.nextAutoLevel` | H.264 ladder, 8 Mbit/s: encoder starts 6 → 0 (the seek set), 26 → 0 (four far seeks a play), the film's own picture 74 % → 100 % / 42 % → 100 % of the time | **each far seek there waits on the copy's bigger segment: 3.6–5.5 s → 6–8.4 s** (elia decides; off with `localStorage aurora-seek-hold=0`) | the far seek is slower; the picture after it is better | **fewer** |
| C | A segment load gone silent is given up and asked again at once, its dead wait not counted as the line: 6 s with no byte in the body (any rung), 8 s before the first byte (the copy), 15 s before an encoded rung's first byte (it may wait on its encoder; was 60 s) | player `lineFirstLoader`, `fragLoadPolicy` | a network change, 8 Mbit/s: 40.9 s frozen → 0; 3 Mbit/s on 480p: 53.8 s → 16–17 s | a copy segment a very busy server takes > 8 s to make is asked for again (harmless: the server keeps making it) | no | **fewer** |
| D | Back online, the stream asks for what it needs at once | player `onOnline` | the first ask after the device is back: seconds (hls.js's back-off) → < 1.5 s (browser test, red on master) | none | no | none |
| E | A file played as itself whose fetch went silent (4 s without `progress`, under 4 s of picture left) is opened again at the same spot, the frame held; no step-down while silent or for 30 s after | player `fileKick`, `fileSilent`, `stepDown` | a network change, 8 Mbit/s: 15.0 s frozen and 5 encoder starts a play → 1.8–2.2 s and 0 | a false kick reloads the file at the same spot (~1 s, frame held) | no | **fewer** |
| F | A seek less than 0.3 s before its segment's end lands on the next segment's start (hls.js's 0.25-s look-up tolerance otherwise loads the wrong one first) | player `seekSnapped` | one segment fewer for that seek on a LAN; on a line the backtrack below still happens | at most 0.3 s later than the click | no | none |
| G | hls.js's emergency switch stands aside while a load's bytes have stopped (2 s) | player `PatientAbr._abandonRulesCheck` | Wi-Fi off 15 s, 8 Mbit/s: the estimate fell 7.4 → 3.0 Mbit/s and the stream went onto 480p/720p encodes (master and branch alike before G) — see the offline table | none | no | **fewer** |
| — | Seek-snap **prototype, off** (`localStorage aurora-seek-snap=1`): a timeline click outside the buffer lands on its segment's start | player `seekSnapped` | for elia (§6) | — | **yes** (lands up to 8 s earlier) | none |
| rig | `run.js --events seek/blip/cut/offline/restart`, `--busy N`; `round2.sh`, `events-report.js`, `loop-prof.js`, `loop-blocks.js`, `seek-backtrack.js`; `netctl.js` off/freeze | `tools/stream-net-rig/` | — | — | — | — |

Tried and taken out again, measured: holding the HEVC copy of a two-codec ladder through a seek's refill
(`c57edb62`, reverted by `7507448c`) and holding by the busiest rate (`5430c3f7`, replaced by `e119a747`): both
made far seeks on the HEVC film 2.5–3.5× slower or flipped the H.264 film between encodes.

**Found, not fixed — the reason far seeks take 4–8 s on a good line.** With segments played as they arrive
(progressive, which the ttff round turned on for the first frame), hls.js, after a far seek, reads the first chunk
of the target segment, marks its opening frames as dropped and goes back for the WHOLE previous segment ("backtrack"),
then asks for the target segment again: two to three segments for one seek (8 Mbit/s: 133 kB, then 2.2 MB, then
1.9 MB: 5.7 s; with progressive off the same seek fetches one segment and takes ~2.3 s). Turning progressive off
for the seek alone does not help (the transmuxer in its worker keeps the setting it was created with; on the main
thread the opening group of pictures is dropped and the playhead jumps 6 s). The repro is
`node tools/stream-net-rig/seek-backtrack.js [--progressive 0] [--worker 0]`. The next round's best seek gain:
a far seek rebuilt on a non-progressive hls.js instance, or a patch to hls.js's backtrack test — both need
care (a rebuild resets the element; a patch is a fork of a vendored file).

### The numbers, master → this branch

Same rig, same lines, same films (`mp4` plays as the file on a known-fast line and as the copy on 3 Mbit/s; `jit`
is the all-H.264 ladder; `hevc` the HEVC-copy-over-H.264 ladder). Medians of the plays; encoder starts are the sum
over all plays of the cell (tools/stream-net-rig/count-encodes.js: every ffmpeg the server starts with a video
encoder). "Stalled" counts every moment the clock stood still after the first frame, seek landings included;
"stalled outside seek landings" leaves them out. Before = master `6ef9d4db` (a frozen copy, `--tree`), after =
this branch: `e119a747` (A–F with B's final rule) for the seek, far-seek, drop, busy, phone and the file's
network-change cells, `95f68f1f` (all of it, with C's 15 s and G) for the ladder's network-change and the offline
cells. Each set ran alone on the machine (an earlier attempt that overlapped two rigs was thrown away).

#### Seeks — the standard set: → 10 s, a click at 50 %, ← 10 s, a click at 15 % (3 plays a cell)

### Plays (before-seek → final-seek)

| flavour | line | film | plays | first frame | stalled (count) | stalled outside seek landings | rebuffer ratio | avg height | at full height | encoder starts (all plays) | stuck at the end |
|---|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| web | 8M | jit | 3 / 3 | 0.54 s → **0.54 s** | 4.75 s → **7.74 s** (1 → **2**) | 0.00 s → **0.00 s** | 3.37% → **5.44%** | 779p → **800p** | 74% → **100%** | 6 → **0** | 0 → **0** |
| web | 8M | hevc | 3 / 3 | 0.56 s → **0.54 s** | 3.50 s → **3.49 s** (1 → **1**) | 0.00 s → **0.00 s** | 2.51% → **2.50%** | 917p → **917p** | 67% → **67%** | 12 → **12** | 0 → **0** |
| web | 8M | mp4 | 3 / 3 | 0.82 s → **0.82 s** | 7.24 s → **7.74 s** (2 → **3**) | 0.00 s → **0.00 s** | 5.24% → **5.55%** | 800p → **800p** | 100% → **100%** | 0 → **0** | 0 → **0** |
| web | 3M | jit | 3 / 3 | 1.04 s → **1.02 s** | 11.5 s → **12.3 s** (2 → **2**) | 0.00 s → **0.00 s** | 7.99% → **8.46%** | 508p → **510p** | 9% → **9%** | 18 → **21** | 0 → **0** |
| web | 3M | hevc | 3 / 3 | 0.72 s → **0.72 s** | 14.7 s → **14.8 s** (2 → **2**) | 0.00 s → **0.00 s** | 10.07% → **10.05%** | 480p → **480p** | 0% → **0%** | 18 → **18** | 0 → **0** |
| web | 3M | mp4 | 3 / 3 | 0.70 s → **0.70 s** | 29.2 s → **31.0 s** (5 → **5**) | 0.00 s → **0.00 s** | 18.28% → **19.21%** | 626p → **628p** | 46% → **46%** | 18 → **18** | 0 → **0** |

### Seeks — from the press to the first frame at the target (median)

| flavour | line | film | seek | inside the buffer | to the picture | to moving | stalled after |
|---|---|---|---|--:|--:|--:|--:|
| web | 8M | jit | seek +10@20 | 3/3 → 3/3 | 0.40 s → **0.16 s** | 1.66 s → **1.41 s** | 0.00 s → **0.00 s** |
| web | 8M | jit | seek 0.5@35 | 0/3 → 0/3 | 5.21 s → **6.08 s** | 6.30 s → **6.99 s** | 4.75 s → **5.74 s** |
| web | 8M | jit | seek -10@55 | 3/3 → 3/3 | 0.27 s → **0.45 s** | 1.36 s → **1.63 s** | 0.00 s → **0.00 s** |
| web | 8M | jit | seek 0.15@70 | 3/3 → 0/3 | 0.29 s → **2.04 s** | 2.00 s → **3.76 s** | 0.00 s → **2.00 s** |
| web | 8M | hevc | seek +10@20 | 3/3 → 3/3 | 0.37 s → **0.12 s** | 1.42 s → **1.17 s** | 0.00 s → **0.00 s** |
| web | 8M | hevc | seek 0.5@35 | 0/3 → 0/3 | 3.92 s → **3.65 s** | 5.07 s → **4.81 s** | 3.50 s → **3.49 s** |
| web | 8M | hevc | seek -10@55 | 3/3 → 3/3 | 0.31 s → **0.01 s** | 1.40 s → **1.14 s** | 0.00 s → **0.00 s** |
| web | 8M | hevc | seek 0.15@70 | 3/3 → 3/3 | 0.48 s → **0.22 s** | 2.23 s → **2.01 s** | 0.00 s → **0.00 s** |
| web | 8M | mp4 | seek +10@20 | 3/3 → 3/3 | 0.27 s → **0.01 s** | 1.33 s → **1.10 s** | 0.00 s → **0.00 s** |
| web | 8M | mp4 | seek 0.5@35 | 0/3 → 0/3 | 0.88 s → **0.77 s** | 2.19 s → **2.14 s** | 0.50 s → **0.74 s** |
| web | 8M | mp4 | seek -10@55 | 3/3 → 3/3 | 2.86 s → **2.90 s** | 4.03 s → **4.02 s** | 2.50 s → **2.99 s** |
| web | 8M | mp4 | seek 0.15@70 | 0/3 → 0/3 | 4.73 s → **4.07 s** | 6.63 s → **5.97 s** | 4.50 s → **4.00 s** |
| web | 3M | jit | seek +10@20 | 3/3 → 3/3 | 0.32 s → **0.07 s** | 1.44 s → **1.20 s** | 0.00 s → **0.00 s** |
| web | 3M | jit | seek 0.5@35 | 0/3 → 0/3 | 8.23 s → **8.64 s** | 9.65 s → **9.70 s** | 7.99 s → **8.49 s** |
| web | 3M | jit | seek -10@55 | 3/3 → 3/3 | 0.30 s → **0.06 s** | 1.57 s → **1.11 s** | 0.00 s → **0.00 s** |
| web | 3M | jit | seek 0.15@70 | 0/3 → 0/3 | 3.82 s → **3.82 s** | 5.65 s → **5.58 s** | 3.50 s → **3.75 s** |
| web | 3M | hevc | seek +10@20 | 3/3 → 3/3 | 0.34 s → **0.09 s** | 1.46 s → **1.18 s** | 0.00 s → **0.00 s** |
| web | 3M | hevc | seek 0.5@35 | 0/3 → 0/3 | 10.6 s → **10.6 s** | 11.8 s → **11.8 s** | 10.2 s → **10.5 s** |
| web | 3M | hevc | seek -10@55 | 3/3 → 3/3 | 0.34 s → **0.09 s** | 1.48 s → **1.19 s** | 0.00 s → **0.00 s** |
| web | 3M | hevc | seek 0.15@70 | 0/3 → 0/3 | 4.83 s → **4.55 s** | 6.50 s → **6.26 s** | 4.50 s → **4.50 s** |
| web | 3M | mp4 | seek +10@20 | 0/3 → 0/3 | 3.98 s → **3.99 s** | 5.25 s → **5.05 s** | 3.75 s → **3.75 s** |
| web | 3M | mp4 | seek 0.5@35 | 0/3 → 0/3 | 18.7 s → **18.1 s** | 19.8 s → **33.1 s** | 18.0 s → **18.5 s** |
| web | 3M | mp4 | seek -10@55 | 0/3 → 0/3 | 2.67 s → **2.66 s** | 3.75 s → **4.20 s** | 2.25 s → **2.50 s** |
| web | 3M | mp4 | seek 0.15@70 | 0/3 → 0/3 | 5.79 s → **6.04 s** | 7.66 s → **7.81 s** | 5.25 s → **6.00 s** |

#### Far seeks — four clicks outside the buffer a play (23 %, 62 %, 37 %, 81 %; 2 plays a cell)

### Plays (far-before → far-after)

| flavour | line | film | plays | first frame | stalled (count) | stalled outside seek landings | rebuffer ratio | avg height | at full height | encoder starts (all plays) | stuck at the end |
|---|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| web | 8M | jit | 2 / 2 | 0.57 s → **0.57 s** | 15.4 s → **25.0 s** (4 → **4**) | 0.00 s → **0.00 s** | 2.47% → **3.99%** | 679p → **800p** | 42% → **100%** | 26 → **0** | 0 → **0** |
| web | 8M | hevc | 2 / 2 | 0.54 s → **0.54 s** | 16.6 s → **26.1 s** (4 → **4**) | 0.00 s → **0.00 s** | 2.69% → **4.19%** | 725p → **772p** | 25% → **28%** | 21 → **21** | 0 → **0** |
| web | 8M | mp4 | 2 / 2 | 0.82 s → **0.81 s** | 20.9 s → **21.7 s** (4 → **4**) | 0.00 s → **0.00 s** | 3.35% → **3.49%** | 800p → **800p** | 100% → **100%** | 0 → **0** | 0 → **0** |
| web | 3M | jit | 2 / 2 | 1.02 s → **1.00 s** | 40.0 s → **37.2 s** (4 → **4**) | 0.00 s → **0.20 s** | 6.27% → **5.84%** | 524p → **522p** | 14% → **13%** | 16 → **16** | 0 → **0** |
| web | 3M | hevc | 2 / 2 | 0.72 s → **0.71 s** | 44.2 s → **45.6 s** (4 → **4**) | 0.00 s → **0.00 s** | 6.95% → **7.17%** | 480p → **480p** | 0% → **0%** | 20 → **20** | 0 → **2** |
| web | 3M | mp4 | 2 / 2 | 0.70 s → **0.70 s** | 46.2 s → **40.0 s** (5.5 → **5**) | 17.1 s → **17.1 s** | 7.22% → **6.24%** | 612p → **592p** | 42% → **35%** | 9 → **10** | 0 → **0** |

### Seeks — from the press to the first frame at the target (median)

| flavour | line | film | seek | inside the buffer | to the picture | to moving | stalled after |
|---|---|---|---|--:|--:|--:|--:|
| web | 8M | jit | seek 0.23@20 | 0/2 → 0/2 | 5.45 s → **8.40 s** | 6.74 s → **9.63 s** | 5.12 s → **8.37 s** |
| web | 8M | jit | seek 0.62@38 | 0/2 → 0/2 | 3.55 s → **7.14 s** | 4.68 s → **8.34 s** | 3.12 s → **6.87 s** |
| web | 8M | jit | seek 0.37@56 | 0/2 → 0/2 | 3.87 s → **1.74 s** | 5.08 s → **2.98 s** | 3.50 s → **1.50 s** |
| web | 8M | jit | seek 0.81@74 | 0/2 → 0/2 | 4.04 s → **8.32 s** | 5.66 s → **9.89 s** | 3.62 s → **8.24 s** |
| web | 8M | hevc | seek 0.23@20 | 0/2 → 0/2 | 2.59 s → **2.34 s** | 4.01 s → **3.76 s** | 2.36 s → **2.49 s** |
| web | 8M | hevc | seek 0.62@38 | 0/2 → 0/2 | 3.90 s → **10.2 s** | 5.06 s → **11.3 s** | 3.50 s → **9.88 s** |
| web | 8M | hevc | seek 0.37@56 | 0/2 → 0/2 | 3.25 s → **1.92 s** | 4.54 s → **3.15 s** | 2.88 s → **1.75 s** |
| web | 8M | hevc | seek 0.81@74 | 0/2 → 0/2 | 8.23 s → **12.1 s** | 9.78 s → **13.6 s** | 7.87 s → **12.0 s** |
| web | 8M | mp4 | seek 0.23@20 | 0/2 → 0/2 | 4.06 s → **4.07 s** | 5.46 s → **5.44 s** | 3.62 s → **4.00 s** |
| web | 8M | mp4 | seek 0.62@38 | 0/2 → 0/2 | 7.19 s → **8.20 s** | 8.55 s → **9.52 s** | 6.87 s → **8.12 s** |
| web | 8M | mp4 | seek 0.37@56 | 0/2 → 0/2 | 4.65 s → **4.38 s** | 5.94 s → **5.60 s** | 4.25 s → **4.25 s** |
| web | 8M | mp4 | seek 0.81@74 | 0/2 → 0/2 | 6.56 s → **5.51 s** | 8.22 s → **7.29 s** | 6.12 s → **5.37 s** |
| web | 3M | jit | seek 0.23@20 | 0/2 → 0/2 | 11.8 s → **11.9 s** | 13.3 s → **13.4 s** | 11.7 s → **12.1 s** |
| web | 3M | jit | seek 0.62@38 | 0/2 → 0/2 | 12.5 s → **12.7 s** | 13.7 s → **13.9 s** | 12.1 s → **12.6 s** |
| web | 3M | jit | seek 0.37@56 | 0/2 → 0/2 | 5.20 s → **3.31 s** | 6.68 s → **4.83 s** | 5.00 s → **3.50 s** |
| web | 3M | jit | seek 0.81@74 | 0/2 → 0/2 | 11.7 s → **9.27 s** | 13.3 s → **10.9 s** | 11.1 s → **9.00 s** |
| web | 3M | hevc | seek 0.23@20 | 0/2 → 0/2 | 9.45 s → **9.40 s** | 10.7 s → **10.7 s** | 9.12 s → **9.25 s** |
| web | 3M | hevc | seek 0.62@38 | 0/2 → 0/2 | 15.2 s → **15.4 s** | 16.4 s → **16.5 s** | 14.7 s → **15.1 s** |
| web | 3M | hevc | seek 0.37@56 | 0/2 → 0/2 | 4.99 s → **3.57 s** | 6.20 s → **4.70 s** | 4.62 s → **3.38 s** |
| web | 3M | hevc | seek 0.81@74 | 0/2 → 0/2 | 16.1 s → **18.1 s** | 17.8 s → **19.7 s** | 15.7 s → **17.9 s** |
| web | 3M | mp4 | seek 0.23@20 | 0/2 → 0/2 | – → **–** (missed 2→2) | – → **–** | 17.5 s → **17.6 s** |
| web | 3M | mp4 | seek 0.62@38 | 0/2 → 0/2 | 10.1 s → **9.66 s** | 11.5 s → **10.7 s** | 10.5 s → **9.50 s** |
| web | 3M | mp4 | seek 0.37@56 | 0/2 → 0/2 | 5.70 s → **6.21 s** | 6.89 s → **7.35 s** | 5.25 s → **5.88 s** |
| web | 3M | mp4 | seek 0.81@74 | 0/2 → 0/2 | 13.3 s → **7.05 s** | 14.8 s → **8.53 s** | 13.0 s → **7.00 s** |

#### A Wi-Fi drop (20 s, every packet lost both ways) and a network change (10 s, every open connection dead for good) — the ladder film, all of C and G (`95f68f1f`); master re-run alone

### Plays (master-net → final5-net)

| flavour | line | film | plays | first frame | stalled (count) | stalled outside seek landings | rebuffer ratio | avg height | at full height | encoder starts (all plays) | stuck at the end |
|---|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| web | 8M | jit (blip 20) | 2 / 2 | 0.57 s → **0.58 s** | 7.26 s → **3.25 s** (1 → **1**) | 7.26 s → **3.25 s** | 7.34% → **3.28%** | 695p → **800p** | 67% → **100%** | 4 → **0** | 0 → **0** |
| web | 3M | jit (blip 20) | 2 / 2 | 1.04 s → **1.01 s** | 20.9 s → **16.9 s** (1 → **1**) | 20.9 s → **16.9 s** | 21.21% → **17.16%** | 513p → **511p** | 10% → **10%** | 6 → **6** | 0 → **0** |
| web | 8M | jit (cut 10) | 2 / 2 | 0.58 s → **0.57 s** | 40.9 s → **0.00 s** (1 → **0**) | 40.9 s → **0.00 s** | 41.15% → **0.00%** | 650p → **800p** | 53% → **100%** | 8 → **0** | 0 → **0** |
| web | 3M | jit (cut 10) | 2 / 2 | 1.02 s → **1.01 s** | 53.8 s → **16.7 s** (1 → **1**) | 53.8 s → **16.7 s** | 54.43% → **16.97%** | 537p → **511p** | 18% → **10%** | 4 → **6** | 0 → **0** |

### Line and server events (median; "back to moving" = the line or server back → the clock moving again, 0 = the buffer carried it)

| flavour | line | film | event | held ahead | out for | stalled (count) | back to moving |
|---|---|---|---|--:|--:|--:|--:|
| web | 8M | jit (blip 20) | blip 20@10 | 19 s → **19 s** | 20.0 s | 7.26 s → **3.25 s** (1 → **1**) | 3.38 s → **1.50 s** |
| web | 3M | jit (blip 20) | blip 20@10 | 6 s → **7 s** | 20.0 s | 20.9 s → **16.9 s** (1 → **1**) | 9.01 s → **5.21 s** |
| web | 8M | jit (cut 10) | cut 10@10 | 19 s → **19 s** | 10.0 s | 40.9 s → **0.00 s** (1 → **0**) | 0.00 s → **0.00 s** |
| web | 3M | jit (cut 10) | cut 10@10 | 6 s → **6 s** | 10.1 s | 53.8 s → **16.7 s** (1 → **1**) | 50.2 s → **12.9 s** |

#### The same for the film played as its file (8 Mbit/s) and the copy-first MP4 (3 Mbit/s) — `e119a747`

### Plays (master-net → final-net)

| flavour | line | film | plays | first frame | stalled (count) | stalled outside seek landings | rebuffer ratio | avg height | at full height | encoder starts (all plays) | stuck at the end |
|---|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| web | 8M | jit (blip 20) | 2 / 2 | 0.57 s → **0.57 s** | 7.26 s → **3.12 s** (1 → **1**) | 7.26 s → **3.12 s** | 7.34% → **3.14%** | 695p → **800p** | 67% → **100%** | 4 → **0** | 0 → **0** |
| web | 8M | mp4 (blip 20) | 2 / 2 | 0.82 s → **0.82 s** | 0.00 s → **0.00 s** (0 → **0**) | 0.00 s → **0.00 s** | 0.00% → **0.00%** | 800p → **800p** | 100% → **100%** | 0 → **0** | 0 → **0** |
| web | 3M | jit (blip 20) | 2 / 2 | 1.04 s → **1.01 s** | 20.9 s → **22.6 s** (1 → **1.5**) | 20.9 s → **22.6 s** | 21.21% → **22.96%** | 513p → **514p** | 10% → **11%** | 6 → **6** | 0 → **0** |
| web | 3M | mp4 (blip 20) | 2 / 2 | 0.70 s → **0.70 s** | 21.7 s → **23.1 s** (2 → **2**) | 21.7 s → **23.1 s** | 22.39% → **23.82%** | 538p → **538p** | 18% → **18%** | 4 → **4** | 0 → **0** |
| web | 8M | jit (cut 10) | 2 / 2 | 0.58 s → **0.57 s** | 40.9 s → **0.00 s** (1 → **0**) | 40.9 s → **0.00 s** | 41.15% → **0.00%** | 650p → **800p** | 53% → **100%** | 8 → **0** | 0 → **0** |
| web | 8M | mp4 (cut 10) | 2 / 2 | 0.81 s → **0.84 s** | 15.0 s → **1.75 s** (2 → **1**) | 15.0 s → **1.75 s** | 15.22% → **1.80%** | 757p → **800p** | 73% → **100%** | 10 → **0** | 0 → **0** |
| web | 3M | jit (cut 10) | 2 / 2 | 1.02 s → **1.01 s** | 53.8 s → **61.9 s** (1 → **1**) | 53.8 s → **61.9 s** | 54.43% → **62.80%** | 537p → **550p** | 18% → **22%** | 4 → **4** | 0 → **0** |
| web | 3M | mp4 (cut 10) | 2 / 2 | 0.69 s → **0.70 s** | 56.7 s → **11.9 s** (1 → **1**) | 56.7 s → **11.9 s** | 57.58% → **11.99%** | 800p → **800p** | 100% → **100%** | 0 → **0** | 0 → **0** |

### Line and server events (median; "back to moving" = the line or server back → the clock moving again, 0 = the buffer carried it)

| flavour | line | film | event | held ahead | out for | stalled (count) | back to moving |
|---|---|---|---|--:|--:|--:|--:|
| web | 8M | jit (blip 20) | blip 20@10 | 19 s → **19 s** | 20.0 s | 7.26 s → **3.12 s** (1 → **1**) | 3.38 s → **1.51 s** |
| web | 8M | mp4 (blip 20) | blip 20@10 | 14 s → **14 s** | 20.0 s | 0.00 s → **0.00 s** (0 → **0**) | 0.00 s → **0.00 s** |
| web | 3M | jit (blip 20) | blip 20@10 | 6 s → **6 s** | 20.0 s | 20.9 s → **22.6 s** (1 → **1.5**) | 9.01 s → **10.4 s** |
| web | 3M | mp4 (blip 20) | blip 20@10 | 3 s → **3 s** | 20.0 s | 21.7 s → **23.1 s** (2 → **2**) | 1.80 s → **2.06 s** |
| web | 8M | jit (cut 10) | cut 10@10 | 19 s → **19 s** | 10.0 s | 40.9 s → **0.00 s** (1 → **0**) | 0.00 s → **0.00 s** |
| web | 8M | mp4 (cut 10) | cut 10@10 | 14 s → **14 s** | 10.1 s | 15.0 s → **2.24 s** (2 → **2**) | 0.00 s → **0.00 s** |
| web | 3M | jit (cut 10) | cut 10@10 | 6 s → **7 s** | 10.1 s | 53.8 s → **61.9 s** (1 → **1**) | 50.2 s → **58.4 s** |
| web | 3M | mp4 (cut 10) | cut 10@10 | 4 s → **3 s** | 10.0 s | 56.7 s → **11.9 s** (1 → **1**) | 50.2 s → **5.07 s** |

#### The device offline 15 s (Playwright's offline switch: requests fail at once, the online event fires) — `95f68f1f`

### Plays (before-offline → final5-offline)

| flavour | line | film | plays | first frame | stalled (count) | stalled outside seek landings | rebuffer ratio | avg height | at full height | encoder starts (all plays) | stuck at the end |
|---|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| web | 8M | jit (offline 15) | 2 / 2 | 0.57 s → **0.56 s** | 0.00 s → **0.00 s** (0 → **0**) | 0.00 s → **0.00 s** | 0.00% → **0.00%** | 709p → **800p** | 31% → **100%** | 8 → **0** | 0 → **0** |
| web | 8M | mp4 (offline 15) | 2 / 2 | 0.82 s → **0.81 s** | 0.00 s → **0.00 s** (0 → **0**) | 0.00 s → **0.00 s** | 0.00% → **0.00%** | 800p → **800p** | 100% → **100%** | 0 → **0** | 0 → **0** |
| web | 3M | jit (offline 15) | 2 / 2 | 1.07 s → **1.02 s** | 2.11 s → **2.00 s** (1 → **1**) | 2.11 s → **2.00 s** | 2.15% → **2.03%** | 507p → **506p** | 8% → **8%** | 6 → **6** | 0 → **0** |
| web | 3M | mp4 (offline 15) | 2 / 2 | 0.69 s → **0.70 s** | 7.25 s → **6.88 s** (2 → **2**) | 7.25 s → **6.88 s** | 7.37% → **6.98%** | 800p → **800p** | 100% → **100%** | 0 → **0** | 0 → **0** |

### Line and server events (median; "back to moving" = the line or server back → the clock moving again, 0 = the buffer carried it)

| flavour | line | film | event | held ahead | out for | stalled (count) | back to moving |
|---|---|---|---|--:|--:|--:|--:|
| web | 8M | jit (offline 15) | offline 15@10 | 19 s → **19 s** | 15.0 s | 0.00 s → **0.00 s** (0 → **0**) | 0.00 s → **0.00 s** |
| web | 8M | mp4 (offline 15) | offline 15@10 | 14 s → **14 s** | 15.0 s | 0.00 s → **0.00 s** (0 → **0**) | 0.00 s → **0.00 s** |
| web | 3M | jit (offline 15) | offline 15@10 | 7 s → **6 s** | 15.0 s | 2.11 s → **2.00 s** (1 → **1**) | 1.22 s → **1.09 s** |
| web | 3M | mp4 (offline 15) | offline 15@10 | 4 s → **3 s** | 15.0 s | 7.25 s → **6.88 s** (2 → **2**) | 0.00 s → **0.00 s** |

#### The mid-film drop (10 → 2 → 10 Mbit/s) from each film's busiest stretch — the ladder rules must not stall where master did not

### Plays (drop-before → drop-after)

| flavour | line | film | plays | first frame | stalled (count) | stalled outside seek landings | rebuffer ratio | avg height | at full height | encoder starts (all plays) | stuck at the end |
|---|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| web | drop | jit | 2 / 2 | 2.26 s → **2.22 s** | 1.25 s → **0.00 s** (0.5 → **0**) | 1.25 s → **0.00 s** | 0.77% → **0.00%** | 786p → **800p** | 94% → **100%** | 6 → **4** | 0 → **0** |
| web | drop | hevc | 2 / 2 | 1.16 s → **1.36 s** | 0.00 s → **0.00 s** (0 → **0**) | 0.00 s → **0.00 s** | 0.00% → **0.00%** | 806p → **805p** | 53% → **54%** | 6 → **6** | 0 → **0** |
| web | drop | mp4 | 2 / 2 | 2.36 s → **2.88 s** | 0.00 s → **0.00 s** (0 → **0**) | 0.00 s → **0.00 s** | 0.00% → **0.00%** | 800p → **800p** | 100% → **100%** | 0 → **0** | 0 → **0** |

#### A busy server: 4 other viewers on copies of other films, one of them on the 720p encode (their encodes are in the count: 2 a play)

### Plays (before-busy → final-busy)

| flavour | line | film | plays | first frame | stalled (count) | stalled outside seek landings | rebuffer ratio | avg height | at full height | encoder starts (all plays) | stuck at the end |
|---|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| web | 8M | jit | 2 / 2 | 0.81 s → **0.84 s** | 3.50 s → **4.25 s** (1 → **1**) | 0.00 s → **0.12 s** | 0.83% → **1.01%** | 753p → **800p** | 83% → **100%** | 14 → **4** | 0 → **0** |
| web | 8M | mp4 | 2 / 2 | 0.88 s → **0.89 s** | 0.00 s → **0.00 s** (0 → **0**) | 0.00 s → **0.00 s** | 0.00% → **0.00%** | 800p → **800p** | 100% → **100%** | 4 → **4** | 0 → **0** |
| web | 8M | hevc | 2 / 2 | 0.62 s → **0.63 s** | 3.25 s → **3.49 s** (1 → **1**) | 0.00 s → **0.00 s** | 0.77% → **0.83%** | 817p → **816p** | 36% → **35%** | 12 → **12** | 0 → **0** |

### Seeks — from the press to the first frame at the target (median)

| flavour | line | film | seek | inside the buffer | to the picture | to moving | stalled after |
|---|---|---|---|--:|--:|--:|--:|
| web | 8M | jit | seek 0.5@30 | 0/2 → 0/2 | 3.94 s → **4.30 s** | 5.19 s → **5.42 s** | 3.50 s → **4.25 s** |
| web | 8M | mp4 | seek 0.5@30 | 0/2 → 0/2 | 0.81 s → **0.38 s** | 2.02 s → **1.61 s** | 0.25 s → **0.25 s** |
| web | 8M | hevc | seek 0.5@30 | 0/2 → 0/2 | 3.71 s → **3.59 s** | 4.83 s → **4.70 s** | 3.25 s → **3.49 s** |

#### Android Chrome (a phone's user agent and screen, hls.js) and the iPhone stand-in (Chrome's native HLS, iPhone user agent)

### Plays (before-android → final-android)

| flavour | line | film | plays | first frame | stalled (count) | stalled outside seek landings | rebuffer ratio | avg height | at full height | encoder starts (all plays) | stuck at the end |
|---|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| android | 8M | jit (blip 10) | 2 / 2 | 0.58 s → **0.57 s** | 6.12 s → **8.12 s** (1 → **2**) | 0.00 s → **0.00 s** | 4.34% → **5.76%** | 779p → **800p** | 74% → **100%** | 5 → **0** | 0 → **0** |
| android | 8M | mp4 (blip 10) | 2 / 2 | 0.85 s → **0.82 s** | 7.87 s → **7.25 s** (2.5 → **2.5**) | 0.00 s → **1.27 s** | 5.66% → **5.21%** | 800p → **800p** | 100% → **100%** | 0 → **0** | 0 → **0** |

### Seeks — from the press to the first frame at the target (median)

| flavour | line | film | seek | inside the buffer | to the picture | to moving | stalled after |
|---|---|---|---|--:|--:|--:|--:|
| android | 8M | jit (blip 10) | seek +10@20 | 2/2 → 2/2 | 0.32 s → **0.06 s** | 1.39 s → **1.14 s** | 0.00 s → **0.00 s** |
| android | 8M | jit (blip 10) | seek 0.5@35 | 0/2 → 0/2 | 6.45 s → **6.14 s** | 7.86 s → **7.06 s** | 6.12 s → **5.99 s** |
| android | 8M | jit (blip 10) | seek -10@55 | 2/2 → 2/2 | 0.60 s → **0.41 s** | 1.86 s → **1.64 s** | 0.25 s → **0.00 s** |
| android | 8M | jit (blip 10) | seek 0.15@70 | 2/2 → 0/2 | 1.13 s → **2.88 s** | 3.77 s → **5.43 s** | 0.13 s → **2.13 s** |
| android | 8M | mp4 (blip 10) | seek +10@20 | 2/2 → 2/2 | 0.27 s → **0.02 s** | 1.33 s → **1.09 s** | 0.00 s → **0.00 s** |
| android | 8M | mp4 (blip 10) | seek 0.5@35 | 0/2 → 0/2 | 1.03 s → **0.74 s** | 2.22 s → **2.03 s** | 0.62 s → **0.62 s** |
| android | 8M | mp4 (blip 10) | seek -10@55 | 2/2 → 2/2 | 4.69 s → **3.85 s** | 6.00 s → **5.08 s** | 4.37 s → **3.88 s** |
| android | 8M | mp4 (blip 10) | seek 0.15@70 | 0/2 → 0/2 | 4.21 s → **3.59 s** (missed 0→1) | 6.90 s → **6.22 s** | 3.12 s → **3.00 s** |

### Line and server events (median; "back to moving" = the line or server back → the clock moving again, 0 = the buffer carried it)

| flavour | line | film | event | held ahead | out for | stalled (count) | back to moving |
|---|---|---|---|--:|--:|--:|--:|
| android | 8M | jit (blip 10) | blip 10@85 | 47 s → **49 s** | 10.1 s | 0.00 s → **0.00 s** (0 → **0**) | 0.00 s → **0.00 s** |
| android | 8M | mp4 (blip 10) | blip 10@85 | 2 s → **2 s** | 10.1 s | 0.00 s → **0.00 s** (0 → **0**) | 0.00 s → **0.00 s** |

### Plays (before-iphone → final-iphone)

| flavour | line | film | plays | first frame | stalled (count) | stalled outside seek landings | rebuffer ratio | avg height | at full height | encoder starts (all plays) | stuck at the end |
|---|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| iphone | 8M | jit (blip 10) | 2 / 2 | 2.56 s → **2.56 s** | 15.1 s → **15.3 s** (5.5 → **6**) | 4.25 s → **5.50 s** | 10.93% → **11.02%** | 800p → **800p** | 100% → **100%** | 0 → **0** | 0 → **0** |

### Seeks — from the press to the first frame at the target (median)

| flavour | line | film | seek | inside the buffer | to the picture | to moving | stalled after |
|---|---|---|---|--:|--:|--:|--:|
| iphone | 8M | jit (blip 10) | seek +10@20 | 0/2 → 0/2 | 1.29 s → **1.19 s** | 2.89 s → **2.42 s** | 1.25 s → **1.26 s** |
| iphone | 8M | jit (blip 10) | seek 0.5@35 | 0/2 → 0/2 | 3.56 s → **3.18 s** | 6.10 s → **5.96 s** | 4.62 s → **4.62 s** |
| iphone | 8M | jit (blip 10) | seek -10@55 | 2/2 → 2/2 | 0.26 s → **0.03 s** | 1.41 s → **1.14 s** | 0.00 s → **0.00 s** |
| iphone | 8M | jit (blip 10) | seek 0.15@70 | 0/2 → 0/2 | 5.76 s → **5.37 s** | 9.37 s → **8.95 s** | 5.50 s → **5.37 s** |

### Line and server events (median; "back to moving" = the line or server back → the clock moving again, 0 = the buffer carried it)

| flavour | line | film | event | held ahead | out for | stalled (count) | back to moving |
|---|---|---|---|--:|--:|--:|--:|
| iphone | 8M | jit (blip 10) | blip 10@85 | 9 s → **8 s** | 10.1 s | 3.75 s → **4.01 s** (1 → **1**) | 2.41 s → **2.32 s** |

#### The seek-snap prototype (off; for elia): far seeks, branch → branch with `aurora-seek-snap=1`. "To the picture" counts to the first frame AT the click; snapped, the picture comes earlier but before the click — read "stalled after" (the clock standing still after the click)

### Plays (far-after → far-snap)

| flavour | line | film | plays | first frame | stalled (count) | stalled outside seek landings | rebuffer ratio | avg height | at full height | encoder starts (all plays) | stuck at the end |
|---|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| web | 8M | jit | 2 / 2 | 0.57 s → **0.57 s** | 25.0 s → **18.9 s** (4 → **3.5**) | 0.00 s → **0.00 s** | 3.99% → **3.05%** | 800p → **800p** | 100% → **100%** | 0 → **0** | 0 → **0** |
| web | 8M | hevc | 2 / 2 | 0.54 s → **0.55 s** | 26.1 s → **24.7 s** (4 → **4**) | 0.00 s → **0.00 s** | 4.19% → **4.02%** | 772p → **748p** | 28% → **28%** | 21 → **26** | 0 → **0** |
| web | 8M | mp4 | 2 / 2 | 0.81 s → **0.81 s** | 21.7 s → **22.4 s** (4 → **4**) | 0.00 s → **0.00 s** | 3.49% → **3.59%** | 800p → **800p** | 100% → **100%** | 0 → **0** | 0 → **0** |
| web | 3M | jit | 2 / 2 | 1.00 s → **1.02 s** | 37.2 s → **31.2 s** (4 → **4**) | 0.20 s → **0.00 s** | 5.84% → **4.96%** | 522p → **518p** | 13% → **12%** | 16 → **16** | 0 → **0** |
| web | 3M | hevc | 2 / 2 | 0.71 s → **0.72 s** | 45.6 s → **38.7 s** (4 → **4**) | 0.00 s → **0.00 s** | 7.17% → **6.17%** | 480p → **480p** | 0% → **0%** | 20 → **20** | 2 → **0** |
| web | 3M | mp4 | 2 / 2 | 0.70 s → **0.70 s** | 40.0 s → **34.0 s** (5 → **6**) | 17.1 s → **2.41 s** | 6.24% → **5.43%** | 592p → **591p** | 35% → **35%** | 10 → **10** | 0 → **0** |

### Seeks — from the press to the first frame at the target (median)

| flavour | line | film | seek | inside the buffer | to the picture | to moving | stalled after |
|---|---|---|---|--:|--:|--:|--:|
| web | 8M | jit | seek 0.23@20 | 0/2 → 0/2 | 8.40 s → **11.6 s** | 9.63 s → **14.1 s** | 8.37 s → **5.50 s** |
| web | 8M | jit | seek 0.62@38 | 0/2 → 0/2 | 7.14 s → **8.72 s** | 8.34 s → **11.4 s** | 6.87 s → **5.75 s** |
| web | 8M | jit | seek 0.37@56 | 0/2 → 0/2 | 1.74 s → **1.33 s** | 2.98 s → **3.90 s** | 1.50 s → **0.62 s** |
| web | 8M | jit | seek 0.81@74 | 0/2 → 0/2 | 8.32 s → **9.09 s** | 9.89 s → **11.7 s** | 8.24 s → **7.12 s** |
| web | 8M | hevc | seek 0.23@20 | 0/2 → 0/2 | 2.34 s → **6.00 s** | 3.76 s → **8.61 s** | 2.49 s → **3.13 s** |
| web | 8M | hevc | seek 0.62@38 | 0/2 → 0/2 | 10.2 s → **13.6 s** | 11.3 s → **16.1 s** | 9.88 s → **7.49 s** |
| web | 8M | hevc | seek 0.37@56 | 0/2 → 0/2 | 1.92 s → **3.35 s** | 3.15 s → **5.96 s** | 1.75 s → **1.62 s** |
| web | 8M | hevc | seek 0.81@74 | 0/2 → 0/2 | 12.1 s → **17.4 s** | 13.6 s → **19.9 s** | 12.0 s → **12.5 s** |
| web | 8M | mp4 | seek 0.23@20 | 0/2 → 0/2 | 4.07 s → **3.87 s** | 5.44 s → **5.28 s** | 4.00 s → **3.62 s** |
| web | 8M | mp4 | seek 0.62@38 | 0/2 → 0/2 | 8.20 s → **7.12 s** | 9.52 s → **8.49 s** | 8.12 s → **7.12 s** |
| web | 8M | mp4 | seek 0.37@56 | 0/2 → 0/2 | 4.38 s → **5.30 s** | 5.60 s → **6.59 s** | 4.25 s → **5.25 s** |
| web | 8M | mp4 | seek 0.81@74 | 0/2 → 0/2 | 5.51 s → **6.39 s** | 7.29 s → **8.09 s** | 5.37 s → **6.37 s** |
| web | 3M | jit | seek 0.23@20 | 0/2 → 0/2 | 11.9 s → **14.6 s** | 13.4 s → **17.2 s** | 12.1 s → **8.50 s** |
| web | 3M | jit | seek 0.62@38 | 0/2 → 0/2 | 12.7 s → **13.3 s** | 13.9 s → **15.9 s** | 12.6 s → **10.2 s** |
| web | 3M | jit | seek 0.37@56 | 0/2 → 0/2 | 3.31 s → **4.59 s** | 4.83 s → **7.17 s** | 3.50 s → **3.87 s** |
| web | 3M | jit | seek 0.81@74 | 0/2 → 0/2 | 9.27 s → **10.7 s** | 10.9 s → **13.3 s** | 9.00 s → **8.62 s** |
| web | 3M | hevc | seek 0.23@20 | 0/2 → 0/2 | 9.40 s → **10.8 s** | 10.7 s → **13.4 s** | 9.25 s → **8.25 s** |
| web | 3M | hevc | seek 0.62@38 | 0/2 → 0/2 | 15.4 s → **18.0 s** | 16.5 s → **36.3 s** | 15.1 s → **12.0 s** |
| web | 3M | hevc | seek 0.37@56 | 0/2 → 0/2 | 3.57 s → **6.24 s** | 4.70 s → **8.85 s** | 3.38 s → **4.50 s** |
| web | 3M | hevc | seek 0.81@74 | 0/2 → 0/2 | 18.1 s → **18.8 s** | 19.7 s → **21.4 s** | 17.9 s → **14.0 s** |
| web | 3M | mp4 | seek 0.23@20 | 0/2 → 0/2 | – → **–** (missed 2→2) | – → **–** | 17.6 s → **15.7 s** |
| web | 3M | mp4 | seek 0.62@38 | 0/2 → 0/2 | 9.66 s → **9.99 s** | 10.7 s → **12.6 s** | 9.50 s → **4.74 s** |
| web | 3M | mp4 | seek 0.37@56 | 0/2 → 0/2 | 6.21 s → **7.02 s** | 7.35 s → **9.61 s** | 5.88 s → **3.88 s** |
| web | 3M | mp4 | seek 0.81@74 | 0/2 → 0/2 | 7.05 s → **14.6 s** | 8.53 s → **17.2 s** | 7.00 s → **9.75 s** |

---

## 4. The server under a busy house, and its delivery path

**Start under a busy server** (4 other viewers on copies of other films, one of them on the 720p encode, the
measured viewer on 8 Mbit/s): first frame 0.62–0.88 s against 0.54–0.82 s on an idle server — the encode budget
and the copy producers' priorities (earlier rounds) already keep a start from waiting on the house.

**The event loop while many people watch** (`tools/stream-net-rig/loop-prof.js`: a private instance, viewers
pulling jit streams the way hls.js does, a CPU profile of the server and its own `/healthz` loop figures):

| | worst block | 99th percentile | main thread busy |
|---|--:|--:|--:|
| 8 viewers (2 on encodes), steady (after the first 2 minutes), 240 s | **6.4 ms** | 3.3 ms | 0.9 % |
| 5 viewers (1 on an encode), a server just started | 1,120 ms | 134 ms | 10 % |

Steady, the delivery path costs the server almost nothing: segments go out by `sendFile`, the producers are
separate ffmpeg processes, and nothing on the hot path blocks. The only blocks found are **one-time, in a fresh
server's first two minutes**: modules loaded lazily when first used — the sign-in module at the first segment
(0.5 s), the health check loading the torrent engine ~60 s in (1.2 s), the drives module ~90 s in (0.8 s). After a
restart that is exactly when the household's players come back (for elia, #4). Windows only: `os.cpus()` takes
~200 ms per encode-budget sample on this PC (Linux reads it in a millisecond; nufurora.com is Linux).

**HTTP caching, keep-alive, disk reads**: already done by earlier rounds and left as they are — copy segments named
for the file's version are `immutable` for a day, playlists gzipped, keep-alive 75 s, 1 MB turn-taking disk reads.
A seek back into what the browser already fetched is answered from its cache.

**Server restart** (Admin → Update → Restart under the keeper, as an installed server): down 2.1–5.8 s; no viewer
stalled in any play, even with 3 s in hand (hls.js retried; the file's own range request came back by itself).
Nothing to build.

**The next episode and the title about to be pressed**: built in the ttff round (the title page, the hover on
Play and Up next warm the start; 0.8 s for an episode that starts by itself on a far line). Not measured again —
this rig's library has no shows; nothing in this round touches that path.

---

## 5. What the rig cannot show

- **iPhone Safari.** WebKit is not installed for Playwright on this PC (installing a browser build is a download,
  not done), and on Windows Playwright's WebKit has no native HLS anyway — AVPlayer's HLS exists only on Apple's
  own systems. The iPhone rows are **Chrome 158's own native HLS player with an iPhone user agent**, driving the
  player's native-HLS code path (single jit playlist, no hls.js). They show the player's side (the 250 ms debounce
  gone on in-buffer skips; the stall kick); they cannot show what AVPlayer buffers, how it retries, or how it reacts
  to a network change. None of C, D, E apply there (no hls.js; native HLS is not a file); idea #5 is for a real phone.
- **Android Chrome** is desktop Chrome with a phone's user agent and screen: the same hls.js path, not a phone's
  radio, memory or decoder.
- **HTTP/2.** Production reaches Caddy over HTTP/2 (one connection for everything); the rig is HTTP/1.1 (six
  connections). The silent-load watch and the file kick ask again on a new request; whether Chrome then also opens
  a new connection when the H2 one has died silently is not shown here (idea #6).
- **Real Wi-Fi.** "blip" is every packet lost both ways on the shaped link, "cut" makes every connection open at
  that moment a black hole for good (a router that forgot them), "offline" is Playwright's offline switch (requests
  fail at once and the browser's online/offline events fire). A laptop's own Wi-Fi switching off also makes Chrome
  drop its sockets — the case between them.
- **Plays per cell.** 2–3 per cell; lossy and outage cells vary from play to play. The deciding ones are 3 (seeks)
  and 2 × 2 lines × 2 films (outages); treat a difference under ~1 s as noise.
- **The measured viewer's line only.** The busy-server viewers pull straight from the instance, not through a line.

---

## 6. For elia — the visible or risky ideas, ranked by what they would buy

| # | Idea | What it would buy (measured where it says so) | Cost | Risk | What a viewer sees | Encoding |
|---|---|---|---|---|---|---|
| 1 | **BBR on nufurora.com** (round 1; Admin → Server → Network for streaming, one press) | the biggest single gain on lossy far lines: one connection at 1 % loss 2.9 → 18.8 Mbit/s; it also shortens every recovery measured here (TCP's back-off after an outage is CUBIC's) | 5 min | low, one Undo | nothing (fewer stops) | none |
| 2 | **Decide the seek hold (B)** — built and on, with an off switch (`localStorage aurora-seek-hold=0` on a device) | on the H.264 ladder, 8 Mbit/s: no encoder for a seek or an outage (26 → 0 over 2 plays of 4 far seeks; 6 → 0 in the standard set) and the film's own picture 100 % of the time instead of 42–74 % | — | low | **each far seek there lands later: 3.6–5.5 s → 6–8.4 s** (it waits on the film's own segment, not a small fresh encode). Turning it off brings back master's faster-but-encoded far seeks | fewer with it on |
| 3 | **Fix hls.js's backtrack after a far seek** (found here; §3) | a far seek on 8 Mbit/s: ~5.7 s → ~2.3 s measured with progressive loading off; with B it would make the copy's far seek fast as well | M (a non-progressive instance for the seek, or a patch to the vendored hls.js) | medium (a rebuild resets the element; a patch is a fork) | nothing (sooner) | none |
| 4 | **A timeline click outside the buffer lands on the scene's keyframe** (the prototype, `aurora-seek-snap=1`) | far seeks: the time the picture stands still after the click falls in most cells (8 Mbit/s H.264 ladder 8.4 → 5.5 s and 6.9 → 5.8 s; 3 Mbit/s MP4 9.5 → 4.7 s; table in §3) — modest, because hls.js's backtrack (§3) still fetches the previous segment; fix that first | S (built, off) | low | **the picture starts up to 8 s (median ~half a segment, 3–5 s) before where the click was** — the way most players' "fast seek" behaves. Skips (±10 s) stay exact | none |
| 5 | **Copy-first for every film the browser plays as its file, also on lines known to be fast** (round 1 kept the file there) | a file holds 2–6 s; the copy ~100 s. Here a 20-s Wi-Fi drop: the file on 3 Mbit/s stalled 22 s, every time; the copy rides out what its buffer holds. Seeks inside the copy are hls.js's. | S (a rule in `copyBeatsFile`) | medium: more viewers on jit (one ffmpeg each for the sound) | **5.1 sound in an MP4 becomes stereo AAC 192k** (as every MKV film already is); a few hundred ms more to the first frame on a LAN | none (the picture is copied) |
| 6 | **After a server restart, load the modules it otherwise loads in its first two minutes** | a fresh server blocked its event loop 0.5 s at the first segment (sign-in module), 1.2 s at ~60 s (the health check loads the torrent engine), 0.8 s at ~90 s (the drives module) — every viewer's request waits through those. Measured with `loop-prof.js`. | S | the health check's torrent load is the torrent pipeline's neighbour: elia's call | nothing | none |
| 7 | **iPhone: the native-HLS kick sooner** (today a frozen native stream is seeked in place after 20 s, re-pointed after 45 s) | AVPlayer has no loader to watch; a network change on a phone is the iPhone's most common freeze. 20 s → 8 s would match the website's new 8-s watch. | S | unknown on a real iPhone (Chrome's native HLS is not AVPlayer); test on the phone first | nothing | none |
| 8 | **Check once that a dead HTTP/2 connection recovers on nufurora.com** | production speaks HTTP/2 through Caddy: ONE connection carries everything. The rig is HTTP/1.1; the new watchdogs (C, E) ask again on a new request, which Chrome may put on the same dead H2 connection until it notices. One test: a laptop playing, Wi-Fi off 10 s and on, a router restart; DevTools → Network: do segments flow within ~10 s? | 10 min | none | nothing | none |
| 9 | **Thin lines (≈3 Mbit/s) seek slowly whatever we do** | far seeks there take 4–19 s: the copy's segment from its keyframe to the spot is megabytes, and the lighter rung is an encode the server must start. Only short segments with frequent keyframes (prepared lighter rungs) remove that — **encoding, which elia ruled out**; listed so the limit is known, not proposed | — | — | — | would add encoding |

Not proposed: replacing hls.js's ABR with a buffer-based one (BBA/BOLA). The failures measured here were not the
ABR's model but moments it misread (a seek, an outage) — fixed at those moments. A buffer-based rule that steps down
sooner would mean more encodes on this server.

---

## 7. Tests and commits

Raw rows (every play, with its timeline, marks, requests and encoder list): `docs/qa/streaming-round-2/data/*.jsonl`;
tables again with `node tools/stream-net-rig/events-report.js <before> <after>` (copy the files into
`tools/stream-net-rig/.runs/` first). The matrix: `sh tools/stream-net-rig/round2.sh <label> [--tree <frozen tree>]`.
Earlier attempts thrown away (two rigs overlapped, or a rule since replaced) are not in `data/`.


**Root suite** (`npm test`, in the worktree, alone on the machine after the rig): **3035 tests, 3002 pass, 0 fail,
33 skipped.** (An earlier run during a rig play had one image-variant timing flake, green alone twice.)

**New tests**
- `test/playstart.test.js`: `seekHold` (the hold, the headroom, the 4-s fetch at the average, one codec only, the
  viewer's cap, an unknown length).
- `test/ui/seek-now.test.js`: an in-buffer skip reaches the element < 150 ms after the press, three in a row add
  up; a timeline click < 150 ms; a segment that gets no answer is asked for again 7–13 s later, on the same rung,
  with no step-down. **Red on master** (255 ms, 266 ms, never asked again), green here.
- `test/ui/back-online.test.js`: back online, the next segment is asked for < 1.5 s later. **Red on master.**
- `test/ui/file-silent.test.js`: a direct-play file whose bytes stop is opened again at the same spot with no
  step-down, and plays on. **Red on master** (no kick in 40 s).
Each new file run 3× green through `docs/agent-briefs/ui-lock.js run --short`.

**Touched behaviour, existing browser tests** (ui-lock `--short`, green): `player-hls`, `stalls`, `ladder-refused`,
`copy-first`, `stepdown-refused`, `jit-withdrawn`, `direct-buffer`, `scrub-preview` (its arrow-key test went red
on GitHub at `03efda24` — the at-once skip no longer left the target for the scrub picture — fixed in `b3b98ffa`).

**GitHub UI suite** (`bash tools/ci-ui.sh ui-stream-web-2`, 8 shards): green at `b3b98ffa`, `7e748c19`,
`85d4b088`, `7507448c`, `e119a747`, `d0625962`, `95f68f1f`, and at the branch's last commit (hand-over).

**Commits** (branch `stream-web-2`, pushed; no version bump, no CHANGELOG):

- `78129fcd` Player: the seek hold has an off switch (localStorage aurora-seek-hold=0)
- `95f68f1f` Player: hls.js's emergency switch stands aside while a load's bytes have stopped
- `d0625962` Player: an encoded rung's segment with no first byte is asked again after 15 s, not 60
- `e119a747` Player: the seek hold is for one-codec ladders, by the average again (4 s)
- `5430c3f7` Player: the seek hold asks that the held rung's segment come within 6 s at its busiest rate
- `7507448c` Player: the two-codec ladder's refill after a seek is judged as on master again
- `f51031c9` Stream rig: seek-backtrack.js, the repro of hls.js going back for the whole previous segment after a far seek (progressive, through a line)
- `85d4b088` Player: the silent-load watch covers encoded rungs' bodies; a buffer an outage emptied is not a thin line either
- `7d4cd1c0` Player: a seek holds its rung only while that rung's segment comes in 4 s at its average
- `7e748c19` Player: a seek a breath before a segment's end lands on the next segment's start
- `b6744bec` Stream rig: events-report counts the clock standing still outside seek landings
- `c2a86b59` Stream rig: loop-prof.js (the server's event loop and a CPU profile while N viewers pull jit streams) and loop-blocks.js
- `b3b98ffa` Player: a skip that lands at once still shows the picture where it went
- `03efda24` Player: a file whose fetch went silent is opened again at the same spot, not stepped down onto an encode
- `a7d370e6` Player: back online, the stream asks for what it needs at once
- `9b4d921c` Player: seek-snap prototype, OFF (localStorage aurora-seek-snap=1): a timeline click outside the buffer lands on its segment's start
- `2019ab58` Stream rig: offline event (the browser itself offline), the requests a seek waited on, the server's loop lag under --busy
- `30169d3b` Player: a segment load that has gone silent is asked for again in seconds, on the same rung
- `b4c3ef6b` Player: the at-once seek covers jit streams (they run as transcodes with jitMode); its tests run
- `c57edb62` Player: after a seek on a two-codec ladder, the refill is not read as a thin line
- `0d252aa7` Player: a seek on a ladder does not step down onto an encode the line does not need
- `c2225d21` Player: a skip or a timeline click that needs no request lands at once
- `13d32e3e` Stream rig: events during a play (seeks, a Wi-Fi drop, a network change, a server restart) and other viewers on the server
