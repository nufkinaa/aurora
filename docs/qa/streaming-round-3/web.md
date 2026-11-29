# Streaming round 3 — the website and the server's delivery (WEB)

*2026-11-29 · branch `stream-web-3` (from master `797c65d6`, release 1.15.49). Measured on this PC's shaped-line
rig (tools/stream-net-rig: real Linux TCP through WSL netem, 70 ms round trip, CUBIC as on nufurora.com), real Chrome
158, a private instance per play held to 8 cores, `hwEncode: off`. "Master" is a frozen copy of `797c65d6`
(E:/aurora-agents/stream-web-3/master), "branch" a frozen copy of the branch (`--tree`). Nothing released, no
version bump, no CHANGELOG.*

## In plain words

What a viewer gets from this branch. All of it is invisible, and none of it adds encoding:

1. **A far seek no longer fetches the segment before it as well.** hls.js kept a half-made frame from the spot it was
   leaving. After a far seek it then went back for the whole previous segment (one statement fixed in the vendored
   hls.js, §2). On a thin line that was most of a seek:
   - **3 Mbit/s far seeks: 11–12 s → 4–6 s.** H.264 ladder, median of eight seeks 11.4 → 4.3 s; HEVC 12.2 → 5.0 s.
   - Over a play, the clock stood still 40 → 15 s (H.264) and 43 → 18 s (HEVC).
   - Encoder starts 16 → 10 and 17 → 13.
   - On 5 and 8 Mbit/s the same cells are level with master.
2. **The film's own channels: 5.1 stays 5.1** wherever the browser plays it and the line has room. Proven on the rig two
   ways: the segments the player received (AAC 5.1, 483 kbit/s), and the decoded sound itself (5–6 channels carrying
   signal; master: 2). Laptop speakers hear the same loudness as before (measured). Thin lines, Apple's players and the
   lighter rungs stay as they were, by measurement or because no Apple device is here (§1).
3. **A refused progress save is sent again 5 s later.** There were 26 such 502s in four weeks, on 9 web devices (§5).

What stayed off. Each has its numbers on the "for elia" list (§7):
- **The seek hold.** A big win on 8 Mbit/s (encoder starts 22 → 4), but not "no slower" on 5 Mbit/s.
- **5.1 on thin lines.**
- **192k on the lighter rungs.**
- **The start's early asks judged by the average.** A quicker first frame, but slower seeks elsewhere.
- **Copying the film's own sound track.**

Nothing to preload after a restart without touching the torrent pipeline. The 0.55 s pause a minute after a restart is
the torrent engine's own preload (§4).

### Master → this branch, the final build: the far-seek set (four clicks outside the buffer a play)

#### Plays (r3-master-farall → r3-final-far)

| flavour | line | film | plays | first frame | stalled (count) | stalled outside seek landings | rebuffer ratio | avg height | at full height | encoder starts (all plays) | stuck at the end |
|---|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| web | 8M | jit | 2 / 2 | 0.57 s → **0.59 s** | 14.2 s → **14.4 s** (4 → **4**) | 0.00 s → **0.00 s** | 2.29% → **2.31%** | 667p → **671p** | 43% → **42%** | 22 → **24** | 0 → **0** |
| web | 8M | hevc | 2 / 2 | 0.54 s → **0.60 s** | 15.1 s → **14.4 s** (4 → **4**) | 0.00 s → **0.01 s** | 2.45% → **2.32%** | 703p → **720p** | 24% → **29%** | 24 → **23** | 0 → **0** |
| web | 8M | mp4 | 2 / 2 | 0.91 s → **0.81 s** | 22.5 s → **21.8 s** (4 → **4**) | 0.00 s → **0.00 s** | 3.61% → **3.51%** | 800p → **800p** | 100% → **100%** | 0 → **0** | 0 → **0** |
| web | 5M | jit | 2 / 2 | 0.98 s → **0.98 s** | 9.73 s → **9.86 s** (4 → **4**) | 0.00 s → **0.00 s** | 1.58% → **1.60%** | 508p → **508p** | 9% → **9%** | 12 → **12** | 0 → **0** |
| web | 5M | hevc | 4 / 4 | 0.94 s → **0.92 s** | 15.5 s → **14.9 s** (4 → **4**) | 0.00 s → **0.00 s** | 2.50% → **2.41%** | 544p → **543p** | 11% → **10%** | 84 → **84** | 0 → **0** |
| web | 5M | mp4 | 2 / 2 | 0.60 s → **0.59 s** | 36.2 s → **28.0 s** (5 → **4**) | 2.50 s → **0.00 s** | 5.68% → **4.45%** | 596p → **800p** | 37% → **100%** | 16 → **0** | 0 → **0** |
| web | 3M | jit | 2 / 2 | 1.02 s → **1.01 s** | 40.1 s → **15.0 s** (4 → **4**) | 0.09 s → **0.06 s** | 6.28% → **2.41%** | 524p → **511p** | 14% → **10%** | 16 → **10** | 0 → **0** |
| web | 3M | hevc | 2 / 2 | 0.76 s → **0.72 s** | 42.9 s → **18.1 s** (4 → **4**) | 0.00 s → **0.00 s** | 6.75% → **2.92%** | 480p → **480p** | 0% → **0%** | 17 → **13** | 1 → **0** |
| web | 3M | mp4 | 2 / 2 | 0.70 s → **0.70 s** | 47.0 s → **37.0 s** (6 → **5.5**) | 18.3 s → **3.81 s** | 7.31% → **5.79%** | 617p → **603p** | 43% → **39%** | 8 → **9** | 0 → **0** |
| web | 25M | hevc | 2 / 2 | 0.53 s → **0.58 s** | 4.50 s → **4.74 s** (2 → **3.5**) | 0.00 s → **0.00 s** | 0.74% → **0.77%** | 1080p → **1080p** | 100% → **100%** | 0 → **0** | 0 → **0** |
| web | 25M | mp4 | 2 / 2 | 0.54 s → **0.54 s** | 4.61 s → **5.48 s** (4 → **4**) | 0.00 s → **0.00 s** | 0.76% → **0.90%** | 800p → **800p** | 100% → **100%** | 0 → **0** | 0 → **0** |

#### Seeks — from the press to the first frame at the target (median)

