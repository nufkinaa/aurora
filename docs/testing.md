# Testing and CI

| | Command | What it is |
|---|---|---|
| Server and shared code | `npm test` | `test/*.test.js` on Node's own runner. No browser needed. About 2 minutes. |
| The website | `npm run test:ui` | `test/ui/*.test.js`: the real web app in Chrome or Edge, each file against its own private server. About an hour one file at a time; run the files you touched, or let GitHub run all of them. |
| The TV and phone apps | in `tv-native/`: `npx jest -c jest.logic.config.js` and `npx tsc --noEmit -p .` | Logic tests on plain Node, and the type check. Under a minute. Install with `npm ci --legacy-peer-deps`. |

Needs Node 22, `npm ci`, and for the browser tests Chrome or Edge plus `ffmpeg` on `PATH` (or `FFMPEG_PATH`) with libx264, aac and ac3. No browser is downloaded.

## Browser tests

```sh
node --test test/ui/player.test.js               # one file
node --test --test-name-pattern="Up next" test/ui/player-episodes.test.js
HEADED=1 node --test test/ui/wall.test.js        # watch it in a window
UI_VERBOSE=1 node --test test/ui/live.test.js    # with the private server's log
UI_BROWSER=msedge npm run test:ui                # Edge instead of Chrome
```

(In PowerShell: `$env:HEADED = "1"; node --test test/ui/wall.test.js`.)

A failing test leaves a screenshot and a log (page console, failed requests, the video element, the server's last 200 lines) in `test/ui/artifacts/`. A test also fails on any uncaught page error or `console.error` that is not on its allow-list.

**The private server.** `scripts/ui-test-server.js` copies `src/` and `public/` into a temporary folder with its own port, empty `data/`, a made-up admin password and a small library made with ffmpeg on the first run (kept in `test/ui/.cache/`). The real server, its `config.json` and its `data/` are never touched. Outbound connections are refused, so nothing real can be looked up, downloaded or sent. If the test process dies, the server ends itself within a few seconds.

Start one by hand to click around in it: `node scripts/ui-test-server.js` prints its address and admin password; CTRL-C removes it.

**The library** has two films, one show with three episodes and one film kept aside:

| Title | Why it is there |
|---|---|
| Test Film One | MP4, H.264 + AAC, sidecar subtitles: plays as the file itself |
| Test Film Two | MKV with two AC-3 tracks and embedded subtitles: Chrome cannot decode AC-3, so the server repackages it. Seeking, audio switching and stall recovery are tested here |
| Test Show, episodes 1 to 3 | next episode, Up next, Still watching |
| Test Film Three | dropped into a running library by the live-update test |

### Writing one

```js
const assert = require("node:assert/strict");
const { suite, player } = require("./helpers");

const ui = suite();        // a private server and a browser for this file

ui.test("the film page offers Play", async ({ page, goto, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());            // a new, empty profile for this test
  await goto(`#/movie/${lib.film1.id}`);         // waits for the screen to paint
  assert.equal((await page.textContent(".detail-actions > .btn-primary")).trim(), "Play");
});

ui.run({ concurrency: 3 }); // last line: how many of this file's tests may run at once
```

- Test behaviour a person would notice. Do not pin wording, CSS text, comments or documents.
- Wait for a condition, never for time.
- One profile per test. Tests that share the library on disk or the admin's queue set `concurrency: 1`.
- Select by `aria-label`, role, `data-*` or a long-lived class name.
- Read the position in a film from the clock beside the timeline (`player.clock`); on a repackaged stream the element's own clock can restart at 0.
- A bug found while testing is not fixed in the test: write the right behaviour, mark it `{ todo: "app bug: …" }`, and report it.

Not covered: anything that needs the internet (sources, trailers, real metadata), Web Push delivery, Safari and iOS, and the TV and phone apps on a real screen.

## CI

**`ci.yml`** runs on every push to `master`, on pull requests, nightly, by hand, and on `server-*-stable` tags.

- **Only the tests a change can reach.** While CI runs the tests, `tools/ci/trace-preload.cjs` records every repository file each test file reads. The record (the test map) lives in the Actions cache. `tools/ci/ci-tests.js` compares it with what changed since the last green run of the branch and picks the test files.
- **Everything runs** when there is any doubt: `package.json` dependencies, `.github/`, `tools/ci/` or a shared test helper changed, a changed file nobody is known to read, no fresh map, a range that cannot be worked out, `[ci full]` in a commit message, a nightly or by-hand run, a tag, a re-run. The full rules are in `tools/ci/select-tests.js`.
- **Nothing runs** when only documents, pictures, hand-run tools or untested app files changed.
- **The `tv-native` job** runs when something under `tv-native/` changed, or one of the files outside it that its tests read. `test/ci-changed.test.js` fails when a test starts reading a file the job does not watch.

To make the same choice on your own machine, trace one full run first (without a map the answer is always "everything"):

```sh
AURORA_TRACE_DIR=/tmp/trace NODE_OPTIONS="--require $PWD/tools/ci/trace-preload.cjs" npm test
node tools/ci/build-test-map.js --trace /tmp/trace --out /tmp/test-map.json --full --passed
node tools/ci/ci-tests.js select --map /tmp/test-map.json --base master --head HEAD
```

**`ui.yml`** runs the browser tests in 8 parallel shards, about 10 minutes in all, on pushes to `master`, `rel-*` and `ui-*` branches, or by hand with a list of files. To run them for any branch:

```sh
git push origin HEAD:ui-my-branch
bash tools/ci-ui.sh ui-my-branch --wait     # result per shard, with each failing test; no sign-in needed
```

A failing file is tried once more; a pass then is reported as flaky, never hidden. A file may take 8 minutes, a shard 28. Shards are balanced by `test/ui/durations.json` (`node tools/ci/ui-shards.js --update <timings>` rebalances it). Screenshots of failures are kept as artifacts for 7 days.
