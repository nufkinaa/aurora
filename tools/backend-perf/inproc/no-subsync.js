// Preloaded by films.js --calm: the made-up library has thousands of subtitles that nobody has
// matched to their film yet, and matching them keeps a core busy for hours. A server that has
// been running for a week has done that.
const Module = require("module");
const load = Module._load;
Module._load = function (request) {
  const m = load.apply(this, arguments);
  if (/subaudio$/.test(request) && m && m.enqueue) m.enqueue = () => false;
  return m;
};
