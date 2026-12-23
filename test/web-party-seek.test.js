// Watching together on the website (public/js/player/seek.js, together.js) against the server's own
// party (src/lib/party.js): one member is the real player code over a film that only counts, the
// other hears what the server sends.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { pathToFileURL } = require("url");
const server = require("../src/lib/party");

const load = (name) => import(pathToFileURL(path.join(__dirname, "..", "public", "js", name)).href);
// an element, a document and a window that take everything and do nothing
const nothing = () => {
  const has = new Map([[Symbol.toPrimitive, () => ""], [Symbol.iterator, function* () {}], ["then", undefined]]);
  return new Proxy(function () {}, {
    get: (t, k) => { if (!has.has(k)) has.set(k, nothing()); return has.get(k); },
    set: (t, k, v) => { has.set(k, v); return true; },
    apply: () => nothing(),
    construct: () => nothing(),
  });
};
const film = () => {
  let base = 0;
  let since = 0;
  const v = {
    paused: true, seeking: false, readyState: 4, duration: 6000, ended: false,
    buffered: { length: 1, start: () => 0, end: () => 6000 },
    addEventListener() {}, removeEventListener() {},
    get currentTime() { return base + (v.paused ? 0 : (Date.now() - since) / 1000); },
    set currentTime(t) { base = t; since = Date.now(); },
    play() { if (v.paused) { since = Date.now(); v.paused = false; } return Promise.resolve(); },
    pause() { base = v.currentTime; v.paused = true; },
  };
  return v;
};
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };

// Elia, on the website, in Dana's party, and it plays
const together = async (t, fn) => {
  const real = {};
  const put = (k, value) => { real[k] = Object.getOwnPropertyDescriptor(global, k); Object.defineProperty(global, k, { value, configurable: true, writable: true }); };
  for (const k of ["document", "window", "addEventListener", "removeEventListener", "matchMedia", "history", "innerWidth", "innerHeight", "requestAnimationFrame", "MutationObserver", "ResizeObserver", "IntersectionObserver"]) put(k, nothing());
  put("location", { hash: "#/play/film", pathname: "/", origin: "http://x" });
  put("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
  put("WebSocket", { OPEN: 1 });
  const { state } = await load("state.js");
  const ws = await load("ws.js");
  const { party } = await load("party.js");
  const { addSeek } = await load("player/seek.js");
  const { addTogether } = await load("player/together.js");
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1e9 });
  const pass = async (ms) => { for (let i = 0; i < ms; i += 10) { t.mock.timers.tick(10); await settle(); } };
  try {
    const dana = { id: "dana", profile: "Dana", ws: {} };
    const elia = { id: "elia", profile: "Elia", ws: {} };
    const heard = [];
    const LINE_MS = 40; // there and back
    const send = (id, data) => { if (id === "dana") heard.push(data); else setTimeout(() => ws.emit(JSON.parse(JSON.stringify(data))), LINE_MS); };
    state.ws = {
      readyState: 1,
      send: (text) => {
        const d = JSON.parse(text);
        if (d.type === "party_state") server.setState(elia, d, send);
        if (d.type === "party_buffer") server.setBuffering(elia, d, send);
      },
    };
    const { code } = server.create(dana, { id: "film", title: "Film" }, send, { device: "d" }).party;
    const video = film();
    const player = {
      item: { id: "film", title: "Film", duration: 6000 }, isTorrent: false, usingTranscode: false, clockBase: 0, video,
      startSteps: {}, stall: {}, reportMark() {}, tryPlay() {}, startHls() {}, updateScrubber() {}, paintSkip() {}, closePanel() {}, note() {}, busy() {},
      topBar: nothing(), overlay: nothing(), panels: {}, panelOpen: () => false,
    };
    addSeek(player);
    addTogether(player);
    server.setState(dana, { playing: true, position: 1000, kind: "play" }, send);
    const joined = server.join(elia, code, send, { device: "e" }).party;
    Object.assign(party, { current: joined, role: "guest", me: joined.you });
    ws.emit({ type: "party_state", code, ...joined.state, kind: "play" });
    await pass(3000);
    const where = () => { const { state: s } = server.get(code); return s.position + (s.playing ? Math.max(0, Date.now() - s.at) / 1000 : 0); };
    assert.equal(video.paused, false);
    assert.ok(Math.abs(video.currentTime - where()) < 1, "they begin together");

    await fn({ player, video, where, pass, heard, playing: () => server.get(code).state.playing });
    clearInterval(player.partySync);
    clearInterval(player.partyDrift);
    for (const off of player.unsubParty) off();
    server.leave(dana, send);
  } finally {
    t.mock.timers.reset();
    Object.assign(party, { current: null, role: null, me: null });
    state.ws = null;
    for (const [k, d] of Object.entries(real)) if (d) Object.defineProperty(global, k, d); else delete global[k];
  }
};

test("watching together on the website: every press of a skip reaches the others", (t) => together(t, async ({ player, video, where, pass, heard, playing }) => {
  // three presses, as a hand makes them
  const before = where();
  heard.length = 0;
  for (let i = 0; i < 3; i++) { player.skip(1); await pass(400); }
  await pass(3000);
  assert.ok(where() - before > 30, `the party went on by all three (${(where() - before).toFixed(1)} s)`);
  assert.equal(playing(), true, "and it plays");
  assert.equal(video.paused, false);
  assert.ok(Math.abs(video.currentTime - where()) < 1, "nobody is left behind the others");
  assert.equal(heard.filter((m) => m.type === "party_state" && m.kind === "seek").length, 3);
}));

test("a browser that starts nothing by itself: 'Join in' some seconds later comes to the others, and does not move them", (t) => together(t, async ({ player, video, where, pass, heard }) => {
  video.pause();
  await pass(8000);
  heard.length = 0;
  player.tapJoinPress();
  await pass(3000);
  assert.ok(Math.abs(video.currentTime - where()) < 1, "they come to where the others are");
  assert.deepEqual(heard.filter((m) => m.type === "party_state"), [], "and the others' film is left alone");
}));
