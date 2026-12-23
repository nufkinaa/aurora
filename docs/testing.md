# Testing and CI

| | Command | What it is |
|---|---|---|
| Server and shared code | `npm test` | `test/*.test.js` on Node's own runner. No browser needed. About a minute on an idle PC. |
| The website | `npm run test:ui` | `test/ui/*.test.js`: the real web app in Chrome or Edge, each file against its own private server. Run the files you touched, or let GitHub run all of them. |
| The TV and phone apps | in `tv-native/`: `npx jest -c jest.logic.config.js` and `npx tsc --noEmit -p .` | Logic tests on plain Node, and the type check. Under a minute. Install with `npm ci --legacy-peer-deps`. |

Needs Node 22, `npm ci`, and for the browser tests Chrome or Edge plus `ffmpeg` on `PATH` (or `FFMPEG_PATH`) with libx264, aac and ac3. No browser is downloaded.

## Server tests

```sh
npm test                                                             # all of them, side by side
node -r ./test/support/setup.js --test test/scanner.test.js          # one file
```

`test/support/setup.js` gives every test file a home folder of its own (`AURORA_HOME`), so no test sees the real `config.json`, `data/` or `cache/`. What more than one test needs is in `test/support/`: short films made once with ffmpeg and kept (`media.js`), a pretend ffmpeg (`fake-engine.js`), a clock that runs ahead (`clock.js`). Never test against real time: a test that waits for a deadline moves the clock.

## Browser tests

```sh
node --test test/ui/player.test.js               # one file
node --test --test-name-pattern="Up next" test/ui/player-episodes.test.js
HEADED=1 node --test test/ui/wall.test.js        # watch it in a window
UI_VERBOSE=1 node --test test/ui/live.test.js    # with the private server's log
UI_BROWSER=msedge npm run test:ui                # Edge instead of Chrome
UI_BROWSER=webkit node --test test/ui/title.test.js   # Safari's engine (below)
UI_SHOTS=1 node --test test/ui/calendar.test.js  # also write the tests' pictures to test/ui/artifacts/
```

(In PowerShell: `$env:HEADED = "1"; node --test test/ui/wall.test.js`.)

A failing test leaves a screenshot and a log (page console, failed requests, the video element, the server's last 200 lines) in `test/ui/artifacts/`. A test also fails on any uncaught page error or `console.error` that is not on its allow-list.

**Safari's engine.** `UI_BROWSER=webkit` runs the same tests in Playwright's build of WebKit, where that build is on the machine (`PLAYWRIGHT_BROWSERS_PATH` says where; the tests never download it). `test/ui/support/safari.js` answers there what the tests ask Chrome for through its DevTools: a finger's touches, the edges of an iPhone's screen. What it has no answer to skips the test and says so. It is Safari's engine for layout, history, touches, storage and fetching, and no iPhone: no HLS, no MediaSource (only a film sent as its file plays), no swipe to scroll, no keyboard that comes up, no AirPlay, no Media Session, no Web Audio, no own full screen, no backdrop blur.

**The private server.** `scripts/ui-test-server.js` starts Aurora on a temporary folder of its own: its own port, an empty `data/`, a made-up admin password and a small library made with ffmpeg on the first run (kept in `test/ui/.cache/`). The real server, its `config.json` and its `data/` are never touched. Outbound connections are refused, so nothing real can be looked up, downloaded or sent. If the test process dies, the server ends itself within a few seconds.

Start one by hand to click around in it: `node scripts/ui-test-server.js` prints its address and admin password; CTRL-C removes it.

**The library** has two films, one show with three episodes and one film kept aside:

| Title | Why it is there |
|---|---|
| Test Film One | MP4, H.264 + AAC, sidecar subtitles: plays as the file itself |
| Test Film Two | MKV with two AC-3 tracks and embedded subtitles: Chrome cannot decode AC-3, so the server repackages it. Seeking, audio switching and stall recovery are tested here |
| Test Show, episodes 1 to 3 | next episode, Up next, Still watching |
| Test Film Three | dropped into a running library by the live-update test |

### The robot that presses everything

`test/ui/press-*.test.js` open every page as an iPhone and as an iPad, press every control with a finger (and hold it, and swipe the rows), and go on inside every sheet. A press has to do something, Back has to lead back, and nothing may fail, lie under something else, be smaller than a fingertip or be cut off. The pages are a list in `test/ui/support/pages.js`: a new page needs one line there. It is Chrome with what is known to differ on an iPhone (`support/iphone.js`, `support/apple.js`), not Safari.

```
PRESS="iPhone: My List" PRESS_LOG=1 node test/ui/press-1.test.js   # one page, and what each press did
PRESS_SHOTS=dir node test/ui/press-2.test.js                       # a picture of every page and sheet
```

`test/ui/press-side.test.js` only looks at every page on an iPhone held on its side: words cut off, on each other or in the camera's strip, controls too small for a finger, fields an iPhone zooms in on.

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

Not covered: anything that needs the internet (sources, trailers, real metadata), Web Push delivery, a real iPhone or iPad, and the TV and phone apps on a real screen.

## CI

Two workflows run on every push to `master`, `rel-*` and `ui-*` branches, and always run everything:

- **`ci.yml`**: `npm test` on Linux, and the TV and phone apps' logic tests and type check. `server-*-stable` tags and pull requests run it too.
- **`ui.yml`**: the browser tests, split over several runners. A file that fails is run once more, alone; a pass then is reported as flaky, never hidden. Screenshots of failures are kept as artifacts for 7 days.

To run them for any branch and read the result, with each failing test and no sign-in:

```sh
git push origin HEAD:ui-my-branch
bash tools/ci-ui.sh ui-my-branch --wait
bash tools/ci-ui.sh ui-my-branch --times    # and the seconds each test file took
```
