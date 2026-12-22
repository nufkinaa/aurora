// A require() written INSIDE a function (the usual way round a circular import),
// asked for once instead of on every call.
//
//   const lazy = require("../lib/lazy");
//   const scanner = lazy(require, "./media/scanner");
//   … scanner().findById(id) …
//
// `require("x")` of a loaded module is only fast when THIS folder first loaded it
// under THIS string; otherwise Node resolves the path on every call (40 µs instead
// of under 1 µs on two cores), and some request paths did that per row (Home: 1,771
// calls, 71 ms).
//
// What a call returns is what require() returns at that moment:
//   - the module's CURRENT exports (a replaced `module.exports` is followed);
//   - nothing is remembered until the module has finished loading (circular loads);
//   - a module dropped from require.cache (tests do this) is required again.
module.exports = (req, id) => {
  let file = null;
  let mod;
  return () => {
    if (mod !== undefined && req.cache[file] === mod) return mod.exports;
    const got = req(id);
    try {
      file = req.resolve(id);
      const m = req.cache[file];
      mod = m && m.loaded ? m : undefined;
    } catch {
      mod = undefined; // a built-in, or something require.resolve cannot name: just ask every time
    }
    return got;
  };
};
