// Watching together on the website (public/js/party.js, player/seek.js, player/together.js) against
// the server's own party (src/lib/party.js): one member is the real code over a film that only
// counts, the other hears what the server sends.
"use strict";
const { test, mock } = require("node:test");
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
// …and a page that remembers what was made on it: press("player.party.start"), words("party-wait")
const page = () => {
  const made = [];
  const document = nothing();
  document.hidden = false;
  document.createElement = () => {
    const node = nothing();
    const own = { node, on: {}, attrs: {} };
    node.addEventListener = (k, fn) => { own.on[k] = fn; };
    node.setAttribute = (k, v) => { own.attrs[k] = v; };
    made.push(own);
    return node;
  };
  return {
    document,
    press: (ui) => made.filter((x) => x.attrs["data-ui"] === ui).pop().on.click({}),
    words: (cls) => String(made.filter((x) => x.node.className === cls).pop().node.textContent),
  };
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
// Elia is in Dana's party, and it plays
const together = (t, fn) => onTheWebsite(t, {}, async (all) => {
  await all.pass(3000);
  assert.deepEqual(all.names(all.code), ["Dana", "Elia"]);
  assert.equal(all.video.paused, false);
  assert.ok(Math.abs(all.video.currentTime - all.where()) < 1, "they begin together");
  await fn(all);
});
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };

