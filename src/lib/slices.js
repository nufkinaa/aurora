// Work of hundreds of milliseconds, done a few at a time: a generator that yields
// wherever it may be left alone for a moment. Requests are answered in between.
//
//   finish(gen)    all of what is left of it, now
//   slowly(gen)    MS at a time, with the event loop free in between -> Promise<what it returns>
"use strict";
const MS = 8;

const step = (gen, ms) => {
  const until = performance.now() + ms;
  let r;
  do r = gen.next(); while (!r.done && performance.now() < until);
  return r;
};
const finish = (gen) => step(gen, Infinity).value;
const breathe = () => new Promise((resolve) => setImmediate(resolve));
const slowly = async (gen, { ms = MS, by = step } = {}) => {
  for (;;) {
    const r = by(gen, ms);
    if (r.done) return r.value;
    await breathe();
  }
};

module.exports = { step, finish, slowly, breathe, MS };
