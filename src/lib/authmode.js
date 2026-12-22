// The sign-in mode, switched live from the admin panel:
//
//   "open"       no accounts; faces are picked freely.
//   "transition" nothing is gated, but everyone is asked inside the app to claim
//                a sign-in of their own.
//   "closed"     a login wall: every data and stream route needs a session, and an
//                account sees only its own profiles.
//
// data/settings.json (what the admin panel writes) wins; config.json's "authMode" is
// for a fresh data folder. The old names "hybrid" and "required" still parse. Read
// per request, so a switch needs NO restart.
const settings = require("./settings");
const config = require("../config");

const MODES = ["open", "transition", "closed"];
const norm = (m) =>
  m === "hybrid" ? "transition" : m === "required" ? "closed" : m;

// In safe mode (settings.json could not be read, lib/jsonstore.js) the mode the
// admin chose is unknown. The doors are then CLOSED: a damaged file must never turn
// a walled server into an open one.
const get = () => {
  if (settings.safeMode) return "closed";
  const m = norm(settings.data.authMode || config.AUTH_MODE);
  return MODES.includes(m) ? m : "open";
};

const set = (mode) => {
  if (!MODES.includes(norm(mode))) return false;
  settings.data.authMode = norm(mode);
  settings.save();
  return true;
};

module.exports = { get, set, MODES };
