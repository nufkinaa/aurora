// Time in a hurry: for the length of one test every timer and Date in the
// process runs on a mocked clock that is moved on by `step` ms at each turn of
// the event loop, so waiting out a 3-second deadline takes milliseconds and
// the test reads as if it had waited. Not for tests with real programs,
// sockets or files in them: those take real time.
"use strict";
module.exports = (t, step = 10) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: Date.now() });
  let on = true;
  const go = () => {
    if (!on) return;
    t.mock.timers.tick(step);
    setImmediate(go);
  };
  setImmediate(go);
  t.after(() => { on = false; });
};