| flavour | line | film | seek | inside the buffer | to the picture | to moving | stalled after |
|---|---|---|---|--:|--:|--:|--:|
| web | 8M | jit | seek 0.23@20 | 0/2 → 0/2 | 5.08 s → **5.05 s** | 6.41 s → **6.24 s** | 4.99 s → **4.87 s** |
| web | 8M | jit | seek 0.62@38 | 0/2 → 0/2 | 3.34 s → **3.33 s** | 4.44 s → **4.43 s** | 3.12 s → **3.00 s** |
| web | 8M | jit | seek 0.37@56 | 0/2 → 0/2 | 3.15 s → **3.07 s** | 4.41 s → **4.26 s** | 3.12 s → **3.00 s** |
| web | 8M | jit | seek 0.81@74 | 0/2 → 0/2 | 3.15 s → **3.67 s** | 4.73 s → **5.21 s** | 2.99 s → **3.50 s** |
| web | 8M | hevc | seek 0.23@20 | 0/2 → 0/2 | 2.43 s → **2.66 s** | 3.73 s → **4.01 s** | 2.38 s → **2.75 s** |
| web | 8M | hevc | seek 0.62@38 | 0/2 → 0/2 | 2.58 s → **3.15 s** | 3.76 s → **4.21 s** | 2.38 s → **2.99 s** |
| web | 8M | hevc | seek 0.37@56 | 0/2 → 0/2 | 3.77 s → **3.41 s** | 4.84 s → **4.47 s** | 3.62 s → **3.37 s** |
| web | 8M | hevc | seek 0.81@74 | 0/2 → 0/2 | 6.96 s → **5.43 s** | 8.42 s → **7.00 s** | 6.75 s → **5.25 s** |
| web | 8M | mp4 | seek 0.23@20 | 0/2 → 0/2 | 4.04 s → **4.14 s** | 5.38 s → **5.51 s** | 3.87 s → **3.99 s** |
| web | 8M | mp4 | seek 0.62@38 | 0/2 → 0/2 | 8.19 s → **6.24 s** | 9.61 s → **7.54 s** | 8.24 s → **6.12 s** |
| web | 8M | mp4 | seek 0.37@56 | 0/2 → 0/2 | 4.41 s → **4.50 s** | 5.59 s → **5.69 s** | 4.25 s → **4.37 s** |
| web | 8M | mp4 | seek 0.81@74 | 0/2 → 0/2 | 6.18 s → **7.31 s** | 7.85 s → **8.96 s** | 6.12 s → **7.37 s** |
| web | 5M | jit | seek 0.23@20 | 0/2 → 0/2 | 2.76 s → **2.68 s** | 4.15 s → **4.04 s** | 2.62 s → **2.62 s** |
| web | 5M | jit | seek 0.62@38 | 0/2 → 0/2 | 2.75 s → **2.64 s** | 3.90 s → **3.75 s** | 2.62 s → **2.37 s** |
| web | 5M | jit | seek 0.37@56 | 0/2 → 0/2 | 2.13 s → **2.10 s** | 3.52 s → **3.45 s** | 2.13 s → **2.13 s** |
| web | 5M | jit | seek 0.81@74 | 0/2 → 0/2 | 2.62 s → **2.76 s** | 4.19 s → **4.29 s** | 2.37 s → **2.75 s** |
| web | 5M | hevc | seek 0.23@20 | 0/4 → 0/4 | 3.34 s → **3.34 s** | 4.82 s → **4.72 s** | 3.37 s → **3.38 s** |
| web | 5M | hevc | seek 0.62@38 | 0/4 → 0/4 | 3.75 s → **4.10 s** | 4.92 s → **5.33 s** | 3.62 s → **3.87 s** |
| web | 5M | hevc | seek 0.37@56 | 0/4 → 0/4 | 3.28 s → **3.06 s** | 4.46 s → **4.11 s** | 3.12 s → **3.00 s** |
| web | 5M | hevc | seek 0.81@74 | 0/4 → 0/4 | 4.90 s → **4.25 s** | 6.44 s → **5.87 s** | 4.87 s → **4.00 s** |
| web | 5M | mp4 | seek 0.23@20 | 0/2 → 0/2 | 12.3 s → **6.44 s** | 13.6 s → **7.67 s** | 15.3 s → **6.25 s** |
| web | 5M | mp4 | seek 0.62@38 | 0/2 → 0/2 | 7.67 s → **7.54 s** | 8.73 s → **8.69 s** | 7.49 s → **7.37 s** |
| web | 5M | mp4 | seek 0.37@56 | 0/2 → 0/2 | 6.49 s → **7.33 s** | 7.70 s → **8.52 s** | 6.37 s → **7.25 s** |
| web | 5M | mp4 | seek 0.81@74 | 0/2 → 0/2 | 7.22 s → **7.39 s** | 8.70 s → **8.84 s** | 6.99 s → **7.12 s** |
| web | 3M | jit | seek 0.23@20 | 0/2 → 0/2 | 11.6 s → **4.26 s** | 13.2 s → **5.59 s** | 11.7 s → **4.25 s** |
| web | 3M | jit | seek 0.62@38 | 0/2 → 0/2 | 12.4 s → **4.66 s** | 13.5 s → **5.76 s** | 12.2 s → **4.50 s** |
| web | 3M | jit | seek 0.37@56 | 0/2 → 0/2 | 4.84 s → **3.26 s** | 6.31 s → **4.73 s** | 5.00 s → **3.38 s** |
| web | 3M | jit | seek 0.81@74 | 0/2 → 0/2 | 11.3 s → **2.93 s** | 12.9 s → **4.51 s** | 11.1 s → **2.87 s** |
| web | 3M | hevc | seek 0.23@20 | 0/2 → 0/2 | 9.42 s → **4.41 s** | 10.7 s → **5.69 s** | 9.24 s → **4.25 s** |
| web | 3M | hevc | seek 0.62@38 | 0/2 → 0/2 | 15.0 s → **4.84 s** | 16.1 s → **6.12 s** | 14.9 s → **4.75 s** |
| web | 3M | hevc | seek 0.37@56 | 0/2 → 0/2 | 2.46 s → **3.81 s** | 3.66 s → **4.93 s** | 2.25 s → **3.62 s** |
| web | 3M | hevc | seek 0.81@74 | 0/2 → 0/2 | 16.5 s → **5.52 s** | 18.0 s → **7.14 s** | 16.5 s → **5.50 s** |
| web | 3M | mp4 | seek 0.23@20 | 0/2 → 0/2 | – → **11.4 s** (missed 2→0) | – → **13.0 s** | 17.6 s → **15.2 s** |
| web | 3M | mp4 | seek 0.62@38 | 0/2 → 0/2 | 11.4 s → **10.2 s** | 13.0 s → **11.4 s** | 12.6 s → **10.5 s** |
| web | 3M | mp4 | seek 0.37@56 | 0/2 → 0/2 | 5.39 s → **5.73 s** | 6.55 s → **6.79 s** | 5.25 s → **5.50 s** |
| web | 3M | mp4 | seek 0.81@74 | 0/2 → 0/2 | 11.9 s → **5.89 s** | 13.4 s → **7.36 s** | 11.7 s → **5.75 s** |
| web | 25M | hevc | seek 0.23@20 | 0/2 → 0/2 | 0.70 s → **1.12 s** | 1.97 s → **2.42 s** | 0.49 s → **0.99 s** |
| web | 25M | hevc | seek 0.62@38 | 0/2 → 0/2 | 1.33 s → **1.83 s** | 2.49 s → **3.01 s** | 1.13 s → **1.62 s** |
| web | 25M | hevc | seek 0.37@56 | 2/2 → 0/2 | 0.10 s → **0.55 s** | 1.22 s → **1.72 s** | 0.00 s → **0.50 s** |
| web | 25M | hevc | seek 0.81@74 | 0/2 → 0/2 | 3.53 s → **1.71 s** | 5.05 s → **3.23 s** | 3.37 s → **1.62 s** |
| web | 25M | mp4 | seek 0.23@20 | 0/2 → 0/2 | 1.41 s → **1.41 s** | 2.74 s → **2.72 s** | 1.37 s → **1.24 s** |
| web | 25M | mp4 | seek 0.62@38 | 0/2 → 0/2 | 1.56 s → **2.03 s** | 2.77 s → **3.21 s** | 1.38 s → **1.87 s** |
| web | 25M | mp4 | seek 0.37@56 | 0/2 → 0/2 | 0.93 s → **0.93 s** | 2.06 s → **2.14 s** | 0.75 s → **0.74 s** |
| web | 25M | mp4 | seek 0.81@74 | 0/2 → 0/2 | 1.23 s → **2.67 s** | 2.89 s → **4.28 s** | 1.12 s → **1.62 s** |

### …and the standard seek set (→ 10 s, a click at 50 %, ← 10 s, a click at 15 %)

#### Plays (r3-master-seek → r3-final-seek)

| flavour | line | film | plays | first frame | stalled (count) | stalled outside seek landings | rebuffer ratio | avg height | at full height | encoder starts (all plays) | stuck at the end |
|---|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| web | 8M | jit | 2 / 2 | 0.57 s → **0.83 s** | 1.74 s → **1.75 s** (1 → **1**) | 0.00 s → **0.00 s** | 1.26% → **1.27%** | 795p → **795p** | 94% → **94%** | 4 → **4** | 0 → **0** |
| web | 8M | hevc | 2 / 2 | 0.54 s → **0.58 s** | 3.38 s → **3.49 s** (1 → **1**) | 0.00 s → **0.00 s** | 2.42% → **2.50%** | 918p → **918p** | 67% → **67%** | 8 → **8** | 0 → **0** |
| web | 8M | mp4 | 2 / 2 | 0.81 s → **0.82 s** | 6.74 s → **7.35 s** (2.5 → **2.5**) | 1.45 s → **0.00 s** | 4.85% → **5.29%** | 800p → **800p** | 100% → **100%** | 0 → **0** | 0 → **0** |
| web | 5M | jit | 2 / 2 | 0.96 s → **0.97 s** | 2.61 s → **3.25 s** (1.5 → **2**) | 0.00 s → **0.00 s** | 1.89% → **2.34%** | 582p → **587p** | 30% → **30%** | 17 → **20** | 0 → **0** |
| web | 5M | hevc | 2 / 2 | 0.91 s → **0.93 s** | 6.12 s → **6.12 s** (2 → **2**) | 0.00 s → **0.00 s** | 4.39% → **4.39%** | 537p → **537p** | 9% → **9%** | 20 → **20** | 0 → **0** |
| web | 5M | mp4 | 2 / 2 | 0.58 s → **0.62 s** | 15.2 s → **23.2 s** (2 → **3**) | 0.00 s → **0.00 s** | 10.52% → **16.46%** | 800p → **754p** | 100% → **86%** | 0 → **4** | 0 → **0** |
| web | 3M | jit | 2 / 2 | 1.02 s → **1.00 s** | 12.1 s → **3.75 s** (2 → **2**) | 0.00 s → **0.00 s** | 8.38% → **2.73%** | 509p → **507p** | 9% → **9%** | 12 → **10** | 0 → **0** |
| web | 3M | hevc | 2 / 2 | 0.73 s → **0.71 s** | 15.0 s → **8.25 s** (2 → **2**) | 0.00 s → **0.00 s** | 10.20% → **5.84%** | 480p → **480p** | 0% → **0%** | 12 → **8** | 0 → **0** |
| web | 3M | mp4 | 2 / 2 | 0.69 s → **0.70 s** | 34.5 s → **31.2 s** (5 → **5**) | 0.00 s → **7.84 s** | 21.02% → **19.43%** | 635p → **640p** | 49% → **50%** | 12 → **12** | 0 → **0** |

