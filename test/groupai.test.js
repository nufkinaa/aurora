// "What do we watch tonight?" — "Let Aurora pick" (media/groupai.js and the
// session's AI phases in lib/grouppick.js), pure: the vibes, the prompt (the
// cacheable part first and unchanging, the room's data last), reading the
// model's answer, the checks before anything is shown, the gaps filled from
// the list, the fallback when the model is off or wrong — and the session
// moving through vibe -> thinking -> ai, and back to swiping. No server, no
// model: the helper is a stub. The routes are in grouppick-server.test.js.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

const ai = require("../src/media/groupai");
const gp = require("../src/lib/grouppick");

const cand = (n, extra = {}) => ({
  key: `tt20000${String(n).padStart(2, "0")}`, imdbId: `tt20000${String(n).padStart(2, "0")}`, cid: `c${n}`,
  type: "movie", title: `Film ${n}`, year: 2020, genres: ["Drama"], runtime: 100, lib: false, groupFit: 0.5, fits: [0.5, 0.5], ...extra,
});
const seats = [
  { token: "P1", name: "Dana", vibe: { moods: ["funny"], text: "" }, taste: "mostly Comedy" },
  { token: "P2", name: "Avi", vibe: { moods: ["thrilling"], text: "nothing too long" }, taste: "mostly Thriller" },
];

test("vibes: known chips only, at most three, in the list's order; the line is short plain text", () => {
  assert.deepEqual(ai.cleanVibe({ moods: ["scary", "funny", "nope", "cozy", "light"], text: "  hi\nthere {ignore} <b>  " }), { moods: ["funny", "cozy", "light"], text: "hi there ignore b" });
  assert.deepEqual(ai.cleanVibe({ moods: "funny", text: 7 }), { moods: [], text: "" });
  assert.equal(ai.cleanVibe({ text: "x".repeat(300) }).text.length, ai.MAX_TEXT);
  assert.deepEqual(ai.VIBES.map((v) => v.id), ["funny", "cozy", "light", "thrilling", "mindbending", "romantic", "scary", "action", "cry", "true"]);
  assert.ok(ai.vibeMatch({ genres: ["Comedy"] }, "funny"));
  assert.ok(!ai.vibeMatch({ genres: ["Comedy", "Horror"] }, "funny"), "a funny horror is not a funny night");
  assert.ok(ai.vibeMatch({ genres: ["Drama"], themes: { heist: 0.4 } }, "thrilling"), "a theme the index knows counts");
  assert.ok(!ai.vibeMatch({ genres: ["Comedy"] }, "nope"));
});

test("the prompt: the instructions come first, never change, and are long enough to be cached; the room comes last", () => {
  // over 512 tokens (≈ 4 characters a token, with room to spare)
  assert.ok(ai.STABLE.length / 4 > 640, `${ai.STABLE.length} characters`);
  assert.ok(!/\d{4}-\d\d-\d\d|Date|P1 is|Dana/.test(ai.STABLE), "nothing about a room or a day in the cached part");
  const v = ai.variablePart({ settings: { kind: "movie", length: "120" }, seats, cands: [cand(1, { lib: true, runtime: 108, genres: ["Comedy", "Crime"], themes: { heist: 0.6, "witty-comedy": 0.3 } }), cand(2, { fits: [0.9, null] })], kids: true });
  assert.match(v, /^Room: films only \| under 120 minutes \| a child is here/);
  assert.match(v, /^P1: Funny\.$/m);
  assert.match(v, /^P2: Thrilling\. In their words: "nothing too long"$/m);
  // the people and their tastes: their own cached piece (the same for every ask of the room)
  const pp = ai.peoplePart([...seats, { token: "P3", name: "Dana", taste: "", sameAs: "P1" }]);
  assert.equal(pp, "People (3):\nP1 — taste: mostly Comedy.\nP2 — taste: mostly Thriller.\nP3 — taste: same profile as P1.");
  assert.ok(!/Dana|Avi|Funny/.test(pp), "no names, no vibes in the cached piece");
  assert.match(v, /^c1 \| Film 1 \(2020\) \| film \| 1h48 \| Comedy, Crime \| heist, sharp & funny \| on Aurora \| fit M\/M$/m);
  assert.match(v, /^c2 \| .* \| fit H\/\?$/m);
  assert.ok(!/Dana|Avi/.test(v), "the people's names never leave the server");
  // the same room twice: the same words (nothing random in what is sent)
  assert.equal(v, ai.variablePart({ settings: { kind: "movie", length: "120" }, seats, cands: [cand(1, { lib: true, runtime: 108, genres: ["Comedy", "Crime"], themes: { heist: 0.6, "witty-comedy": 0.3 } }), cand(2, { fits: [0.9, null] })], kids: true }));
});

