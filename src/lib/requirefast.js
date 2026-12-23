// A require() of a module that is already loaded, without asking the disk again.
//
// Node remembers which file "../lib/drives" is only for the folder that loaded it first.
// Written inside a function anywhere else (about a thousand places here, the usual way
// round a circular import) it is worked out anew on every call: 0.15 to 0.2 ms on a busy
// Windows machine, a hundredth of that on Linux. "Make room" asks once per file of the
// library: 43,000 times for one page.
//
// So the answer is kept for every folder, by the rule Node has for the first one: good
// while that file is loaded. A module dropped from require.cache, or one that was not
// found, is looked up as before. (lib/lazy.js does the same for one place at a time, and
// needs no call at all: still the better way for a line that runs per row.)
"use strict";

const install = (Module = require("module")) => {
  const lookUp = Module._resolveFilename;
  const known = new Map(); // "<folder>\0<request>" -> file
  Module._resolveFilename = function (request, parent, isMain, options) {
    if (options || !parent || !parent.path || typeof request !== "string" || request[0] !== ".") return lookUp.call(this, request, parent, isMain, options);
    const at = `${parent.path}\0${request}`;
    const hit = known.get(at);
    if (hit !== undefined && Module._cache[hit]) return hit;
    const file = lookUp.call(this, request, parent, isMain, options);
    known.set(at, file);
    return file;
  };
  return () => { Module._resolveFilename = lookUp; };
};

module.exports = { install };
