// Sign-in rate limiting, per address and per identifier; the reset routes count
// against the same windows. In memory on purpose (one process); scrypt's ~78 ms per
// check is a second throttle.
"use strict";
const { isIPv6 } = require("net");
const { isPrivate } = require("./netaddr");
const FAIL_WINDOW = 15 * 60 * 1000;
const FAIL_MAX = 10;
const fails = new Map(); // key -> [timestamps]

// A key names an address or a profile. An IPv6 address counts by its /64: ONE line is given
// all 2^64 addresses of it, and each would be a window of its own. (At home, and for the
// children's PIN: each device.)
const keyOf = (key) => {
  if (key.startsWith("kidspin:")) return key;
  const at = [/^[a-z]+:/, /^[a-z]+:[a-z]+:/].map((re) => (re.exec(key) || [""])[0].length).find((n) => n && isIPv6(key.slice(n)));
  if (!at || isPrivate(key.slice(at))) return key;
  const [left, right = ""] = key.slice(at).split("::").map((x) => (x ? x.split(":") : []));
  while (left.length + right.length < 8) left.push("0");
  return `${key.slice(0, at)}${[...left, ...right].slice(0, 4).join(":")}::/64`;
};

// `max`/`windowMs`: a stricter window for a key family (the reset routes).
const tooMany = (raw, max = FAIL_MAX, windowMs = FAIL_WINDOW) => {
  const key = keyOf(raw);
  const now = Date.now();
  const list = (fails.get(key) || []).filter((t) => now - t < Math.max(windowMs, FAIL_WINDOW));
  fails.set(key, list);
  return list.filter((t) => now - t < windowMs).length >= max;
};
// Seconds until the oldest counted try leaves the window (for Retry-After).
const retryAfter = (key, max = FAIL_MAX, windowMs = FAIL_WINDOW) => {
  const now = Date.now();
  const list = (fails.get(keyOf(key)) || []).filter((t) => now - t < windowMs).sort((a, b) => a - b);
  if (list.length < max) return 0;
  return Math.max(1, Math.ceil((list[list.length - max] + windowMs - now) / 1000));
};
// the healer reads these as a statistic ("many refusals from one address")
const tellHealer = (key) => {
  if (/^(ip|unlock|admin):(?!p:)/.test(key)) { try { require("./signals").hit("auth-fail", key.replace(/^(ip|unlock|admin):/, "")); } catch {} }
};
const count = (raw, at) => {
  const key = keyOf(raw);
  const list = fails.get(key) || [];
  list.push(at);
  fails.set(key, list);
  // a spray of unique identifiers must not grow the map forever
  if (fails.size > 5000) {
    const now = Date.now();
    for (const [k, v] of fails) {
      if (!v.some((t) => now - t < 24 * 3600 * 1000)) fails.delete(k);
    }
  }
};

const recordFail = (key) => { tellHealer(key); count(key, Date.now()); };

// A guess at a secret, after anyTooMany(keys) said no. The check takes its time (scrypt), so
// a guess counts from before it and is taken back when it was not wrong: counted afterwards,
// a hundred sent at once were all let through before the first of them had failed.
// -> what check() said
const guess = async (keys, check, wrong) => {
  const at = Date.now();
  for (const k of keys) count(k, at);
  let r;
  let bad = false;
  try {
    r = await check();
    bad = wrong(r);
  } finally {
    for (const k of keys) {
      if (bad) { tellHealer(k); continue; }
      const list = fails.get(keyOf(k)) || [];
      if (list.includes(at)) list.splice(list.lastIndexOf(at), 1);
    }
  }
  return r;
};

// The one refusal every limited route answers with: a sentence with the wait,
// the wait in seconds, and the Retry-After header.
const refuse = (res, keys) => {
  let wait = 0;
  for (const k of keys) {
    const [key, max, windowMs] = Array.isArray(k) ? k : [k];
    wait = Math.max(wait, retryAfter(key, max, windowMs));
  }
  wait = wait || 60;
  const m = Math.max(1, Math.ceil(wait / 60));
  res.set("Retry-After", String(wait));
  return res.status(429).json({
    error: `Too many tries. Wait ${m} minute${m === 1 ? "" : "s"}, then try again.`,
    code: "limited",
    retryAfter: wait,
  });
};
// tooMany over several keys; each is "key" or [key, max, windowMs].
const anyTooMany = (keys) => keys.some((k) => (Array.isArray(k) ? tooMany(...k) : tooMany(k)));

module.exports = { FAIL_WINDOW, FAIL_MAX, fails, tooMany, retryAfter, recordFail, guess, refuse, anyTooMany };