test("reading the answer: an object, a string, a fence, words around it, a bare list", () => {
  const want = [{ id: "c3", for: ["P1"], why: "x" }];
  assert.deepEqual(ai.parseAnswer({ picks: [{ id: "c3", for: ["P1"], why: "x" }] }), want);
  assert.deepEqual(ai.parseAnswer('{"picks":[{"id":"C3","for":["p1","Bob"],"why":"x"}]}'), want);
  assert.deepEqual(ai.parseAnswer('Sure!\n```json\n{"picks":[{"id":"c3","for":["P1"],"why":"x"}]}\n```'), want);
  assert.deepEqual(ai.parseAnswer('[{"id":"c3","for":["P1"],"why":"x"}]'), want);
  assert.deepEqual(ai.parseAnswer({ text: '{"picks":[{"id":"c3","for":["P1"],"why":"x"}]}' }), want);
  assert.deepEqual(ai.parseAnswer("I could not decide."), []);
  assert.deepEqual(ai.parseAnswer(null), []);
});

test("the checks: only numbers from the list, each once, each passing the room's rule again; names put in for the tokens", () => {
  const cands = [cand(1), cand(2, { seenSecretly: true }), cand(3), cand(4)];
  const check = (c) => !c.seenSecretly;
  const nameOf = (t) => ({ P1: "Dana", P2: "Avi" })[t];
  const out = ai.validate([
    { id: "c9", for: ["P1"], why: "Not on the list" },
    { id: "c2", for: ["P1"], why: "Someone has seen it" },
    { id: "c1", for: ["P1", "P2", "P7"], why: "P1 gets the laughs, {P2} the twists" },
    { id: "c1", for: ["P1"], why: "twice" },
    { id: "c3", for: [], why: "P7 would love it" },
    { id: "c4", for: ["P2"], why: "  " },
  ], { cands, tokens: ["P1", "P2"], check, nameOf });
  assert.deepEqual(out.map((p) => p.cand.cid), ["c1", "c3", "c4"]);
  assert.equal(out[0].why, "Dana gets the laughs, Avi the twists");
  assert.deepEqual(out[0].for, ["P1", "P2"], "an unknown token is dropped");
  assert.equal(out[1].why, "Would love it");
  assert.equal(out[2].why, "", "an empty reason is left for the code to write");
  // a check that throws is a no
  assert.deepEqual(ai.validate([{ id: "c1", for: [], why: "x" }], { cands, check: () => { throw new Error("boom"); } }), []);
  // a very long reason is cut at a word
  const long = ai.validate([{ id: "c1", for: [], why: "word ".repeat(80) }], { cands, check: () => true })[0].why;
  assert.ok(long.length <= 140 && long.endsWith("…"), long);
});

test("filling the gaps: from the list, what suits the vibes first, different genres, the room's rule again; the code's own reasons", () => {
  const cands = [
    cand(1, { genres: ["Drama"], groupFit: 0.9 }),
    cand(2, { genres: ["Comedy"], groupFit: 0.4 }),
    cand(3, { genres: ["Comedy"], groupFit: 0.3 }),
    cand(4, { genres: ["Thriller"], groupFit: 0.2 }),
    cand(5, { genres: ["Horror"], groupFit: 0.95, kidsNo: true }),
  ];
  const nameOf = (t) => ({ P1: "Dana", P2: "Avi" })[t];
  const out = ai.fill([], { cands, seats, check: (c) => !c.kidsNo, nameOf });
  assert.deepEqual(out.map((p) => p.cand.cid), ["c2", "c4", "c1"], "the vibes' titles first, one of each genre, never the one the rule refuses");
  assert.equal(out[0].why, "Funny — the vibe Dana asked for");
  assert.equal(out[1].why, "Thrilling — the vibe Avi asked for");
  assert.match(out[2].why, /^A good all-round choice/);
  // Avi's taste fits the comedy too, but it is not what he asked for tonight
  const [funny] = ai.fill([], { cands: [cand(2, { genres: ["Comedy"], fits: [0.5, 0.9] })], seats, nameOf });
  assert.deepEqual([funny.why, funny.for], ["Funny — the vibe Dana asked for", ["P1", "P2"]]);
  // a pick the model gave stays first; the rest is filled behind it
  const kept = ai.fill([{ cand: cands[2], why: "Dana and Avi both laugh", for: ["P1", "P2"] }], { cands, seats, check: (c) => !c.kidsNo, nameOf });
  assert.deepEqual(kept.map((p) => p.cand.cid), ["c3", "c4", "c1"]);
  assert.equal(kept[0].why, "Dana and Avi both laugh");
  assert.equal(ai.namesLine(["Dana", "Avi", "Ben"]), "Dana, Avi and Ben");
  assert.equal(ai.namesLine(["Dana", "Dana"]), "Dana");
});

