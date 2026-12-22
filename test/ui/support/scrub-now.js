// Preloaded into a private instance by scrub-preview.test.js: the progress
// bar's pictures (src/media/scrubsprites.js) are made for the whole library
// in the quiet hours only. Here it is always three in the morning, and the
// library is looked at every second instead of every ten minutes.
const path = require("path");

if (path.basename(process.argv[1] || "") === "ui-instance.js") { // (not the helper processes it forks)
  const scrub = require(path.join(process.env.UI_CODE, "src", "media", "scrubsprites"));
  scrub._internals.deps.date = () => new Date(2026, 0, 15, 3);
  scrub._internals.deps.cpuBusy = () => false; // (at home it waits until the computer has nothing better to do)
  setInterval(() => scrub.pump(), 1000).unref();
}
