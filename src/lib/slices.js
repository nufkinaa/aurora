// Work of hundreds of milliseconds, done a few at a time: a generator that yields
// wherever it may be left alone for a moment. Requests are answered in between.
//
//   finish(gen)    all of what is left of it, now
//   slowly(gen)    MS at a time, with the event loop free in between -> Promise<what it returns>
//
// Several at once take turns: one slice of one of them per turn of the event loop.
"use strict";
const MS = 2;

const step = (gen, ms) => {
  const until = performance.now() + ms;
  let r;
  do r = gen.next(); while (!r.done && performance.now() < until);
  return r;
};
const finish = (gen) => step(gen, Infinity).value;
const breathe = () => new Promise((resolve) => setImmediate(resolve));

const jobs = [];
let coming = false; // a turn is
const plan = () => { if (!coming && jobs.length) { coming = true; setImmediate(turn); } };
const turn = () => {
  coming = false;
  const job = jobs.shift();
  try {
    const r = job.by(job.gen, job.ms);
    if (r.done) job.resolve(r.value);
    else jobs.push(job);
  } catch (e) {
    job.reject(e);
  }
  plan();
};
const slowly = (gen, { ms = MS, by = step } = {}) => new Promise((resolve, reject) => {
  jobs.push({ gen, ms, by, resolve, reject });
  plan();
});

module.exports = { step, finish, slowly, breathe, MS };