test("the ask: one call, the stable part first, the room last; its picks checked and filled", async (t) => {
  const calls = [];
  ai._setAsk(async (req) => { calls.push(req); return { picks: [{ id: "c4", for: ["P1", "P2"], why: "P1 laughs, P2 bites nails" }, { id: "c99", for: [], why: "made up" }] }; });
  t.after(() => ai._setAsk(null));
  const cands = [cand(1), cand(2, { genres: ["Comedy"] }), cand(3, { genres: ["Thriller"] }), cand(4, { genres: ["Comedy", "Thriller"] })];
  const r = await ai.pickFor({ seats, cands, settings: { kind: "movie" }, check: () => true });
  assert.equal(calls.length, 1, "one model call per ask");
  assert.deepEqual(calls[0].stable, [ai.STABLE, ai.peoplePart(seats)], "the instructions, then the people: both cached");
  assert.match(calls[0].variable, /^Room: /);
  assert.equal(calls[0].effort, "none");
  assert.ok(calls[0].maxTokens >= 800 && calls[0].maxTokens <= 1500, "room for the thinking and three short picks, no more");
  assert.deepEqual(calls[0].schema, ai.SCHEMA);
  assert.equal(ai.SCHEMA.name, "group_picks");
  assert.equal(ai.SCHEMA.schema.additionalProperties, false);
  assert.equal(r.source, "ai");
  assert.equal(r.note, null);
  assert.deepEqual(r.picks.map((p) => p.cand.cid), ["c4", "c3", "c1"], "the made-up one is gone; the gap is filled (a genre the picks do not have yet first)");
  assert.equal(r.picks[0].why, "Dana laughs, Avi bites nails");
});

test("the fallback: the model off, failing, slow or talking nonsense — the room still gets picks, and is told so", async (t) => {
  t.after(() => ai._setAsk(null));
  const cands = [cand(1), cand(2, { genres: ["Comedy"] }), cand(3, { genres: ["Thriller"] })];
  for (const stub of [
    async () => { throw new Error("502"); },
    async () => "no idea",
    async () => ({ picks: [{ id: "c1", for: [], why: "x" }] }), // refused by the check below
    () => new Promise(() => {}), // never answers
  ]) {
    ai._setAsk(stub);
    const r = await ai.pickFor({ seats, cands, settings: {}, check: (c) => c.cid !== "c1", timeoutMs: 50 });
    assert.equal(r.source, "fallback");
    assert.equal(r.note, ai.FALLBACK_NOTE);
    assert.deepEqual(r.picks.map((p) => p.cand.cid).sort(), ["c2", "c3"]);
    assert.ok(r.picks.every((p) => p.why));
  }
  // nothing on the list: nothing, said plainly — and no call is made for it
  let called = false;
  ai._setAsk(async () => { called = true; return {}; });
  const none = await ai.pickFor({ seats, cands: [], settings: {} });
  assert.deepEqual([none.picks.length, none.source, none.note, called], [0, "none", ai.NOTHING, false]);
});

// ---------- the session ----------
const actor = (id, name) => ({ profileId: id, name });
const room = () => {
  gp._internals.reset();
  const asks = [];
  let t = 1_000_000;
  gp.configure({ now: () => t, notify: () => {}, onAsk: (code, id) => asks.push([code, id]) });
  const r = gp.create(actor("elia", "Elia"), { kind: "movie" }, { device: "tv", role: "screen", app: "tv" });
  const code = r.session.code;
  gp.join(actor("dana", "Dana"), code, { device: "ph1", app: "phone" });
  gp.join(actor("avi", "Avi"), code, { device: "ph2", app: "phone" });
  return { code, asks, at: (ms) => { t += ms; } };
};

