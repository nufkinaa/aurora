// "Say it once a minute per key", with a bound on the keys: whoever is refused can
// choose them (the start of a path). At most `max` are kept; when they are all
// fresh, a new key is not said in that window.
//
//   const due = sayOnce({ max: 500, windowMs: 60000 });
//   if (due(key)) console.warn(...)
"use strict";

const sayOnce = ({ max = 500, windowMs = 60 * 1000 } = {}) => {
  const said = new Map(); // key -> last said at
  const due = (key, now = Date.now()) => {
    const last = said.get(key);
    if (last !== undefined && now - last <= windowMs) return false;
    if (last === undefined && said.size >= max) {
      for (const [k, at] of said) if (now - at > windowMs) said.delete(k);
      if (said.size >= max) return false;
    }
    said.set(key, now);
    return true;
  };
  due.size = () => said.size;
  return due;
};

module.exports = { sayOnce };
