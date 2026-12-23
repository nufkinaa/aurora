# The performance rig: the server, and the website on it

What the server process spends on CPU, memory and waiting, and how the website
feels on a slow phone, measured on a
private instance with a large made-up household: 1,200 films, 60 shows of 10
episodes, 8 profiles with up to 1,500 history rows, and caches the size a real
server's are. It changes nothing in the product and never contacts the live
server. Scratch files and results go to `EFF_WORK` (default
`<tmp>/aurora-eff-work`, about 60 MB), results in its `results/`.

Needs Node 22, `npm ci`, and `ffmpeg` / `ffprobe` on PATH.

```
node tools/backend-perf/dataset.js                   # once: the library and the household (about 30 s)

node tools/backend-perf/routes.js [--n 30] [--only state,home] [--profile]
     --fresh   every answer made anew, as for somebody who comes back after a while; --soon   without waiting for a quiet server
                                     # every request the website, TV and phone make: first ms, p50/p95, CPU, bytes, ETag
node tools/backend-perf/browse.js [--viewers 1,10,30] [--minutes 2] [--profile]
                                     # people going screen to screen: event-loop delay, /healthz, CPU, memory
node tools/backend-perf/films.js  [--viewers 30] [--mbit 60] [--calm]
                                     # films sent as they are while one person browses: CPU per GB, collections, how long the person waits
node tools/backend-perf/scan.js   [--aftermath] [--cold 300]   # one library rescan; a first scan of 300 new files
node tools/backend-perf/memory.js [--snapshot]       # who owns the heap
node tools/backend-perf/soak.js   --minutes 150      # memory over hours of ordinary use
node tools/backend-perf/boot.js   [--runs 5]         # start -> listening -> warm
node tools/backend-perf/pauses.js [--seconds 100]    # every moment the server answered nobody, and which function it was
node tools/backend-perf/firsts.js [--after 150]      # what the first person waits for when the outside world is slow (made up: fakenet.js)
node tools/backend-perf/evening.js [--weak] [--films 0 --after 60]
                                     # thirty people browsing, five films starting, a scan and a landing: who held everybody up
node tools/backend-perf/restart.js [--runs 3]        # a restart under the keeper: who is turned away, how long the others wait
node tools/backend-perf/pages.js  [--mbit 12] [--cpu 4] [--desktop]
                                     # the website in Chrome: start, pages opening, scrolling, search
node tools/backend-perf/visit.js  [--runs 5] [--only phone-good,desk-far] [--pages]
                                     # opening the website over HTTPS and a shaped line, its caches and service worker on;
                                     # --pages: from page to page, and a search
node --expose-gc tools/backend-perf/joins.js [--rounds 7]    # a piece of a film put together from its keyframe groups: the old way against today's, in turns
```

Every tool takes `--ref <commit>` (that commit's `server.js` and `src/` instead
of the working tree: before against after with the same rig; `pages.js` is run from that
version's own folder), `--label <name>`
(suffix of the result file) and `--weak` (the server held to two CPU cores and
a 512 MB heap).

| File | What it is |
| --- | --- |
| `dataset.js` | Builds the household once. `EFF_SIZE=3tb` in front of any of the tools: 2,500 films and 250 shows of 30 episodes (10,000 files, about 3 TB of real ones); `EFF_SIZE=house`: 150 films, 25 shows, 10 people. `EFF_PROFILES=30`: that many people. |
| `lived.js` | Lets a private server run for a while and keeps its data folder: `EFF_LIVED=1` in front of any of the tools then starts from it (a server that has run before, not one on its first day). |
| `instance.js` | Starts a private server on that data, network out refused, ending with its parent. |
| `probe.js` | Preloaded into it: blocking file calls, writes, timers, child processes, CPU profiles; runs a script inside the process. |
| `people.js` | What a device asks on each screen, for `browse.js` and `evening.js`. |
| `inproc/` | The scripts run inside the server. |

- **CPU ms per request**: the process's user + system time over a window of
  identical requests, less what the idle server burns.
- **loop ms**: event-loop time per request, which is how long everyone else waited.
- Wall-clock figures on a busy PC are upper bounds; CPU seconds, counts and
  bytes do not move with the load.