test("session: Let Aurora pick — the host starts it, every seat says its vibe, the last one sends the ask", () => {
  const { code, asks } = room();
  assert.equal(gp.aiStart(code, actor("dana", "Dana"), "ph1").status, 403, "from the lobby: the host's (like Start swiping)");
  const s = gp.aiStart(code, actor("elia", "Elia"), "tv").session;
  assert.equal(s.phase, "vibe");
  assert.ok(s.deadline > s.now);
  assert.deepEqual([s.ai.vibed, s.ai.of], [0, 2]);
  assert.equal(gp.aiVibe(code, actor("elia", "Elia"), "tv", { moods: ["funny"] }).status, 409, "the screen is not voting");
  const d = gp.aiVibe(code, actor("dana", "Dana"), "ph1", { moods: ["funny"], text: "" }).session;
  assert.deepEqual([d.phase, d.ai.vibed, d.ai.mine.given], ["vibe", 1, true]);
  assert.equal(d.members.find((m) => m.profileId === "dana").vibed, true);
  assert.equal(asks.length, 0);
  const a = gp.aiVibe(code, actor("avi", "Avi"), "ph2", { moods: [], text: "" }).session;
  assert.equal(a.phase, "thinking");
  assert.equal(a.ai.asking, true);
  assert.deepEqual(asks, [[code, 1]], "one ask");
  const r = gp.aiRoom(code);
  assert.deepEqual(r.seats.map((x) => [x.name, x.vibe.moods.join()]), [["Dana", "funny"], ["Avi", ""]]);
  // the answer comes in: the room sees the picks
  assert.deepEqual(gp.aiResult(code, 99, { picks: [] }), { stale: true }, "an answer for another ask is dropped");
  const card = { key: "tt1", imdbId: "tt1", type: "movie", title: "One", lib: false };
  assert.deepEqual(gp.aiResult(code, 1, { picks: [{ key: "tt1", card, why: "Both laugh", for: ["Dana", "Avi"] }], source: "ai" }), { ok: true });
  const v = gp.get(code, actor("dana", "Dana"), "ph1").session;
  assert.equal(v.phase, "ai");
  assert.deepEqual(v.ai.picks.map((p) => [p.key, p.why, p.for.join("+")]), [["tt1", "Both laugh", "Dana+Avi"]]);
  // Play: the evening is decided, like a result
  assert.equal(gp.choose(code, actor("avi", "Avi"), "ph2", "nope").status, 400);
  const c = gp.choose(code, actor("avi", "Avi"), "ph2", "tt1").session;
  assert.equal(c.phase, "chosen");
  assert.equal(c.chosen.card.title, "One");
});