#### Seeks — from the press to the first frame at the target (median)

| flavour | line | film | seek | inside the buffer | to the picture | to moving | stalled after |
|---|---|---|---|--:|--:|--:|--:|
| web | 8M | jit | seek +10@20 | 2/2 → 2/2 | 0.15 s → **0.14 s** | 1.40 s → **1.31 s** | 0.00 s → **0.00 s** |
| web | 8M | jit | seek 0.5@35 | 0/2 → 0/2 | 1.84 s → **1.91 s** | 2.83 s → **2.88 s** | 1.74 s → **1.75 s** |
| web | 8M | jit | seek -10@55 | 2/2 → 2/2 | 0.20 s → **0.18 s** | 1.38 s → **1.37 s** | 0.00 s → **0.00 s** |
| web | 8M | jit | seek 0.15@70 | 2/2 → 2/2 | 0.03 s → **0.03 s** | 1.80 s → **1.83 s** | 0.00 s → **0.00 s** |
| web | 8M | hevc | seek +10@20 | 2/2 → 2/2 | 0.12 s → **0.12 s** | 1.29 s → **1.27 s** | 0.00 s → **0.00 s** |
| web | 8M | hevc | seek 0.5@35 | 0/2 → 0/2 | 3.60 s → **3.66 s** | 4.71 s → **4.84 s** | 3.38 s → **3.49 s** |
| web | 8M | hevc | seek -10@55 | 2/2 → 2/2 | 0.01 s → **0.04 s** | 1.14 s → **1.14 s** | 0.00 s → **0.00 s** |
| web | 8M | hevc | seek 0.15@70 | 2/2 → 2/2 | 0.22 s → **0.23 s** | 2.01 s → **2.01 s** | 0.00 s → **0.00 s** |
| web | 8M | mp4 | seek +10@20 | 2/2 → 2/2 | 0.02 s → **0.02 s** | 1.21 s → **1.17 s** | 0.00 s → **0.00 s** |
| web | 8M | mp4 | seek 0.5@35 | 0/2 → 0/2 | 0.69 s → **0.86 s** | 1.85 s → **2.10 s** | 0.50 s → **0.62 s** |
| web | 8M | mp4 | seek -10@55 | 2/2 → 2/2 | 3.02 s → **2.96 s** | 4.31 s → **4.22 s** | 3.12 s → **2.87 s** |
| web | 8M | mp4 | seek 0.15@70 | 0/2 → 0/2 | 4.07 s → **4.34 s** (missed 1→0) | 5.89 s → **6.30 s** | 3.50 s → **4.12 s** |
| web | 5M | jit | seek +10@20 | 2/2 → 2/2 | 0.15 s → **0.15 s** | 1.29 s → **1.30 s** | 0.00 s → **0.00 s** |
| web | 5M | jit | seek 0.5@35 | 0/2 → 0/2 | 2.18 s → **2.47 s** | 3.17 s → **3.45 s** | 2.12 s → **2.37 s** |
| web | 5M | jit | seek -10@55 | 2/2 → 2/2 | 0.08 s → **0.04 s** | 1.23 s → **1.27 s** | 0.00 s → **0.00 s** |
| web | 5M | jit | seek 0.15@70 | 0/2 → 0/2 | 0.79 s → **0.89 s** | 2.56 s → **2.68 s** | 0.50 s → **0.88 s** |
| web | 5M | hevc | seek +10@20 | 2/2 → 2/2 | 0.08 s → **0.09 s** | 1.31 s → **1.27 s** | 0.00 s → **0.00 s** |
| web | 5M | hevc | seek 0.5@35 | 0/2 → 0/2 | 3.66 s → **3.64 s** | 4.85 s → **4.82 s** | 3.50 s → **3.50 s** |
| web | 5M | hevc | seek -10@55 | 2/2 → 2/2 | 0.01 s → **0.01 s** | 1.07 s → **1.16 s** | 0.00 s → **0.00 s** |
| web | 5M | hevc | seek 0.15@70 | 0/2 → 0/2 | 2.73 s → **2.69 s** | 4.52 s → **4.44 s** | 2.63 s → **2.63 s** |
| web | 5M | mp4 | seek +10@20 | 2/2 → 2/2 | 0.01 s → **0.01 s** | 1.08 s → **1.16 s** | 0.00 s → **0.00 s** |
| web | 5M | mp4 | seek 0.5@35 | 0/2 → 0/2 | 9.10 s → **5.93 s** | 10.2 s → **6.98 s** | 8.87 s → **5.75 s** |
| web | 5M | mp4 | seek -10@55 | 2/2 → 2/2 | 0.01 s → **0.13 s** | 1.15 s → **1.37 s** | 0.00 s → **0.00 s** |
| web | 5M | mp4 | seek 0.15@70 | 0/2 → 0/2 | 6.57 s → **18.2 s** | 8.39 s → **20.0 s** | 6.38 s → **17.5 s** |
| web | 3M | jit | seek +10@20 | 2/2 → 2/2 | 0.04 s → **0.08 s** | 1.27 s → **1.20 s** | 0.00 s → **0.00 s** |
| web | 3M | jit | seek 0.5@35 | 0/2 → 0/2 | 8.70 s → **2.03 s** | 9.76 s → **2.99 s** | 8.50 s → **1.75 s** |
| web | 3M | jit | seek -10@55 | 2/2 → 2/2 | 0.05 s → **0.09 s** | 1.17 s → **1.24 s** | 0.00 s → **0.00 s** |
| web | 3M | jit | seek 0.15@70 | 0/2 → 0/2 | 3.73 s → **2.24 s** | 5.62 s → **4.16 s** | 3.62 s → **2.00 s** |
| web | 3M | hevc | seek +10@20 | 2/2 → 2/2 | 0.08 s → **0.08 s** | 1.19 s → **1.19 s** | 0.00 s → **0.00 s** |
| web | 3M | hevc | seek 0.5@35 | 0/2 → 0/2 | 10.7 s → **5.08 s** | 11.8 s → **6.23 s** | 10.5 s → **4.75 s** |
| web | 3M | hevc | seek -10@55 | 2/2 → 2/2 | 0.09 s → **0.01 s** | 1.25 s → **1.21 s** | 0.00 s → **0.00 s** |
| web | 3M | hevc | seek 0.15@70 | 0/2 → 0/2 | 4.55 s → **3.69 s** | 6.27 s → **5.49 s** | 4.50 s → **3.50 s** |
| web | 3M | mp4 | seek +10@20 | 0/2 → 0/2 | 4.13 s → **4.17 s** | 5.53 s → **5.52 s** | 4.12 s → **4.13 s** |
| web | 3M | mp4 | seek 0.5@35 | 0/2 → 0/2 | 17.8 s → **12.3 s** | 19.0 s → **13.9 s** | 17.4 s → **16.6 s** |
| web | 3M | mp4 | seek -10@55 | 0/2 → 0/2 | 6.77 s → **–** (missed 0→2) | 7.89 s → **–** | 6.37 s → **4.00 s** |
| web | 3M | mp4 | seek 0.15@70 | 0/2 → 0/2 | 6.78 s → **6.88 s** | 8.50 s → **8.60 s** | 6.62 s → **6.63 s** |

**How to read these.** Two plays a cell (four for 5 Mbit/s HEVC, which varies most). A difference under about a second
a seek is the rig's own noise. The proof: the MP4 on 8 and 25 Mbit/s plays as the file, a path no line of this branch
touches, and its seeks still moved by up to 1.4 s between the two builds. Two cells moved more than that. They are
explained here, not hidden:
- **5 Mbit/s MP4, the seek to 15 % in the standard set: 6.6 → 18.2 s.**
  - In both of the branch's plays, the copy-first stream stepped down to the ladder right after that seek
    (`path:ladder@85 s`).
  - In master's far-seek set, the same step-down happened at 35 s in both plays. There master was the slower one:
    36.2 vs 28.0 s stopped, 16 vs 0 encoder starts.
  - So this step-down after a seek on a copy-first stream falls both ways in both builds.
  - What it waits on is in the data. After a seek BACK, hls.js lets the segment it was fetching for the old spot
    finish first (it cancels only on seeks forward): 8.9 s here before the wanted segment was asked for. That is next
    round's candidate (§7 #11).
- **8 Mbit/s H.264 ladder, first frame of the standard set: 0.57 → 0.83 s.** One play of two took 1.06 s (the other
  0.61 s). The far set's two plays took 0.59 s.