// (one clock for the whole file: a new one gives its timers the numbers of the last one's)
mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1e9 });
const FILM = { id: "film", title: "Film", duration: 6000 };
// Dana leads, and her film plays; Elia opens the player. `link`: with the link of her party
const onTheWebsite = async (t, { link = true } = {}, fn) => {
  const real = {};
  const put = (k, value) => { real[k] = Object.getOwnPropertyDescriptor(global, k); Object.defineProperty(global, k, { value, configurable: true, writable: true }); };
  const { document, press, words } = page();
  put("document", document);
  for (const k of ["window", "addEventListener", "removeEventListener", "matchMedia", "history", "innerWidth", "innerHeight", "requestAnimationFrame", "MutationObserver", "ResizeObserver", "IntersectionObserver"]) put(k, nothing());
  put("location", { hash: "#/play/film", pathname: "/", origin: "http://x" });
  put("performance", { now: () => Date.now() });
  put("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
  put("WebSocket", { OPEN: 1 });
  const { state } = await load("state.js");
  const ws = await load("ws.js");
  const { party } = await load("party.js");
  const { addSeek } = await load("player/seek.js");
  const { addTogether } = await load("player/together.js");
  const pass = async (ms) => { for (let i = 0; i < ms; i += 10) { mock.timers.tick(10); await settle(); } };
  let over = () => {};
  try {
    const LINE_MS = 40; // there and back
    const dana = { id: "dana", profile: "Dana", profileId: "pd" };
    const heard = []; // by Dana
    let lines = 0;
    let elia; // his line: a new one each time it comes back
    const send = (id, data) => { if (id === "dana") heard.push(data); else setTimeout(() => { if (elia && id === elia.id) ws.emit(JSON.parse(JSON.stringify(data))); }, LINE_MS); };
    const answer = (r, ok) => send(elia.id, r.error ? { type: "party_error", message: r.error } : { type: ok, party: r.party });
    const does = { // (as realtime.js handles them)
      party_create: (d) => answer(server.create(elia, d.item, send, { device: d.device, to: d.to }), "party_created"),
      party_join: (d) => {
        const r = server.join(elia, d.code, send, { device: d.device, aside: !!(d.rejoin && d.aside) });
        const again = d.rejoin ? { rejoin: true, code: d.code } : {};
        send(elia.id, r.error ? { type: "party_error", message: r.error, ...again } : { type: "party_joined", party: r.party, ...again });
      },
      party_leave: (d) => server.leave(elia, send, { handover: !!d.handover }),
      party_state: (d) => { const r = server.setState(elia, d, send); if (r.error) send(elia.id, { type: "party_error", message: r.error, lost: true }); },
      party_buffer: (d) => server.setBuffering(elia, d, send),
      party_item: (d) => server.setItem(elia, d.item, send),
    };
    const line = {
      drop: () => { const gone = elia; elia = null; state.ws = null; server.drop(gone, send); },
      back: () => {
        const mine = elia = { id: `elia${++lines}`, profile: "Elia", profileId: "pe" };
        state.ws = { readyState: 1, close() {}, send: (text) => { const d = JSON.parse(text); if (elia === mine && does[d.type]) does[d.type](d); } };
        ws.emit({ type: "welcome" });
      },
    };
    line.back();
    const { code } = server.create(dana, FILM, send, { device: "d" }).party;
    server.setState(dana, { playing: true, position: 1000, kind: "play" }, send);
    const video = film();
    const said = [];
    const player = {
      item: FILM, isTorrent: false, usingTranscode: false, clockBase: 0, video,
      startSteps: {}, stall: {}, reportMark() {}, tryPlay() {}, startHls() {}, updateScrubber() {}, paintSkip() {}, closePanel() {}, note: (s) => said.push(s), busy() {},
      topBar: nothing(), overlay: nothing(), panels: {}, panelOpen: () => false, streamMeta: () => null,
    };
    if (link) location.hash = `#/play/film?party=${code}`;
    addSeek(player);
    addTogether(player);
    over = () => {
      clearInterval(player.partySync);
      clearInterval(player.partyDrift);
      for (const off of player.unsubParty) off();
      if (elia) server.leave(elia, send);
      server.leave(dana, send);
    };
    const whereIs = (c) => { const { state: s } = server.get(c); return s.position + (s.playing ? Math.max(0, Date.now() - s.at) / 1000 : 0); };
    const names = (c) => ((server.get(c) || {}).members || []).map((m) => m.name);
    await fn({ player, video, said, line, code, dana, send, heard, pass, press, words, party, server, names, whereIs, where: () => whereIs(code), playing: () => server.get(code).state.playing });
  } finally {
    over();
    await pass(5000); // (nothing of this one is under way when the next begins)
    Object.assign(party, { current: null, role: null, me: null, aside: false });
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

test("Back is pressed before the server has answered: nobody stays behind in the party, and the next film moves nobody", (t) => onTheWebsite(t, {}, async ({ player, pass, names, code, party }) => {
  player.exited = true; // (letGo in screens/player.js, which has no party to leave yet)
  await pass(3000);
  assert.deepEqual(names(code), ["Dana"]);
  assert.equal(party.current, null, "(else Pause in the next film stopped Dana's)");
}));

test("'Start with a link' pressed twice is one party, and its code is a real one", (t) => onTheWebsite(t, { link: false }, async ({ player, pass, press, party, server, names, said }) => {
  player.panels.together.build();
  press("player.party.start");
  press("player.party.start");
  await pass(1000);
  assert.deepEqual(said, [], "nothing went wrong");
  assert.ok(server.get(party.current.code), "the code that is on the screen");
  assert.deepEqual(names(party.current.code), ["Elia"]);
}));

test("the line goes twice within a few seconds: he has his place again, and hears the others", (t) => together(t, async ({ line, pass, server, dana, code, send, video }) => {
  line.drop();
  line.back();
  await pass(60); // (his place is asked for, and the line goes before the answer)
  line.drop();
  await pass(1000);
  line.back();
  await pass(6000);
  assert.equal(server.get(code).members.find((m) => m.name === "Elia").away, false);
  server.setState(dana, { playing: false, position: 1010, kind: "pause" }, send);
  await pass(500);
  assert.equal(video.paused, true, "(he played on alone, and was put out two minutes later)");
}));

test("Play while everyone waits for somebody: the words go", (t) => together(t, async ({ player, video, pass, server, dana, send, words, playing, where }) => {
  server.setBuffering(dana, { buffering: true, position: where() }, send);
  await pass(200);
  assert.equal(words("party-wait"), "Waiting for Dana…");
  assert.equal(video.paused, true);
  player.togglePlay();
  await pass(500);
  assert.deepEqual([playing(), video.paused, words("party-wait")], [true, false, ""]);
}));

test("the party ends while he stands for the others: his film goes on; one that a person paused stays paused", (t) => together(t, async ({ player, video, pass, server, dana, code, send, where }) => {
  const kim = { id: "kim", profile: "Kim", profileId: "pk" };
  server.join(kim, code, send, { device: "k" });
  server.setBuffering(kim, { buffering: true, position: where() }, send);
  await pass(200);
  assert.equal(video.paused, true);
  server.leave(dana, send);
  await pass(200);
  assert.equal(player.inParty(), false);
  assert.equal(video.paused, false);
}));

test("…paused by a person", (t) => together(t, async ({ video, pass, server, dana, send }) => {
  server.setState(dana, { playing: false, position: 1010, kind: "pause" }, send);
  await pass(200);
  server.leave(dana, send);
  await pass(200);
  assert.equal(video.paused, true);
}));

// (his film has nothing to play for `ms`: it stands where it is)
const hangs = async (video, pass, ms) => {
  const real = Object.getOwnPropertyDescriptor(video, "currentTime");
  let at = video.currentTime;
  Object.defineProperty(video, "currentTime", { configurable: true, get: () => at, set: (x) => { at = x; } });
  video.readyState = 1;
  await pass(ms);
  Object.defineProperty(video, "currentTime", real);
  video.currentTime = at;
  video.readyState = 4;
};
test("the others went on without him ('They will catch up'): he does, once his film is there", (t) => together(t, async ({ video, pass, heard, where }) => {
  await hangs(video, pass, 28000); // (they wait twenty seconds, no longer)
  assert.ok(heard.some((m) => m.gaveUp && m.gaveUp[0] === "Elia"));
  await pass(6000);
  assert.ok(Math.abs(video.currentTime - where()) < 1, `${(where() - video.currentTime).toFixed(1)} s behind them, and up to ten were left for twenty minutes`);
}));

test("alone in a party his film hangs: nothing waits for him but he himself, and nothing of the film is jumped over", (t) => onTheWebsite(t, { link: false }, async ({ player, video, pass, press, said, words, whereIs, party }) => {
  player.panels.together.build();
  video.currentTime = 500;
  video.play();
  press("player.party.start");
  await pass(3000);
  const at = video.currentTime;
  await hangs(video, pass, 28000);
  await pass(5000);
  assert.deepEqual(said, [], "(he was told 'Going on without Elia. They will catch up')");
  assert.equal(words("party-wait"), "");
  assert.equal(video.paused, false);
  assert.ok(Math.abs(video.currentTime - (at + 5)) < 1.5, `${video.currentTime - at}`);
  assert.ok(Math.abs(whereIs(party.current.code) - video.currentTime) < 1, "and the party is where his film is");
}));

test("on to the next episode: the last seconds of the one before are not where it begins", (t) => onTheWebsite(t, { link: false }, async ({ player, video, pass, press, party, server }) => {
  const { setPartyItem } = await load("party.js");
  player.panels.together.build();
  video.currentTime = 5900;
  video.play();
  press("player.party.start");
  await pass(2000);
  player.keepParty = true; // (as goNext does, player/next.js; the player goes a moment later)
  setPartyItem({ id: "next", title: "The next one" });
  await pass(1000);
  assert.deepEqual([party.current.state.playing, party.current.state.position], [false, 0]);
  assert.deepEqual([server.get(party.current.code).state.playing, server.get(party.current.code).state.position], [false, 0]);
}));

test("back in his own party he is not told that he watches with himself", (t) => together(t, async ({ player, pass, server, dana, send, said, code }) => {
  assert.deepEqual(said.splice(0), ["You are watching with Dana"]);
  server.leave(dana, send, { handover: true });
  await pass(200);
  // (the page is loaded again)
  const { party } = await load("party.js");
  party.current = null;
  const { addTogether } = await load("player/together.js");
  const again = { ...player };
  addTogether(again);
  await pass(2000);
  assert.ok(party.current && party.current.code === code && party.role === "host");
  assert.deepEqual(said.filter((s) => /^You are watching/.test(s)), ["You are watching together"]);
  clearInterval(again.partySync);
  clearInterval(again.partyDrift);
  for (const off of again.unsubParty) off();
}));
