// WHOSE GOODBYE IS IT, for the offset transcodes the TV app plays (media/remux.js,
// media/torrent-transcode.js). A closing player says goodbye so its encoder is free
// at once; without it the job holds one of the few encoder slots until the idle
// sweep, 2.5 minutes later.
//
// THE RULE, the same as jit.release's: an id in a URL is easy to guess, so a goodbye
// stops only what was that viewer's to stop.
//   * nothing at all unless that viewer read this title (any of its jobs)
//     within VIEWER_TTL_MS;
//   * of the title's running jobs, every one that no OTHER viewer has asked
//     anything of within ABANDONED_MS (a playing reader asks at least that often).
// With `viewer` undefined (the server's own callers, tests): every running job of the title.
//
// Pure bookkeeping: the callers own the jobs and stop them.
const VIEWER_TTL_MS = 10 * 60 * 1000;
const ABANDONED_MS = 20000;

// `job.viewers`: viewer -> when they last asked this job for anything.
const note = (job, viewer, now = Date.now()) => {
  if (!job || !viewer) return;
  const seen = job.viewers || (job.viewers = new Map());
  seen.set(viewer, now);
  if (seen.size > 32) for (const [v, at] of seen) if (now - at > VIEWER_TTL_MS) seen.delete(v);
};

// Is somebody other than `viewer` in this job?
const othersIn = (job, viewer, now = Date.now()) => {
  for (const [v, at] of (job && job.viewers) || []) if (v !== viewer && now - at <= ABANDONED_MS) return true;
  return false;
};

// entries: [[key, job]] — the jobs of ONE title. → the keys to stop now.
// (The leaving viewer is struck off every one of them either way.)
const toStop = (entries, viewer, now = Date.now()) => {
  const owned = viewer !== undefined;
  if (owned) {
    if (!viewer) return [];
    const mine = entries.some(([, j]) => j.viewers && j.viewers.has(viewer) && now - j.viewers.get(viewer) <= VIEWER_TTL_MS);
    if (!mine) return [];
  }
  const out = [];
  for (const [key, j] of entries) {
    if (owned && j.viewers) {
      j.viewers.delete(viewer);
      if (othersIn(j, viewer, now)) continue; // somebody else is in this film
    }
    if (!j.proc) continue; // finished (or never started): nothing runs
    out.push(key);
  }
  return out;
};

module.exports = { note, othersIn, toStop, VIEWER_TTL_MS, ABANDONED_MS };