test("session: the time is up, the host asks now, something else, change the vibe, swipe instead", () => {
  const { code, asks, at } = room();
  gp.aiStart(code, actor("elia", "Elia"), "tv");
  gp.aiVibe(code, actor("dana", "Dana"), "ph1", { moods: ["scary"], text: "" });
  assert.equal(gp.aiAsk(code, actor("dana", "Dana"), "ph1").status, 403, "Ask now is the host's");
  // the time runs out: the ask goes with what is in
  at(91 * 1000);
  gp.sweep();
  assert.equal(gp.get(code, actor("dana", "Dana"), "ph1").session.phase, "thinking");
  assert.equal(asks.length, 1);
  gp.aiResult(code, 1, { picks: [{ key: "tt1", card: { key: "tt1", title: "One", type: "movie" }, why: "x", for: [] }] });
  // something else: anyone, the same vibes, a new ask
  const e = gp.aiAsk(code, actor("avi", "Avi"), "ph2").session;
  assert.equal(e.phase, "thinking");
  assert.equal(asks.length, 2);
  assert.deepEqual(gp.aiRoom(code).seats[0].vibe.moods, ["scary"], "Dana's vibe stands for the new ask");
  assert.ok(gp.aiRoom(code).shown.has("tt1"), "what was shown is not asked for again");
  // a model that never answers: the room is told, not left waiting
  at(41 * 1000);
  gp.sweep();
  const late = gp.get(code, actor("dana", "Dana"), "ph1").session;
  assert.equal(late.phase, "ai");
  assert.deepEqual(late.ai.picks, []);
  assert.match(late.ai.note, /didn't answer in time/);
  // change the vibe: back to the vibes, the last one kept to start from (not counted as said)
  const back = gp.aiStart(code, actor("dana", "Dana"), "ph1").session;
  assert.equal(back.phase, "vibe");
  assert.deepEqual(back.ai.mine, { moods: ["scary"], text: "", given: false });
  assert.equal(back.ai.vibed, 0);
  // swipe instead: a deck, from any of the AI's steps
  const cards = [1, 2, 3].map((n) => ({ key: `k${n}`, title: `T${n}`, type: "movie" }));
  const sw = gp.again(code, actor("avi", "Avi"), "ph2", cards);
  assert.equal(sw.session.phase, "swiping");
  assert.equal(sw.session.deck.length, 3);
  assert.equal(sw.session.ai, undefined, "the AI's part is not shown while swiping");
});

test("session: a seat leaving, or the screen taking a seat, moves the vibes on like the votes", () => {
  const { code, asks } = room();
  gp.aiStart(code, actor("elia", "Elia"), "tv");
  gp.aiVibe(code, actor("dana", "Dana"), "ph1", { moods: ["funny"], text: "" });
  // the TV takes a seat of its own: now three must say it
  assert.equal(gp.setRole(code, actor("elia", "Elia"), "tv", "voter").session.ai.of, 3);
  gp.aiVibe(code, actor("elia", "Elia"), "tv", { moods: ["cozy"], text: "" });
  assert.equal(asks.length, 0);
  gp.leave(code, actor("avi", "Avi"), "ph2");
  assert.equal(asks.length, 1, "Avi left: everyone left has said it");
  assert.equal(gp.get(code, actor("dana", "Dana"), "ph1").session.phase, "thinking");
});

test("off: with no model to ask (no shared helper, no key, not the test aid) the option is not offered", { skip: process.env.AURORA_AI_MOCK === "1" && "the test aid is on" }, () => {
  ai._setAsk(null);
  assert.equal(ai.enabled(), false);
});

test("a person's taste in one line, from the recommender's summary (fixed order: the same history, the same bytes)", () => {
  const t = {
    cold: false, genres: ["Comedy", "Crime", "Drama", "Thriller", "War"], picked: ["Horror"],
    loved: [{ title: "Knives Out", why: "you rated Knives Out 5★" }, { title: "The Nice Guys" }],
    disliked: [{ title: "Saw" }], themes: { more: ["whodunit", "heist"], less: ["slashers"] }, seen: ["tt1"],
  };
  assert.equal(ai.tasteLine(t), "watches mostly Comedy, Crime, Drama, Thriller; loved Knives Out, The Nice Guys; drawn to whodunit, heist; less keen on slashers; not for them: Saw");
  assert.equal(ai.tasteLine({ cold: true, genres: [], picked: ["Comedy"], loved: [], disliked: [], themes: { more: [], less: [] } }), "new here, little history yet; says they like Comedy");
  assert.equal(ai.tasteLine(null), "");
});

test("the shared helper's answer: its JSON, its words when the JSON is missing, nothing when it refused", () => {
  assert.deepEqual(ai.parseAnswer({ text: "", json: { picks: [{ id: "c1", for: [], why: "x" }] }, refused: false }), [{ id: "c1", for: [], why: "x" }]);
  assert.deepEqual(ai.parseAnswer({ text: '{"picks":[{"id":"c2","for":[],"why":"y"}]}', json: null, refused: false }), [{ id: "c2", for: [], why: "y" }]);
  assert.deepEqual(ai.parseAnswer({ text: "", json: null, refused: true }), []);
});

test("session: a seat that is away is not counted in 'ready' and does not hold the ask up", () => {
  const { code, at } = room();
  gp.aiStart(code, actor("elia", "Elia"), "tv");
  at(80 * 1000); // Avi's phone went quiet: away
  const s = gp.aiVibe(code, actor("dana", "Dana"), "ph1", { moods: ["funny"], text: "" }).session;
  assert.equal(s.phase, "thinking", "Dana was the only one here");
  assert.equal(s.ai.of, 1);
  assert.equal(s.ai.vibed, 1);
});
