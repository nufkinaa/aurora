// Preloaded (node -r, after the fence) into a private instance by
// overnight.test.js: the overnight preparation (src/media/overnight.js) reads
// the time of day through its replaceable deps.now. Left on the wall clock, a
// run between 02:00 and 07:00 is inside the default quiet hours: the
// instance makes tonight's plan by itself and the page never says "No plan
// yet" (seen 2026-11-10 ~03:40 in a whole `npm run test:ui`). This pins that
// clock to a fixed time of day, then lets it run at the real pace — only the
// overnight module's clock: the rest of the app keeps the real time, and
// nothing of the app's code is changed.
//
//   UI_OVERNIGHT_CLOCK=HH:MM   the time of day the overnight clock reads when
//                              the instance boots (the instance's env,
//                              ui-test-server opts.env); unset: nothing is done
const path = require("path");

const at = /^(\d\d):(\d\d)$/.exec(process.env.UI_OVERNIGHT_CLOCK || "");
// (only in the instance itself: the helper processes it forks inherit the -r)
const instance = path.basename(process.argv[1] || "") === "ui-instance.js";
if (at && instance) {
  const root = process.cwd(); // the instance folder (ui-test-server starts it there)
  const overnight = require(path.join(process.env.UI_CODE, "src", "media", "overnight"));
  const target = new Date();
  target.setHours(Number(at[1]), Number(at[2]), 0, 0);
  const offset = target.getTime() - Date.now();
  overnight._internals.deps.now = () => Date.now() + offset;
  process.stdout.write(`[overnight-clock] the overnight clock reads ${at[1]}:${at[2]} at boot (wall clock ${offset >= 0 ? "+" : "-"}${Math.round(Math.abs(offset) / 60000)} min)\n`);
}
