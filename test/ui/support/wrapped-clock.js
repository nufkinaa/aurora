// Preloaded (node -r, after the fence) into the private instance of wrapped.test.js. Wrapped is about one
// year (src/telemetry.js wrapYear), and before December that year is too short for the ten months of
// evenings wrapped-seed.js lays out: then it is New Year's Eve of the year before for the clock telemetry
// reads, as it is for the seed. The rest of the app keeps the real time.
const path = require("path");
const { today } = require("./wrapped-seed");

// (only in the instance itself: the helper processes it forks inherit the -r)
if (path.basename(process.argv[1] || "") === "ui-instance.js") {
  const { clock } = require(path.join(process.env.UI_CODE, "src", "telemetry"))._internals;
  clock.now = () => today().getTime();
}
