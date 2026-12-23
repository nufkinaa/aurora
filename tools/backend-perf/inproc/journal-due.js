// Runs INSIDE the private instance (probe /exec): how often profiles.json was written whole,
// and (due) the watch journal's oldest row has waited its fifteen minutes.
module.exports = ({ due }, ctx) => {
  const { store, journal } = ctx.req("src/profiles")._internals;
  if (due) journal().waitingSince = Date.now() - 16 * 60 * 1000;
  return { writes: store.writes };
};