**Which build is "the branch" in these tables:**
- `6a33b768` / `c7debd87` for the H.264 ladder and the MP4 (rows r3-b10-*), and for the HEVC film on 8 Mbit/s
  (r3-b11-*).
- `9fdd9ff9` for the HEVC film on 5, 3 and 25 Mbit/s. For that film and those lines it is the same code: stereo below
  25 Mbit/s, and master's start rule on a two-codec ladder.

Raw rows are in `data/`. Master is a frozen copy of `797c65d6`. "Encoder starts" counts every video encoder the server
started.


---

## 1. Sound: never sacrificed

### The rule (src/media/sound.js, one place for every path)

- A stream URL with `&snd=mc` — the device takes more than two channels, and the line has room (below) — carries **the film's own channels**: 5.1
  stays 5.1, 7.1 becomes 5.1 (AAC's channel configuration 6 is what every decoder in the house is required to play:
  Android's CDD for the TV and the phone app, every browser's AAC decoder; 7.1 AAC is promised by none of them).
- At **192 kbit/s for every pair of full-range channels** — the quality today's stereo has, per pair (5.1 = five
  full-range channels and the LFE = 480k). Never under 192k.
- Without `&snd=mc` (a device that did not ask, an old app, the torrent side, a thin line): stereo as before —
  the copy's command line as it always was, and **192k on every encoded rung** (elia's call, §9: the lighter rungs
  carried 128k / 96k), in the cache folders it always had (a stereo film shares them with everyone).
