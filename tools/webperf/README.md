# The website's performance rig

Measures the website in this machine's own Chrome against a private, throwaway
Aurora (`instance.js`: the browser tests' server with 400 made-up titles and
made-up pictures). Nothing here touches the live server, and nothing leaves the
machine.

Needs Node 22, `npm ci`, Chrome, ffmpeg, and Python 3 with Pillow (the pictures
are painted once, into `.cache/`).

```
node tools/webperf/instance.js                       # the server, left running (CTRL-C ends it)
node tools/webperf/run.js  --label before            # frame times, input delay, start of a film, heap
node tools/webperf/feel.js --label before --instance tools/webperf/.cache/instance.json
                                                     # start-up and moving around with the server far away
node tools/webperf/tasks.js --label before --instance tools/webperf/.cache/instance.json
                                                     # what each long task at start-up is made of
node tools/webperf/compare.js before after [--full]  # two run.js results as a table
```

To measure an older version with the same rig, unpack it (`git archive`), give
it a `node_modules`, and start `instance.js --repo <that folder>`.

| File | What it is |
| --- | --- |
| `run.js` | Home cold and warm, scrolling, a card held, title pages, tabs, search, the player's start and seeks, memory. By device, look, CPU slowdown and line. |
| `feel.js` | The same person's day over a 70 ms / 250 ms line: `start`, `flows`, and `--only session` for a long session's memory. |
| `tasks.js` | A Chrome trace of Home starting: main-thread time by kind, and the pieces of every task over 50 ms. |
| `slowproxy.js`, `front.js` | The far line, and the HTTPS + HTTP/2 front that stands where Caddy stands on nufurora.com. |
| `lib.js` | Devices, lines, the browser, medians. |

Results go to `out/<label>/` (git-ignored). Compare runs made in the same hour
on a quiet machine; single runs differ by 10-20 %.

How long a film takes to start is `tools/ttff`; freezes in a long play are
`tools/stall-rig`; the server on its own is `tools/backend-perf`.
