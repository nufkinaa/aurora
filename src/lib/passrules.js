// One rule for every NEW password the server accepts. The clients show the same rule
// up front (public/js/passrules.js, tv-native/src/passRules.ts), with a strength
// hint of their own.
//
// At least 4 characters. Existing passwords keep working whatever the rule: it is
// checked when a password is CHOSEN, never at sign-in. At most 128: scrypt would
// take a megabyte.
"use strict";
const MIN = 4;
const MAX = 128;

// -> null when it passes, else { error, code, field } for a 400 body.
const check = (pw, field = "password") => {
  const s = typeof pw === "string" ? pw : pw == null ? "" : String(pw);
  if (s.length < MIN) return { error: `Use at least ${MIN} characters.`, code: "short", field };
  if (s.length > MAX) return { error: `Use at most ${MAX} characters.`, code: "long", field };
  return null;
};

module.exports = { check };