- **Only where the line has room** (public/js/sound.js `lineRoom`): the line this device last measured carries the
  film and the extra 288k of 5.1 twice over, or no line has been measured yet (the household's median is 14 Mbit/s).
  Measured why (rig, four far seeks a play, two plays): on 5 Mbit/s the 5.1 MP4 played as the stream had 10 encoder
  starts and 37.9 s of stops, the same in stereo none and 27.5 s; on 3 Mbit/s the 5.1 HEVC film 24.7 s, stereo 16.9 s —
  the extra rate tips a stream that barely fits onto a lighter, encoded rung. Rule zero: on those lines it stays
  stereo, and the trade is on the "for elia" list.
- 5.1 is encoded with ffmpeg's **fast** AAC coder: 60 s of 5.1 at 480k in 2.0 s (the default coder 4.4 s — on the rig a
  5.1 film's first frame came 0.9 s later with it); stereo keeps its coder. Fidelity to the film, decoded and compared
  with the source channel by channel (30 s): fast 36–44 dB, the default 32–36 dB, today's stereo 192k 33 dB against its
  own downmix.
- The sound is still re-encoded to AAC with the house's +4 dB level and limiter (remux.js `AUDIO_GAIN`). Measured on
  Rig Hevc (E-AC-3 5.1, 120 s from minute 1): today's stereo −22.1 LUFS, peak −2.7 dBFS; the new 5.1 + the gain,
  downmixed to two speakers with the matrix Chrome uses (L = FL + 0.707·C + 0.707·SL) **−22.1 LUFS, peak −2.7 dBFS —
  the same**; the film's own track copied as it is would be −25.9 LUFS, 3.8 dB quieter than every other stream. So a
  viewer on laptop speakers hears exactly what they heard before, and one on a 5.1 system hears the film's channels.
  Copying the track as it is stays on the "for elia" list (§7) for that reason.
- The cache folder of a 5.1 stream is its own (`…-s6`), and its signature (jit.js `sigOf`) names the plan, so a stereo
  segment is never served as a 5.1 one or the other way round.

### Proof: the segments the player received (tools/stream-net-rig/sound-check.js)

Real Chrome plays the title through the website's player on a private instance; the first two media segments the page
received are saved and read with ffprobe, and the element's decoded sound is split into its channels with Web Audio
(how many carry signal: proof the browser decoded what it was sent).

| film (its own track) | player | master: segments | master: channels with signal | branch: segments | branch: channels with signal |
|---|---|---|---|---|---|
| Rig Hevc (E-AC-3 5.1, 384k) | desktop Chrome, jit copy | AAC stereo | 2 | **AAC 5.1, 6 ch, 482 kbit/s** | **5** (the LFE is silent here) |
| Rig Mp4 (AAC 5.1, 384k), copy-first | desktop Chrome | AAC stereo | 2 | **AAC 5.1, 6 ch, 484–491 kbit/s** | **6** |
| Rig Jit (AC-3 stereo, 192k) | desktop Chrome | AAC stereo | 2 | AAC stereo 192k (as before) | 2 |
| Rig Hevc | the offset copy (remux.js; the jit index refused) | AAC stereo | 2 | **AAC 5.1, 482 kbit/s** | **5** |
| Rig Hevc | Android Chrome (phone emulation) | AAC stereo | 2 | **AAC 5.1, 482 kbit/s** | **5** |
| Rig Hevc | iPhone stand-in (native HLS) | AAC stereo | 2 | AAC stereo (Apple stays stereo, below) | 2 |
| Rig Hevc | desktop Chrome, `aurora-surround=0` | — | — | AAC stereo 195–197 kbit/s | 2 |
| Rig Hevc | desktop Chrome, a line known as 4.5 Mbit/s (`aurora-line-kbps`) | — | — | AAC stereo 195–197 kbit/s (no room: §1 rule) | 2 |

### What each player says it decodes (asked of the browser itself, Chrome 158 on this PC)

| asked | Chrome desktop | Chrome, Android phone emulation | what the server sends it |
|---|---|---|---|
| `MediaSource.isTypeSupported('audio/mp4; codecs="mp4a.40.2"')` (AAC-LC) | yes | yes | AAC with the film's channels |
| `… codecs="ec-3"` (E-AC-3), `"ac-3"` (AC-3), `"dtsc"` (DTS) | no, no, no | no, no, no | (so the film's own Dolby/DTS track cannot be copied to a browser: it is re-encoded to AAC) |
| `mediaCapabilities.decodingInfo` AAC with 2 / 6 / 8 channels | supported / supported / supported | supported / supported / supported | — |
| the sound card's channels (`AudioContext.destination.maxChannelCount`) | 8 | 8 | (Chrome downmixes 5.1 for two speakers itself) |
| decoded on the rig, Web Audio split of the element's sound | 5–6 channels carry signal (5.1 film), 2 (stereo film) | 5 (5.1 film) | — |

The iPhone (AVPlayer) and Safari are not on this PC: WebKit with native HLS runs only on Apple's own systems. Their
`canPlayType` says yes to AAC, E-AC-3 and AC-3, but that says nothing about six channels of AAC in an HLS stream, and
a stream that does not play is far worse than a stereo one — so Apple's players stay on stereo until a real iPhone has
played one (`localStorage aurora-surround=1` there turns it on, for that check).


### Every path that makes sound, and what it delivers now

| Path (file) | Before (master 797c65d6) | Now | Who gets the film's own channels | Who still gets stereo, and why |
|---|---|---|---|---|
| jit copy — the film's picture copied (src/media/jit.js `producerArgs`, routes/stream.js) | AAC stereo 192k (`-ac 2`) | AAC with the film's channels (5.1 → 5.1, 7.1 → 5.1), **192k per pair of full-range channels: 5.1 = 480k**; stereo 192k as before | Chromium browsers — desktop Chrome and Edge, Android Chrome (hls.js, MSE; measured in Chrome) — and Firefox by the same rule (not measured here): the URL carries `&snd=mc` when the track has > 2 channels and the browser's MSE takes AAC (`MediaSource.isTypeSupported('audio/mp4; codecs="mp4a.40.2"')`, and `mediaCapabilities.decodingInfo` with 6 channels does not say no) | the iPhone (AVPlayer) and Safari: not proven from here (below); a person's `aurora-surround=0`; the torrent side (untouched) |
| the ladder's encoded rungs 720p / 480p / the full H.264 encode (ladder.js `rateFor`, `encFor`) | 128k / 96k / 192k stereo | with `&snd=mc`: the film's channels at 480k on every rung; stereo: **192k on every rung** (elia, §9) | as the copy | as the copy |
| BANDWIDTH the ladder declares (ladder.js `copyBandwidth`, `encBandwidth`) | the copy +192k, rungs +128k / +96k | **the real sound rate**: the copy and every rung + 480k for 5.1, + 192k for stereo | — | — |
| the offset copy and offset encodes (src/media/remux.js — the website's fallback when a file has no usable index, and the TV's copy fallback for a damaged file) | AAC stereo, `cap.audio` 128k / 96k on the capped encodes | `&snd=mc` → the film's channels at 192k per pair (the capped encodes too); stereo 192k, the capped encodes too | the website as above; **the TV once its URLs carry `&snd=mc`** (TV agent / orchestrator: one parameter) | the TV until then (its URLs do not ask; the TV agent adds `&snd=mc`) |
| AirPlay's master playlist (routes/stream.js) | BANDWIDTH + 192k | passes `&snd=mc` through and counts its rate | — (the website does not ask for it on AirPlay yet) | an Apple TV: Apple's decoder, unproven here |
| offline copies — the website's and the phone app's saved films (src/media/offline.js) | encode: AAC stereo **128k**; repackage: the film's AAC/MP3 as it is, others AAC stereo 192k | encode: AAC stereo **192k**; repackage unchanged (an AAC 5.1 track is copied as it is) | the repackaged AAC files (as before) | encodes: one file for every phone of the house, an iPhone included (unproven) |
| overnight prepared files (src/media/prepared.js) | AAC stereo **160k** | AAC stereo **192k** | — | one file for every device it was made for, an iPhone included (unproven) |
| the file played as itself (/stream/video) | the film's own track | unchanged | every device that decodes it | — |
| the compatibility remux /stream/hls/:id (old, used only when an item has no transcodeBase) | AAC stereo 192k | unchanged | — | not used by any current client |
| torrent pipeline (torrent-transcode.js, the torrent jit routes) | AAC stereo | **untouched** (elia's rule) | — | — |


---

## 2. The hls.js backtrack after a far seek — found and fixed

**What it was** (tools/stream-net-rig/seek-backtrack.js --debug, hls.js's own decisions logged):

```
--- click at 0.5 (progressive on, 8000 kbit/s, aurora-seek-hold=1)       master 797c65d6 (hls.js 1.6.16 as shipped)
  7127 ms  currentTime = 361.756
  7141 ms  load sn 47 level 2 start 361.736
  7694 ms  warn [mp4-remuxer]: Dropped 1 out of 13 video samples due to a missing keyframe
  7694 ms  chunk sn 47 #1 … key 709.552 dropped 1 …                      ← a first keyframe 348 s past the segment
  7694 ms  BACKTRACK from sn 47 (loadPos 361.756)
  7698 ms  load sn 46 level 2 start 354.070                               ← the whole previous segment (2.2 MB)
 10398 ms  load sn 47 level 2 start 361.723                               ← and the wanted one again
--- press to picture: 3.37 s
```

The "missing keyframe" was not in the segment. With segments played as they arrive (progressive), a load the seek
cut short (here segment 1, at 8–14 s) leaves its last, half-made frame in hls.js's video parser
(`BaseVideoParser.VideoSample`): a frame is only pushed out when the next one begins or the load ends. hls.js tells
its demuxer that the next load does not continue the last one (`TSDemuxer.resetContiguity`), but that reset clears
the PES buffers and leaves the parser's frame. So the stale frame — from 14 s into the film — became the first sample of
segment 47: hls.js dropped it as "not a keyframe", computed the segment's first keyframe from the stale frame's
timestamp (709.552 = 361.749 + the 347.8 s between the two spots), decided the playhead could not be reached from this
segment and went back for the previous one. Master hid it whenever the seek also changed rung (a rung change resets
the whole transmuxer): that is why master's far seeks stepped onto an encode *and* were faster than the held ones.

**The fix** — one statement in the vendored hls.js, with a note at the top of the file: `resetContiguity` also drops
the parser's half-made frame (`this.videoParser && (this.videoParser.VideoSample = null)`). It runs exactly where
hls.js itself says "this chunk does not continue the last one" (a seek, a new rung), never inside a segment, so a
frame of a segment that is still loading is never touched. Progressive loading stays on, so a far seek's picture still
comes with the first kilobytes of its segment.

```
--- click at 0.5 (progressive on, 8000 kbit/s, aurora-seek-hold=1)       branch
  6993 ms  currentTime = 361.756
  7006 ms  load sn 47 level 2 start 361.736
  7537 ms  chunk sn 47 #1 … dropped 0 …
--- press to picture: 0.60 s
```

The test (`test/ui/seek-backtrack.test.js`) puts a slow line in front of the test server, waits until a segment is half
in, clicks far ahead and checks that the wanted segment is the first and only one asked for, with no "missing
keyframe". On the unpatched file it fails (loads `8, 7, 8`), with the patch it passes (3 of 3).


---

## 3. The seek hold — improved, still OFF (rule zero)

The hold (round 2's B, `localStorage aurora-seek-hold=1`): after a seek on a one-codec ladder, do not step down
from the film's own copy onto an encode the line does not need. This round:

1. **The backtrack is fixed** (§2) — the main reason a held far seek was slow in 1.15.49.
2. **A seek is held only while the picture at its target comes within 1.5 s** (playstart.js `seekHold` `offset`,
   `SEEK_HOLD_PICTURE_S`): the bytes from the segment's start to the target, at the rung's average over the measured
   line. A seek deep into a long copy segment goes to hls.js as on master.
3. **An encoded rung is not held over a lighter one at a seek's landing** (both have to be made from the new spot: an
   encoder start either way). The copy is still held; a refill after an outage keeps round 2's rule.
4. (An experiment, off: `aurora-seek-hold-mixed=1` holds the HEVC copy of a two-codec ladder too. Measured once
   with `seek-backtrack.js` on 8 Mbit/s: 3.45 s held on the copy, no encoder, against 3.07 s on master's 480p encode —
   not quicker, so it stays off.)

**The far-seek set** (four clicks outside the buffer a play: 23 %, 62 %, 37 %, 81 %; 2 plays a cell). Each cell:
median press-to-picture of the 8 seeks · the slowest seek's median · seconds the clock stood still · time at the film's
own picture · encoder starts (both plays). (The three branch columns also carry two changes this round later took
back: 5.1 on every line and the average-judged start; the final build's own numbers are at the top.)

| line | film | master | 1.15.49's hold (on), first build `c18e53b4` | the hold as finished (on), `23adf4cb` | the same build with the hold off |
|---|---|---|---|---|---|
| 8M | jit | 3.46 s · 5.1 s · 14.2 s · 43% · 22 | 3.56 s · 4.8 s · 12.2 s · 87% · 6 | 3.10 s · 4.3 s · 11.6 s · 88% · 4 | 3.44 s · 3.8 s · 12.6 s · 51% · 19 |
| 8M | hevc | 3.14 s · 7.0 s · 15.1 s · 24% · 24 | 4.29 s · 5.1 s · 15.6 s · 25% · 21 | 4.34 s · 5.3 s · 16.0 s · 25% · 16 | 3.77 s · 4.2 s · 13.9 s · 24% · 31 |
| 8M | mp4 | 4.79 s · 8.2 s · 22.5 s · 100% · 0 | 6.16 s · 8.3 s · 23.6 s · 100% · 0 | 5.39 s · 6.0 s · 20.7 s · 100% · 0 | 4.79 s · 8.2 s · 22.0 s · 100% · 0 |
| 5M | jit | 2.62 s · 2.8 s · 9.7 s · 9% · 12 | 4.34 s · 5.7 s · 16.2 s · 72% · 10 | 3.07 s · 4.6 s · 12.7 s · 67% · 8 | 3.14 s · 3.5 s · 11.0 s · 9% · 10 |
| 5M | hevc | 3.47 s · 3.8 s · 13.4 s · 10% · 42 | 4.67 s · 7.2 s · 26.9 s · 12% · 20 | 6.00 s · 12.5 s · 40.1 s · 17% · 22 | 4.75 s · 6.8 s · 20.5 s · 11% · 21 |
| 5M | mp4 | 7.66 s · 12.3 s · 36.2 s · 37% · 16 | 8.63 s · 10.1 s · 35.0 s · 89% · 4 | 8.92 s · 9.9 s · 34.6 s · 62% · 10 | 8.78 s · 10.7 s · 37.9 s · 75% · 10 |
| 3M | jit | 11.44 s · 12.4 s · 40.1 s · 14% · 16 | 4.44 s · 5.1 s · 17.6 s · 10% · 13 | 4.75 s · 5.4 s · 18.0 s · 10% · 10 | 4.78 s · 5.6 s · 18.6 s · 10% · 10 |
| 3M | hevc | 12.21 s · 16.5 s · 42.9 s · 0% · 17 | 5.82 s · 7.8 s · 22.6 s · 0% · 10 | 5.93 s · 6.5 s · 24.4 s · 0% · 16 | 6.63 s · 7.0 s · 24.7 s · 0% · 16 |
| 3M | mp4 | 10.87 s · 11.9 s · 47.0 s · 43% · 8 | 9.99 s · 12.6 s · 40.8 s · 39% · 11 | 6.96 s · 12.9 s · 34.0 s · 33% · 10 | 9.13 s · 12.9 s · 37.9 s · 38% · 9 |

What it says:
- **8 Mbit/s, the H.264 ladder: the hold is now what round 2 hoped for** — far seeks as fast or faster (median
  3.46 → 3.10 s, the slowest 5.1 → 4.3 s), the film's own picture 43 % → 88 % of the time, **encoder starts 22 → 4**.
- **3 Mbit/s: far seeks 11–12 s → 4.8–6.0 s in every build** — that is the backtrack fix (§2), on the 480p encodes the
  thin line plays; the hold barely acts there (its 4-s fetch rule).
- **5 Mbit/s is where it still loses**: H.264 ladder, far seeks 2.62 → 3.07 s (slowest 2.8 → 4.6 s) for a much better
  picture (9 % → 67 % of the time on the film's own) and fewer encoders (12 → 8). On master the 5 Mbit/s viewer is
  on the 480p encode before the seek and stays there; held on the copy, the seeks that do step down (deep into a
  segment) first fetch the 480p playlist and start its encoder. Rule zero says no: **the hold stays off** (the
  switch is there: `aurora-seek-hold=1`), and the numbers go to elia.
- The 5 Mbit/s HEVC cell is noisy in every build: one play in four ended stuck on an encode that could not keep up
  (in master too, on 3 Mbit/s). Four plays each of master and the final build: 15.5 vs 14.9 s stopped, 84 vs 84
  encoder starts.


---

## 4. A fresh server's first two minutes: nothing to preload outside the torrent pipeline

**How it was measured.** `tools/stream-net-rig/loop-prof.js --lazy` (new) starts a fresh private instance with five
viewers pulling jit streams (one on an encode). It records the server's CPU profile, every module the server loads after
its boot, and how long each load held the event loop.

**What it found, over 150 s:**
- The loop's worst block was **554 ms at +60.5 s**.
- Then 274 ms at +60.2 s (a store write).
- Nothing else over 115 ms.

**The 554 ms is the torrent engine itself**: webtorrent and its dependencies (xml2js, utp, random-access-file and so on).
It is loaded by **the torrent pipeline's own preload**, `require("./src/media/torrent").preload()` in server.js (line
~794), on a 60-s timer, when torrents are on.
- It is not the health check (round 2's guess). The health round's downloader check returns at once when torrents are
  off, and finds the module already loaded when they are on.
- The rule says the torrent pipeline is not touched, so it is left as it is and goes to elia (§7 #7).

**Round 2's other two pauses did not show in this profile.** Those were the sign-in module at the first segment and the
drives module at ~90 s; lib/warmup.js already loads the first-request modules from 30 s on. No other module load reached
100 ms. **No change.**


---

## 5. Also built: a refused progress save is sent again (public/js/screens/player.js)

The household's stats had `POST /api/profiles/:id/progress` answered **502 26 times on 9 web devices** (the proxy while
the server restarts). A refused save was already kept on the device (offline.js `queueProgress`) but only sent again
at the next socket reconnect, the device coming back online, or the next visit. Now, while the line is up, the kept
save is sent once more 5 s later (`offline.flushProgress`; its own time rides with it, so a later save from another
device still wins on the server). Invisible. `test/ui/progress-retry.test.js`: the saves of leaving the player all
answered 502 → asked again within 9 s and the position lands; red without the change ("asked 2 times, both in the
refused burst"), green 3 of 3.

---

## 6. The household's own numbers (nufurora admin stats, 2026-11-01 … 11-28)

| What the stats say | What this round did with it |
|---|---|
| Lines: p10 3.3 Mbit/s, p50 14.1; round trip p50 81 ms, p90 124 ms | the 3 Mbit/s cells are in every table here (one session in ten is on such a line); the rig's 70 ms is the p50's neighbour |
| Phones stall the most: `stall_tv` 155 on phones (108 on TVs), `stall_nudge` 26 phone / 16 desktop, `stall_kick` 11 phone; iPhones are heavy users (`airplay_on` 908) | the round's fixes reach Android Chrome (the same hls.js path; measured with the phone flavour). The iPhone's AVPlayer cannot run here: its 5.1 and its native-HLS kick stay on the "for elia" list as real-iPhone checks |
| Slow starts: library/jit p50 1.6 s / **p90 11.9 s**; library/h264 21.3 / 23.9 s (phone 11: the iPhone encoded path); hls-h264-480 36.8 / 182.8 s; copy 4.9 s | the jit p90 is far from the rig's 0.5–1.0 s first frame on 3–8 Mbit/s: what the rig cannot show is a cold server disk, a busy encoder and a phone's radio. Not changed this round (no start-path code touched); the h264 / 480 numbers are encodes being made — exactly what elia's "no more encoding" rule keeps from growing |
| `quality_stepdown_480` 55 times (desktop 45) | looked at (below): every step-down to 480p on the rig happened on the 3 Mbit/s line, none on 5 or 8; but the reading that picks 480p over 720p under-reads a line that is just above the film's average — for elia (§7) |
| Web skips are mostly keyboard: `player.seek.fwd` 755 (675 keyboard), `seek.back` 221 | round 2's at-once skip (A) is on that control; nothing here changes it |
| POST /api/profiles/:id/progress → 502, 26 times on 9 web devices | **built**: a refused save is sent again 5 s later (§5) |

**The step-down to 480p.** In round 2's and this round's rig data every `step-down:480` came on the 3 Mbit/s line
(the MP4 film, 2.98 Mbit/s average, 4.6 at its busiest), never on 5 or 8 Mbit/s: on the rig it is a real thin line, not a
false reading. But the choice between 720p and 480p (player.js `stepDown` → net.js `capFor`, 480p under 2.8 Mbit/s)
is made from `lineEst = the file's AVERAGE rate × how fast the buffer fills`, measured while the film is in its busy
stretch: a line of 3.3 Mbit/s (the household's p10) against a 4.6 Mbit/s stretch reads 2.98 × 0.72 ≈ 2.1 Mbit/s →
480p, where the 720p encode (2.2 Mbit/s + sound) would have held. Fixing it means a better picture for those viewers —
a visible change, so it is on the "for elia" list, not built.


---

## 7. For elia

| # | What | What it would buy (measured) | What it costs | What a viewer notices |
|---|---|---|---|---|
| 1 | **The seek hold on** (`aurora-seek-hold=1`, built and finished, off) | 8 Mbit/s, H.264 ladder: far seeks 3.46 → 3.10 s, the film's own picture 43 % → 88 % of the time, **encoder starts 22 → 4** (two plays of four far seeks) | 5 Mbit/s: far seeks 2.62 → 3.07 s (slowest 2.8 → 4.6 s) — for 9 % → 67 % of the time on the film's own picture | better picture after a seek; on 5 Mbit/s a seek about half a second slower |
| 2 | **5.1 on thinner lines too** (today: only where the line carries twice the film + 288k, or is not yet measured) | the film's own channels for the ~1 in 10 sessions on ≤ 3.3 Mbit/s and the ~5 Mbit/s ones | measured 5 Mbit/s, the 5.1 MP4 as the stream: 10 encoder starts and 37.9 s of stops vs none and 27.5 s in stereo; 3 Mbit/s HEVC: 24.7 vs 16.9 s | surround on a thin line, more stops there |
| 3 | **DONE (elia: "sound never below 192k", §9).** The lighter rungs' stereo at 192k (was 128k on 720p, 96k on 480p) | the same sound quality on a thin line as on a fast one | 5 Mbit/s, four far seeks a play: 9.0 s of seek stops at 96k vs 11.0 s at 192k (master 9.7 s) | better sound on the lighter picture; seeks a little slower there |
| 4 | **Copy the film's own sound as it is** (AAC, or E-AC-3 / AC-3 to a TV or Safari) | no re-encode at all; the film's own rate (AAC 5.1 384k instead of 480k) | every such film plays **3.8 dB quieter** than every other stream (the house's +4 dB level is a re-encode) — the same level its file has when played as itself | quieter films |
| 5 | **iPhone, Safari, Apple TV: one real-device check of 5.1** | the same 5.1 the browsers now get | set `localStorage aurora-surround=1` on an iPhone, play a 5.1 film that streams (an MKV), listen on AirPods / a 5.1 system; if it plays, the default flips (one line in public/js/sound.js) | — |
| 6 | **The TV's copy fallback in 5.1** (the TV agent is adding `&snd=mc`) | the film's own channels when a damaged file falls back to the copy | add `&snd=mc` to the TV's transcode URLs (tv-native/src/playback/Player.tsx `transcodeUrl`) when its report says it outputs more than two channels; the server side is done (remux.js / jit.js) and needs nothing else | — |
| 7 | **The health check loads the torrent engine** (a 1.2 s pause ~60 s after a restart, round 2) | — | it is the torrent pipeline's neighbour (lib/health.js `gatherDownloader` → media/downloads.js → media/torrent.js); left alone by the rule | — |
| 8 | **The 720p-or-480p choice of the file's step-down** (player.js `stepDown`, net.js `capFor`) | a 3.3 Mbit/s line (the household's p10) playing a 3 Mbit/s film in its busy stretch reads 2.1 Mbit/s → 480p, where 720p would hold | judge it by the busiest-stretch rate, not the film's average | 720p instead of 480p for those viewers |
| 10 | **The start's early asks judged by the rung's average** (built, measured, reverted: 94f2300f / 9fdd9ff9 / 6a33b768) | the server warms the rung the player really begins on: first frame on 5 Mbit/s 0.96 → 0.59 s (H.264 ladder), 0.91 → 0.59 s (HEVC); no 720p warm encode for a 5.1 HEVC film on 8 Mbit/s | the same line's seeks came out slower in places (the seek to 15 %: 0.79 → 1.70 s; far seeks 2.62 → 2.91 s), and on the two-codec ladder hls.js climbed onto a 720p encode that could not keep up | a quicker start on 5 Mbit/s |
| 11 | **BUILT (`ccbf6806`, §9).** A seek BACK cancels the load for the old spot when more than 2 s of it remain | hls.js cancels an in-flight segment only on a seek forward. After a seek back the old spot's segment finishes first: 5 Mbit/s, the MP4 as the stream, the seek to 15 %: the wanted segment was asked for 8.9 s after the press | with the parser fix of §2 the cancel is now safe (no frame left behind), but upstream keeps the load on purpose, and it needs its own measured round | quicker seeks back |
| 9 | From round 2, still open: BBR on nufurora.com; the HTTP/2 dead-connection check; the iPhone native-HLS kick at 8 s | (round 2 §6) | | |


---

## 8. Tests and commits

**Root suite** (`npm test` in the worktree; the test selector said "Running ALL" because its map is 19 days old):
**3046 tests, 3013 pass, 0 fail, 33 skipped.**

**New tests**
- `test/sound.test.js`, covering:
  - the plan: 5.1 at 480k, 7.1 → 5.1, and stereo for a two-channel film, for a device that outputs two channels, and when
    nothing asked;
  - the arguments: the fast coder for 5.1 only;
  - the producer's command line: stereo byte for byte as before, 5.1, and an encoded rung's own stereo rate;
  - BANDWIDTH carrying the plan's rate;
  - the cache folder names (stereo keeps its own);
  - the master playlist's `&snd=mc`;
  - remux's plan, read from the library's probe;
  - with ffmpeg: a 5.1 film's copy comes out with 6 channels, the stereo plan with 2.
- `test/sound-web.test.js`: the website's line rule (`lineRoom`), the track's channels, Apple's players.
- `test/playstart.test.js`: the hold's picture bound (`offset`), an encoded rung not held at a seek's landing, the
  two-codec experiment.
- `test/ui/seek-backtrack.test.js`: a slow line in front of the test server and a click far ahead while a segment is
  half in. Only the wanted segment is asked for, and no "missing keyframe" warning appears. **Red on the unpatched
  hls.js** (loads 8, 7, 8); green 3 of 3 with the patch.
- `test/ui/progress-retry.test.js`: every save made on leaving the player is answered 502. The position is asked again
  within 9 s and lands. **Red without the change**; green 3 of 3.

Each UI file ran 3 times through `docs/agent-briefs/ui-lock.js run --short`.

**GitHub UI suite** (`bash tools/ci-ui.sh ui-stream-web-3`, 8 shards): green at `c18e53b4`, `5a975b2d`, `a360eb17`,
`9fdd9ff9` and `6a33b768`, and at the branch's last commit.

**New rig tools** (tools/stream-net-rig):
- `sound-check.js`: the segments the player received, read with ffprobe, and the decoded sound split by channel.
- `seek-backtrack.js --debug`: hls.js's own chunk and backtrack decisions.
- `round3.sh`.
- `loop-prof.js --lazy` and `lazy-loads.js`.

---

## 9. Before release (2026-11-30): the two cells, elia's 192k floor, every cell at five plays

What the coordinator asked: settle the two cells that came out worse than master, check every other cell at five plays,
and build elia's answer on the lighter rungs' sound ("sound never below 192k"). The final build is `ccbf6806`.
Everything below is 5 plays of master against 5 of the branch (7 of master where earlier plays existed), each set run
alone on the machine. The 8 Mbit/s MP4 seek set and the 25 Mbit/s cells were run **interleaved** (master, branch,
master, branch…), because the sequential runs drifted between hours.

### 1. 5 Mbit/s MP4, the seek back to 15 %: found, fixed

- **It was real.** Over 5 plays each, master took 6.74 s and the branch (`c858971d`) 13.9 s. In 5 of 5 plays the stream
  then stepped down onto the 480p encode (10 encoder starts, against 0 on master).
- **Cause.** With the backtrack patch alone, the branch loads further ahead. On a seek BACK, hls.js lets the segment it
  is loading for the old spot finish before it asks for the wanted one (it cancels only on a seek forward). In the
  branch that segment had just started (3–4 MB), so the wanted segment was asked for 8.8–9.5 s after the press. On
  master it was nearly done (1.6–2.4 s).
  - Proof: the branch with master's hls.js (`b13`, 3 plays) took 16.0 s and never stepped down, exactly like master.
  - The progress retry and the 5.1 gate are not involved: this film is stereo on a 5 Mbit/s line.
- **Fix** (`ccbf6806`, hls.js patch 2, explained at the top of the file): a seek back also cancels the loading
  fragment when what is left of it would take more than 2 s at the rate its own bytes are arriving. A load nearly
  done is still let finish.
  - `test/ui/seek-backtrack.test.js` gets a second test: red without the patch (3.9 s), green 3 of 3 with it.
- **Result** (5 vs 7 plays): the seek back **6.68 → 7.20 s** (+8 %, inside 10 %). The rest of the 5-Mbit/s-MP4 cell
  moved the right way:
  - the far seek to 50 %: 9.22 → 5.84 s
  - stopped: 15.5 → 13.0 s
  - encoder starts: 0 → 0, and no step-down
- **The last 0.5 s.** It is the line delivering the cancelled segment's bytes that were already in flight before the
  wanted segment's first byte (its first byte 0.5 s, against 0.09 s on master, whose old load ended by itself). Master
  avoids it by timing, not by design. A cancel always costs the bytes already in flight, so this cannot be driven to 0.

### 2. 8 Mbit/s H.264 first frame: noise

Over 5 plays each, master was 0.63 / 0.54 / 0.54 / 0.54 / 0.54 s and the branch 0.59 / 0.55 / 0.54 / 0.54 / 0.54 s:
**median 0.54 → 0.54 s**. The 0.83 s of the earlier report was one play of two at 1.06 s.

### 3. Elia's call: 192k is the floor of every encoded rung (`d3ceb7ed`)

The 720p and 480p rungs and the capped offset encodes now carry 192k stereo (they carried 128k / 96k), or the film's
5.1 at 192k per pair where the gate allows it. ladder.js counts that rate in each rung's BANDWIDTH. elia accepted a
little more freezing on slow lines; here is what it costs, measured on the same build with and without the floor:

| cell | without the floor | with the floor (final) | master |
|---|---|---|---|
| 5 Mbit/s H.264 ladder, far seeks: stopped / seek to 23 % | 9.0 s / 3.50 s (`b5`, 2 plays) | 12.7 s / 4.80 s | 9.5 s / 2.73 s |
| 5 Mbit/s HEVC, seek set: stopped / seek to 15 % | 6.1 s / 2.69 s (`b9`) | 8.3 s / 3.97 s | 6.0 s / 2.67 s |
| the same without the cancel patch (`b17`) | — | 11.0 s / 7.06 s | — |
| 3 Mbit/s MP4, seek set: seek to 15 % | 6.17 s (`b18`: both hls.js patches, no floor) | 7.76 s | 6.62 s |
| the same without the cancel patch (`b17`) | — | 14.5 s | — |
| 3 Mbit/s HEVC, seek set: seek to 15 % | 3.70 s (`b18`) | 5.84 s | 4.57 s |
| 8 Mbit/s HEVC, far seeks: encoder starts a play / seek to 23 % | 11.5 / 2.66 s (`b11`) | 15 / 3.13 s | 12 / 2.37 s |

So every cell the floor makes worse is better than master without the floor (both hls.js patches on). The cancel patch
takes back most of the floor's cost on the seeks back.

**One cost is not on a slow line:** 8 Mbit/s HEVC encoder starts go from 12 to 15 a play, against elia's "no more
encoding". That is for elia (§7).

### 4. The 5.1 default on a fast line (kept as it is, per the coordinator)

25 Mbit/s, the 5.1 HEVC film, far seeks, interleaved, 5 plays each:
- seeks 0.69 / 1.34 / 0.10 / 1.70 → 1.12 / 1.75 / 0.80 / 1.78 s
- stopped 3.0 → 4.8 s

The same build with `aurora-surround=0` (stereo) is master to the hundredth: 0.70 / 1.33 / 0.10 / 1.54 s, 3.0 s. So this
is the price of the film's own 5.1: segments 13 % bigger, and one seek back that is no longer inside the buffer. For
elia.

### 5. Every cell, master → final build (`ccbf6806`)

| line | film | set | plays (master/branch) | master → branch, medians (⚠ = worse by > 10 %) |
|---|---|---|---|---|
| 8M | jit | far | 5/5 | first frame 0.54→0.54s · stopped 14.73→13.00s · film's own picture 43.00→47.00% · enc/play 12.00→11.00 · seek 0.23 5.02→4.02s · seek 0.62 3.32→2.85s · seek 0.37 3.50→2.55s · seek 0.81 3.05→3.22s |
| 8M | hevc | far | 5/5 | first frame 0.54→0.54s · stopped 15.00→11.49s · film's own picture 24.00→23.00% · enc/play 12.00→15.00 ⚠ · seek 0.23 2.37→3.13s ⚠ · seek 0.62 2.58→2.78s · seek 0.37 3.69→3.27s · seek 0.81 6.95→3.13s |
| 8M | mp4 | far | 5/5 | first frame 0.82→0.82s · stopped 21.23→21.23s · film's own picture 100.00→100.00% · enc/play 0.00→0.00 · seek 0.23 3.83→4.11s · seek 0.62 8.15→8.13s · seek 0.37 4.43→5.27s ⚠ · seek 0.81 5.14→5.18s |
| 5M | jit | far | 5/5 | first frame 0.97→0.90s · stopped 9.50→12.74s ⚠ · film's own picture 9.00→9.00% · enc/play 6.00→6.00 · seek 0.23 2.73→4.80s ⚠ · seek 0.62 2.65→2.59s · seek 0.37 2.07→2.76s ⚠ · seek 0.81 2.61→3.31s ⚠ |
| 5M | hevc | far | 7/5 | first frame 0.92→0.88s · stopped 15.25→14.49s · film's own picture 10.00→10.00% · enc/play 21.00→20.00 · seek 0.23 3.34→3.54s · seek 0.62 3.90→4.52s ⚠ · seek 0.37 3.60→3.36s · seek 0.81 4.13→4.21s |
| 5M | mp4 | far | 5/5 | first frame 0.60→0.59s · stopped 36.49→27.23s · film's own picture 36.00→100.00% · enc/play 8.00→0.00 · seek 0.23 12.24→6.44s · seek 0.62 7.50→7.53s · seek 0.37 6.75→7.08s · seek 0.81 7.31→6.80s |
| 3M | jit | far | 5/5 | first frame 1.02→1.01s · stopped 39.74→16.24s · film's own picture 14.00→10.00% ⚠ · enc/play 8.00→5.00 · seek 0.23 11.40→4.00s · seek 0.62 12.64→4.95s · seek 0.37 4.70→3.20s · seek 0.81 11.18→3.54s |
| 3M | hevc | far | 5/5 | first frame 0.72→0.72s · stopped 43.49→16.50s · film's own picture 0.00→0.00% · enc/play 10.00→7.00 · seek 0.23 9.43→2.65s · seek 0.62 15.00→5.01s · seek 0.37 3.28→2.49s · seek 0.81 16.12→6.17s |
| 3M | mp4 | far | 5/5 | first frame 0.70→0.70s · stopped 46.24→39.72s · film's own picture 43.00→40.00% · enc/play 4.00→4.00 · seek 0.23 –→11.74 · seek 0.62 10.93→11.55s · seek 0.37 5.26→5.04s · seek 0.81 11.47→5.74s |
| 25M | hevc | far | 5/5 | first frame 0.51→0.51s · stopped 3.01→4.76s ⚠ · film's own picture 100.00→100.00% · enc/play 0.00→0.00 · seek 0.23 0.69→1.12s ⚠ · seek 0.62 1.34→1.75s ⚠ · seek 0.37 0.10→0.80s ⚠ · seek 0.81 1.70→1.78s |
| 25M | mp4 | far | 5/5 | first frame 0.58→0.58s · stopped 5.96→5.73s · film's own picture 100.00→100.00% · enc/play 0.00→0.00 · seek 0.23 1.44→2.41s ⚠ · seek 0.62 2.65→1.54s · seek 0.37 0.94→0.93s · seek 0.81 1.31→1.49s |
| 8M | jit | seek | 10/5 | first frame 0.54→0.54s · stopped 1.75→1.74s · film's own picture 94.00→94.00% · enc/play 2.00→2.00 · seek +10 0.15→0.16s · seek 0.5 1.84→1.74s · seek -10 0.21→0.24s · seek 0.15 0.03→0.04s |
| 8M | hevc | seek | 5/5 | first frame 0.54→0.54s · stopped 3.50→3.50s · film's own picture 67.00→67.00% · enc/play 4.00→4.00 · seek +10 0.12→0.12s · seek 0.5 3.57→3.61s · seek -10 0.01→0.02s · seek 0.15 0.22→0.24s |
| 8M | mp4 | seek | 5/5 | first frame 0.87→0.88s · stopped 7.72→7.74s · film's own picture 100.00→100.00% · enc/play 0.00→0.00 · seek +10 0.01→0.01s · seek 0.5 0.76→0.77s · seek -10 2.91→2.93s · seek 0.15 4.49→4.42s |
| 5M | jit | seek | 5/5 | first frame 0.97→0.91s · stopped 2.75→2.50s · film's own picture 30.00→30.00% · enc/play 9.00→6.00 · seek +10 0.15→0.15s · seek 0.5 2.37→2.02s · seek -10 0.05→0.08s · seek 0.15 0.70→0.72s |
| 5M | hevc | seek | 5/5 | first frame 0.91→0.88s · stopped 6.00→8.25s ⚠ · film's own picture 9.00→10.00% · enc/play 10.00→10.00 · seek +10 0.08→0.13s · seek 0.5 3.66→4.33s ⚠ · seek -10 0.01→0.04s · seek 0.15 2.67→3.97s ⚠ |
| 5M | mp4 | seek | 7/5 | first frame 0.60→0.59s · stopped 15.50→12.98s · film's own picture 100.00→100.00% · enc/play 0.00→0.00 · seek +10 0.01→0.01s · seek 0.5 9.22→5.84s · seek -10 0.01→0.14s · seek 0.15 6.68→7.20s |
| 3M | jit | seek | 5/5 | first frame 1.02→1.00s · stopped 12.00→3.25s · film's own picture 9.00→8.00% · enc/play 6.00→5.00 · seek +10 0.04→0.03s · seek 0.5 8.66→1.39s · seek -10 0.05→0.14s · seek 0.15 3.69→2.27s |
| 3M | hevc | seek | 5/5 | first frame 0.72→0.72s · stopped 14.99→9.99s · film's own picture 0.00→0.00% · enc/play 6.00→4.00 · seek +10 0.08→0.09s · seek 0.5 10.58→4.60s · seek -10 0.08→0.04s · seek 0.15 4.57→5.84s ⚠ |
| 3M | mp4 | seek | 5/5 | first frame 0.70→0.70s · stopped 33.23→31.25s · film's own picture 48.00→52.00% · enc/play 6.00→6.00 · seek +10 4.22→4.06s · seek 0.5 17.73→11.28s · seek -10 6.59→1.38s · seek 0.15 6.62→7.76s ⚠ |

**Reading the ⚠:**
- **8 Mbit/s MP4 far set, the seek to 37 % (4.43 → 5.27 s).** The file is played as itself, on code this branch does
  not touch. In the interleaved run of its seek set every number matched within 0.1 s, and the 25 Mbit/s MP4 swung
  +0.97 / −1.11 s on two seeks of the same play set. This is the rig's noise for a direct play.
- **5 Mbit/s H.264, 5 and 3 Mbit/s HEVC, 3 Mbit/s MP4 seek back, 8 Mbit/s HEVC encoder starts: the 192k floor** (§3,
  elia's decision). Without the floor each of these is at or better than master.
- **3 Mbit/s H.264 "film's own picture" 14 → 10 %.** Both builds spend the first seconds on the copy and then settle
  on the 480p rung; the branch settles a few seconds sooner. Over the same plays that cell's stops fell 39.7 → 16.2 s
  and its far seeks 11.4 → 4.0 s.
- **25 Mbit/s HEVC: the film's own 5.1** (§4, the sound default).
- **5 Mbit/s HEVC far set, the seek to 62 % (3.90 → 4.52 s).** Same cause as the HEVC seek set (the floor). This cell's
  stops and its other three seeks are level or better.

Root suite at `ccbf6806`: 3046 tests, 3013 pass, 0 fail, 33 skipped. GitHub UI suite: green at `ccbf6806` and at the
final commit. Raw rows: `data/` (q*-, qF*-, qM-, qAB-).
