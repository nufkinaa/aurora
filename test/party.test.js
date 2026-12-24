// Watch parties: the registry's rules, with fake clients and a recording
// send() — no sockets.
const test = require("node:test");
const assert = require("node:assert");
const until = require("./support/until");

const party = require("../src/lib/party");
const { parties, byClient, keyOfClient } = party._internals;

const mk = (id, name) => ({ id, profile: name, profileId: `p-${id}` });
const sentTo = () => {
  const log = [];
  return { log, send: (id, data) => log.push({ id, type: data.type, data }) };
};
const reset = () => { parties.clear(); byClient.clear(); keyOfClient.clear(); };

test("create: a four-letter code, the host is the first member, the item is kept", () => {
  reset();
  const { send } = sentTo();
  const r = party.create(mk("h", "Elia"), { id: "lib1", title: "Arrival", _probePromise: "x" }, send);
  assert.ok(!r.error);
  assert.match(r.party.code, /^[A-HJ-NP-Z2-9]{4}$/);
  assert.equal(r.party.members.length, 1);
  assert.equal(r.party.host.name, "Elia");
  assert.equal(r.party.item._probePromise, undefined, "client-only handles are dropped");
});

test("for whom: the people asked in see it, anybody can ask more, a stranger needs the code; an older app's party is everybody's", () => {
  reset();
  const { send } = sentTo();
  const codes = (who) => party.list(who).map((p) => p.code);
  const host = mk("h", "Elia");
  const { party: p } = party.create(host, { id: "lib1", title: "Arrival" }, send, { to: [] });
  assert.deepEqual([codes("p-h"), codes("p-g"), codes(null)], [[p.code], [], []]);
  assert.deepEqual(party.invite(host, ["p-g", "p-g", "p-h", 7]).fresh, ["p-g"], "once, never somebody who is in it");
  assert.deepEqual(party.invite(host, ["p-g"]).fresh, []);
  assert.deepEqual(codes("p-g"), [p.code]);
  assert.deepEqual(codes("p-x"), []);
  const guest = mk("g", "Dana");
  assert.ok(party.invite(guest, ["p-x"]).error, "not from outside");
  party.join(guest, p.code, send);
  assert.deepEqual(party.invite(guest, ["p-x"]).fresh, ["p-x"]);
  assert.ok(!party.join(mk("s", "Sam"), p.code, send).error, "the code is enough");
  assert.deepEqual(codes("p-s"), [p.code], "and whoever is in sees it");
  const old = party.create(mk("o", "Old"), { id: "lib2" }, send).party;
  assert.ok(codes("p-nobody").includes(old.code) && codes(null).includes(old.code));
});

test("create refuses junk items", () => {
  reset();
  assert.ok(party.create(mk("h", "E"), null, () => {}).error);
  assert.ok(party.create(mk("h", "E"), { title: "no id" }, () => {}).error);
});

test("join: members hear about it, the joiner gets the current state; a bad code is refused", () => {
  reset();
  const { log, send } = sentTo();
  const { party: p } = party.create(mk("h", "Elia"), { id: "lib1" }, send);
  party.setState(mk("h"), { playing: true, position: 120, kind: "play" }, send);
  const r = party.join(mk("g", "Dana"), p.code.toLowerCase(), send);
  assert.ok(!r.error);
  assert.equal(r.party.members.length, 2);
  assert.equal(r.party.state.position, 120);
  assert.equal(r.party.state.playing, true);
  assert.ok(log.some((m) => m.id === "h" && m.type === "party_update" && m.data.joined === "Dana"));
  assert.ok(party.join(mk("x", "X"), "ZZZZ", send).error);
});

test("state: goes to everyone but the sender, with who and what", () => {
  reset();
  const { log, send } = sentTo();
  const { party: p } = party.create(mk("h", "Elia"), { id: "lib1" }, send);
  party.join(mk("g", "Dana"), p.code, send);
  log.length = 0;
  party.setState(mk("g", "Dana"), { playing: false, position: 300, kind: "pause" }, send);
  const got = log.filter((m) => m.type === "party_state");
  assert.deepEqual(got.map((m) => m.id), ["h"]);
  assert.equal(got[0].data.by, "Dana");
  assert.equal(got[0].data.kind, "pause");
  assert.equal(got[0].data.position, 300);
  assert.ok(party.setState(mk("nobody"), { playing: true }, send).error);
});

test("leave: a guest leaving updates the rest; the host leaving ends it for everyone", () => {
  reset();
  const { log, send } = sentTo();
  const { party: p } = party.create(mk("h", "Elia"), { id: "lib1" }, send);
  party.join(mk("g", "Dana"), p.code, send);
  party.join(mk("k", "Kim"), p.code, send);
  log.length = 0;
  assert.equal(party.leave(mk("g"), send), true);
  assert.ok(log.some((m) => m.type === "party_update" && m.data.left === "Dana"));
  assert.equal(party.get(p.code).members.length, 2);
  log.length = 0;
  assert.equal(party.leave(mk("h"), send), true);
  assert.equal(party.get(p.code), null);
  assert.ok(log.some((m) => m.id === "k" && m.type === "party_ended"));
  assert.equal(party.leave(mk("k"), send), false); // already gone
});

test("setItem: only the host moves the party; guests are told and the transport resets", () => {
  reset();
  const { log, send } = sentTo();
  const { party: p } = party.create(mk("h", "Elia"), { id: "ep1", title: "Pilot" }, send);
  party.join(mk("g", "Dana"), p.code, send);
  party.setState(mk("h"), { playing: true, position: 1200, kind: "play" }, send);
  assert.ok(party.setItem(mk("g"), { id: "ep2" }, send).error, "a guest can't move the party");
  log.length = 0;
  const r = party.setItem(mk("h"), { id: "ep2", title: "Episode 2", _probePromise: "x" }, send);
  assert.ok(!r.error);
  assert.equal(r.party.item.id, "ep2");
  assert.equal(r.party.item._probePromise, undefined);
  assert.deepEqual({ playing: r.party.state.playing, position: r.party.state.position }, { playing: false, position: 0 });
  const told = log.find((m) => m.type === "party_item");
  assert.ok(told && told.id === "g", "the guest hears about it");
  assert.equal(told.data.item.id, "ep2");
  assert.equal(party.get(p.code).item.id, "ep2", "the party carries the new item for late joiners");
  assert.ok(party.setItem(mk("x"), { id: "ep3" }, send).error, "not in a party");
});

test("one party per socket: creating again leaves the old one", () => {
  reset();
  const { send } = sentTo();
  const a = party.create(mk("h", "Elia"), { id: "lib1" }, send).party;
  const b = party.create(mk("h", "Elia"), { id: "lib2" }, send).party;
  assert.equal(party.get(a.code), null);
  assert.ok(party.get(b.code));
  assert.equal(party.list().length, 1);
  assert.equal(party.list()[0].host, "Elia");
});

// ---------- a person on a device, not a socket ----------
const mkd = (id, name, profileId) => ({ id, profile: name, profileId });

test("a dropped socket is away, not gone: the same person + device takes the place again (host too)", () => {
  reset();
  party.configure({ graceMs: 60000 });
  const { log, send } = sentTo();
  const { party: p } = party.create(mkd("h1", "Elia", "pe"), { id: "lib1" }, send, { device: "laptop" });
  party.join(mkd("g1", "Dana", "pd"), p.code, send, { device: "phone" });
  party.setState(mkd("h1", "Elia", "pe"), { playing: true, position: 50, kind: "play" }, send);
  log.length = 0;
  assert.equal(party.drop(mkd("h1", "Elia", "pe"), send), true);
  assert.ok(party.get(p.code), "the host's dropped socket does not end the party");
  assert.ok(log.some((m) => m.id === "g1" && m.type === "party_update" && m.data.away === "Elia"));
  assert.equal(party.get(p.code).members.find((m) => m.name === "Elia").away, true);
  // back on a new socket, same device: host again, at the party's state
  const r = party.join(mkd("h2", "Elia", "pe"), p.code, send, { device: "laptop" });
  assert.ok(!r.error && r.rejoined);
  assert.equal(r.party.host.id, r.party.you, "still the host");
  assert.equal(r.party.members.length, 2);
  assert.equal(r.party.state.position, 50);
  // the new socket is heard, the old one is not
  log.length = 0;
  party.setState(mkd("h2", "Elia", "pe"), { playing: false, position: 60, kind: "pause" }, send);
  assert.deepEqual(log.filter((m) => m.type === "party_state").map((m) => m.id), ["g1"]);
  assert.ok(party.setState(mkd("h1", "Elia", "pe"), { playing: true }, send).error, "the old socket is out");
  // a stale close of the old socket after the new one joined changes nothing
  assert.equal(party.drop(mkd("h1", "Elia", "pe"), send), false);
  assert.equal(party.get(p.code).members.every((m) => !m.away), true);
});

test("a host away past the grace hands the party to the next member; a guest away past it is dropped", async () => {
  reset();
  party.configure({ graceMs: 30 });
  const { log, send } = sentTo();
  const { party: p } = party.create(mkd("h", "Elia", "pe"), { id: "lib1" }, send, { device: "a" });
  party.join(mkd("g", "Dana", "pd"), p.code, send, { device: "b" });
  party.join(mkd("k", "Kim", "pk"), p.code, send, { device: "c" });
  party.drop(mkd("h", "Elia", "pe"), send);
  await until(() => party.get(p.code).host.name === "Dana", "handed over");
  const now = party.get(p.code);
  assert.ok(now, "handed over, not ended");
  assert.equal(now.host.name, "Dana");
  assert.equal(now.members.length, 2);
  assert.ok(log.some((m) => m.id === "g" && m.type === "party_update" && m.data.host === "Dana" && m.data.party.you === m.data.party.host.id));
  party.drop(mkd("k", "Kim", "pk"), send);
  await until(() => party.get(p.code).members.length === 1, "Kim is out");
  // explicit End party from the (new) host ends it
  party.leave(mkd("g", "Dana", "pd"), send);
  assert.equal(party.get(p.code), null);
  party.configure({ graceMs: 120000 });
});

test("the end of somebody's grace is told on, so that nobody is offered a party that is over", async () => {
  reset();
  party.configure({ graceMs: 20 });
  const { send } = sentTo();
  let told = 0;
  const { party: p } = party.create(mkd("h", "Elia", "pe"), { id: "lib1" }, send, { device: "a" });
  party.drop(mkd("h", "Elia", "pe"), send, () => told++);
  assert.equal(told, 0);
  await until(() => !party.get(p.code), "nobody is left: over");
  assert.equal(told, 1);
  party.configure({ graceMs: 120000 });
});

test("a party for a film above a child's age is not named to them", () => {
  reset();
  const { send } = sentTo();
  const { party: p } = party.create(mkd("h", "Elia", "pe"), { id: "m-18" }, send, { device: "a" });
  const may = (item) => item.id !== "m-18";
  assert.equal(party.list("pe").length, 1);
  assert.deepEqual(party.list("pe", may), []);
  assert.equal(party.get(p.code, may), null);
  assert.ok(party.get(p.code, () => true));
});

test("state: a sender's server-time stamp is kept when it is believable", () => {
  reset();
  const { log, send } = sentTo();
  const { party: p } = party.create(mk("h", "Elia"), { id: "lib1" }, send);
  party.join(mk("g", "Dana"), p.code, send);
  const at = Date.now() - 120;
  party.setState(mk("h"), { playing: true, position: 10, kind: "sync", at }, send);
  assert.equal(party.get(p.code).state.at, at);
  party.setState(mk("h"), { playing: true, position: 10, kind: "sync", at: Date.now() - 60000 }, send);
  assert.ok(Math.abs(party.get(p.code).state.at - Date.now()) < 50, "a wild stamp is replaced by now");
  assert.ok(log.length > 0);
});

// ---------- start together, everyone waits, reactions, handover ----------
const three = (send) => {
  const { party: p } = party.create(mkd("h", "Elia", "pe"), { id: "lib1" }, send, { device: "a" });
  party.join(mkd("g", "Dana", "pd"), p.code, send, { device: "b" });
  party.join(mkd("k", "Kim", "pk"), p.code, send, { device: "c" });
  return p;
};

test("a jump while playing is a start together: everyone (the jumper too) gets the same future server instant; a play goes to the others at once", () => {
  reset();
  party.configure({ startLeadMs: 400 });
  const { log, send } = sentTo();
  const p = three(send);
  log.length = 0;
  const before = Date.now();
  party.setState(mkd("g", "Dana", "pd"), { playing: true, position: 42, kind: "seek" }, send);
  const got = log.filter((m) => m.type === "party_state");
  assert.deepEqual(got.map((m) => m.id).sort(), ["g", "h", "k"]);
  const ats = new Set(got.map((m) => m.data.at));
  assert.equal(ats.size, 1, "one instant for all");
  assert.ok([...ats][0] >= before + 400, "in the future");
  assert.equal(got.find((m) => m.id === "g").data.self, true, "the presser knows it was its own");
  // a host tick before the start has started is not believed
  party.setState(mkd("h", "Elia", "pe"), { playing: true, position: 40, kind: "sync" }, send);
  assert.equal(party.get(p.code).state.position, 42);
  // a play: the others, now (the presser is already moving)
  log.length = 0;
  party.setState(mkd("h", "Elia", "pe"), { playing: true, position: 42, kind: "play" }, send);
  const play = log.filter((m) => m.type === "party_state");
  assert.deepEqual(play.map((m) => m.id).sort(), ["g", "k"]);
  assert.ok(play[0].data.at <= Date.now());
  // a pause goes to the others only, now
  log.length = 0;
  party.setState(mkd("h", "Elia", "pe"), { playing: false, position: 43, kind: "pause" }, send);
  assert.deepEqual(log.filter((m) => m.type === "party_state").map((m) => m.id).sort(), ["g", "k"]);
});

test("the one who leads is alone in it and their film hangs: nobody waits, and one who comes meanwhile begins with them", () => {
  reset();
  const { log, send } = sentTo();
  const host = mkd("h", "Elia", "pe");
  const { code } = party.create(host, { id: "m1", title: "M" }, send, { device: "d-h" }).party;
  party.setState(host, { playing: true, position: 100, kind: "play" }, send);
  log.length = 0;
  party.setBuffering(host, { buffering: true, position: 100 }, send);
  assert.deepEqual(log, [], "no 'Waiting for you', and no 'Going on without Elia' twenty seconds later");
  const guest = mkd("g", "Dana", "pd");
  const there = party.join(guest, code, send, { device: "d-g" }).party;
  assert.deepEqual([there.state.playing, Math.round(there.state.position)], [false, 100], "she stands where the film hangs");
  log.length = 0;
  party.setBuffering(host, { buffering: false }, send);
  party.setState(host, { playing: true, position: 101, kind: "sync" }, send);
  assert.deepEqual(log.filter((m) => m.data.type === "party_state").map((m) => [m.id, m.data.kind, m.data.playing, m.data.position]), [["g", "play", true, 101]]);
  party.leave(host, send);
});

test("everyone waits for whoever buffers, and starts again together when all are ready", () => {
  reset();
  party.configure({ startLeadMs: 300, waitGiveUpMs: 60000 });
  const { log, send } = sentTo();
  const p = three(send);
  party.setState(mkd("h", "Elia", "pe"), { playing: true, position: 100, kind: "play" }, send);
  // buffering while paused does nothing
  log.length = 0;
  party.setState(mkd("h", "Elia", "pe"), { playing: false, position: 100, kind: "pause" }, send);
  party.setBuffering(mkd("g", "Dana", "pd"), { buffering: true, position: 100 }, send);
  assert.equal(log.filter((m) => m.data.kind === "wait").length, 0);
  party.setState(mkd("h", "Elia", "pe"), { playing: true, position: 100, kind: "play" }, send);
  log.length = 0;
  party.setBuffering(mkd("g", "Dana", "pd"), { buffering: true, position: 99.5 }, send);
  let waits = log.filter((m) => m.data.kind === "wait");
  assert.deepEqual(waits.map((m) => m.id).sort(), ["g", "h", "k"], "everyone is told to wait");
  assert.equal(waits[0].data.position, 99.5, "held where the slow one is");
  assert.deepEqual(waits[0].data.waiting, ["Dana"]);
  assert.deepEqual(party.get(p.code).waiting, ["Dana"], "a late joiner sees who is being waited for");
  assert.equal(party.get(p.code).state.playing, false);
  // a second one stalls too: the hold stays where it was
  party.setBuffering(mkd("k", "Kim", "pk"), { buffering: true, position: 99 }, send);
  assert.deepEqual(party.get(p.code).waiting, ["Dana", "Kim"]);
  log.length = 0;
  party.setBuffering(mkd("g", "Dana", "pd"), { buffering: false }, send);
  assert.equal(log.filter((m) => m.data.kind === "resume").length, 0, "still waiting for Kim");
  assert.deepEqual(log.find((m) => m.data.kind === "wait").data.waiting, ["Kim"]);
  log.length = 0;
  const before = Date.now();
  party.setBuffering(mkd("k", "Kim", "pk"), { buffering: false }, send);
  const res = log.filter((m) => m.data.kind === "resume");
  assert.deepEqual(res.map((m) => m.id).sort(), ["g", "h", "k"]);
  assert.equal(res[0].data.position, 99.5);
  assert.ok(res[0].data.at >= before + 300 && res[0].data.playing === true);
  assert.deepEqual(party.get(p.code).waiting, []);
});

test("one far behind (it has just joined) is waited for where the others are: nobody goes back for it", () => {
  reset();
  const { log, send } = sentTo();
  three(send);
  party.setState(mkd("h", "Elia", "pe"), { playing: true, position: 600, kind: "play" }, send);
  log.length = 0;
  party.setBuffering(mkd("g", "Dana", "pd"), { buffering: true, position: 588 }, send);
  const wait = log.find((m) => m.data.kind === "wait").data;
  assert.ok(wait.position >= 600 && wait.position < 601, `held at ${wait.position}`);
  party.setBuffering(mkd("g", "Dana", "pd"), { buffering: false }, send);
  assert.equal(log.find((m) => m.data.kind === "resume").data.position, wait.position);
});

test("a waiting member who goes away is not waited for; nor one who takes too long", async () => {
  reset();
  party.configure({ startLeadMs: 0, waitGiveUpMs: 40 });
  const { log, send } = sentTo();
  three(send);
  party.setState(mkd("h", "Elia", "pe"), { playing: true, position: 10, kind: "play" }, send);
  party.setBuffering(mkd("g", "Dana", "pd"), { buffering: true, position: 10 }, send);
  log.length = 0;
  party.drop(mkd("g", "Dana", "pd"), send);
  assert.ok(log.some((m) => m.data.kind === "resume"), "away: the others go on");
  party.setBuffering(mkd("k", "Kim", "pk"), { buffering: true, position: 12 }, send);
  log.length = 0;
  const gave = await until(() => log.find((m) => m.data.kind === "resume"), "the others go on");
  assert.ok(gave && gave.data.gaveUp && gave.data.gaveUp[0] === "Kim", "gave up on Kim, and says so");
  party.configure({ startLeadMs: 400, waitGiveUpMs: 20000 });
});

test("reactions: one of a few faces, to everyone, a held key is one face", () => {
  reset();
  const { log, send } = sentTo();
  three(send);
  party.react(mkd("g", "Dana", "pd"), { emoji: "😂" }, send);
  party.react(mkd("g", "Dana", "pd"), { emoji: "😂" }, send);
  assert.deepEqual(log.filter((m) => m.type === "party_react").map((m) => m.id).sort(), ["g", "h", "k"]);
  assert.ok(party.react(mkd("g", "Dana", "pd"), { emoji: "<script>" }, send).error);
});

test("the host can leave the party running: the next member hosts", () => {
  reset();
  const { log, send } = sentTo();
  const p = three(send);
  log.length = 0;
  party.leave(mkd("h", "Elia", "pe"), send, { handover: true });
  const now = party.get(p.code);
  assert.ok(now);
  assert.equal(now.host.name, "Dana");
  assert.ok(log.some((m) => m.id === "g" && m.data.host === "Dana"));
});

test("a party begins when the host's film does: made on the title's page, and on the next episode", () => {
  reset();
  const { log, send } = sentTo();
  const host = mk("h", "Elia"), guest = mk("g", "Dana");
  const { party: p } = party.create(host, { id: "e1" }, send);
  party.setState(host, { playing: false, position: 600, kind: "sync" }, send); // (where it will start)
  assert.equal(party.join(guest, p.code, send).party.state.playing, false);
  party.setState(host, { playing: true, position: 601, kind: "sync" }, send);
  const begins = log.filter((x) => x.type === "party_state").pop();
  assert.equal(begins.id, "g");
  assert.deepEqual([begins.data.playing, begins.data.kind, begins.data.by], [true, "play", null], "everyone starts, and nobody is named for it");
  party.setItem(host, { id: "e2" }, send);
  assert.equal(party.get(p.code).state.playing, false);
  party.setState(host, { playing: true, position: 2, kind: "sync" }, send);
  assert.equal(party.get(p.code).state.playing, true);
});

test("the host's tick never undoes somebody's pause", () => {
  reset();
  const { log, send } = sentTo();
  const host = mk("h", "Elia"), guest = mk("g", "Dana");
  const { party: p } = party.create(host, { id: "e1" }, send);
  party.join(guest, p.code, send);
  party.setState(host, { playing: true, position: 10, kind: "sync" }, send);
  party.setState(guest, { playing: false, position: 12, kind: "pause" }, send);
  const said = log.length;
  party.setState(host, { playing: true, position: 12.1, kind: "sync" }, send); // (sent before the pause arrived)
  assert.equal(party.get(p.code).state.playing, false);
  assert.equal(log.length, said);
});

test("a film out of sight stands aside: the others go on; with nobody looking it stands where the last one stopped", () => {
  reset();
  const { log, send } = sentTo();
  const at = (ago) => { party._internals.parties.get(code).state.at -= ago * 1000; };
  const host = mk("h", "Elia"), guest = mk("g", "Dana");
  const code = party.create(host, { id: "e1" }, send, { device: "tv-1" }).party.code;
  const state = () => party.get(code).state;
  // alone, and put away: not a second further on when it is back
  party.setState(host, { playing: true, position: 100, kind: "play" }, send);
  at(5);
  party.setAside(host, { position: 105 }, send);
  assert.deepEqual([state().playing, state().position], [false, 105]);
  assert.equal(party.join(host, code, send, { device: "tv-1" }).party.members[0].away, false);
  // two: the one goes on
  party.join(guest, code, send, { device: "phone-1" });
  party.setState(host, { playing: true, position: 105, kind: "play" }, send);
  party.setAside(host, { position: 110 }, send);
  assert.equal(state().playing, true);
  assert.equal(log.filter((x) => x.id === "g" && x.type === "party_update").pop().data.party.host.away, true, "the other one is told");
  // …until it is put away too
  at(60);
  party.setAside(guest, { position: 165 }, send);
  assert.deepEqual([state().playing, state().position], [false, 165]);
  // a line that comes back in a pocket is not somebody looking
  party.join(guest, code, send, { device: "phone-1", aside: true });
  assert.equal(party.get(code).members.filter((m) => m.away).length, 2);
  // and nobody waits for a film that stands aside
  party.join(host, code, send, { device: "tv-1" });
  party.join(guest, code, send, { device: "phone-1" });
  party.setState(host, { playing: true, position: 165, kind: "play" }, send);
  party.setBuffering(guest, { buffering: true, position: 166 }, send);
  assert.equal(state().playing, false);
  party.setAside(guest, { position: 166 }, send);
  assert.equal(state().playing, true);
  // the one who still looked leaves: it stands
  party.leave(host, send, { handover: true });
  assert.equal(state().playing, false);
  assert.equal(party.get(code).host.name, "Dana");
});

test("a place past the film's end is nobody's: the host left long after it stopped saying where it is", () => {
  reset();
  const { send } = sentTo();
  const host = mk("h", "Elia"), guest = mk("g", "Dana");
  const code = party.create(host, { id: "e1" }, send).party.code;
  party.join(guest, code, send, { device: "phone-1" });
  party.setState(host, { playing: true, position: 5990, kind: "play" }, send);
  party.setAside(guest, { position: 5991 }, send);
  party._internals.parties.get(code).state.at -= 300 * 1000; // (five minutes on its last picture)
  party.leave(host, send, { handover: true });
  const { state } = party.get(code);
  assert.equal(state.playing, false);
  assert.ok(state.position <= 5996, String(state.position));
});

test("taken in again from a pocket after the grace: not somebody looking", () => {
  reset();
  const { send } = sentTo();
  const host = mk("h", "Elia"), guest = mk("g", "Dana");
  const code = party.create(host, { id: "e1" }, send).party.code;
  party.setState(host, { playing: true, position: 10, kind: "play" }, send);
  party.join(guest, code, send, { device: "phone-1", aside: true });
  assert.equal(party.get(code).members.find((m) => m.name === "Dana").away, true);
  party.setAside(host, { position: 20 }, send);
  assert.deepEqual([party.get(code).state.playing, party.get(code).state.position], [false, 20]);
});

test("a jump while everyone waits for somebody: they wait there, and go on from there", () => {
  reset();
  const { log, send } = sentTo();
  const p = three(send);
  const host = mkd("h", "Elia", "pe"), slow = mkd("g", "Dana", "pd"), kim = mkd("k", "Kim", "pk");
  party.setState(host, { playing: true, position: 100, kind: "play" }, send);
  party.setBuffering(slow, { buffering: true, position: 100 }, send);
  log.length = 0;
  // (Kim's film stands like everybody's while they wait: that is what "playing: false" says)
  party.setState(kim, { playing: false, position: 700, kind: "seek" }, send);
  const wait = log.filter((m) => m.data.kind === "wait");
  assert.deepEqual(wait.map((m) => m.id).sort(), ["g", "h", "k"]);
  assert.deepEqual([wait[0].data.position, wait[0].data.waiting], [700, ["Dana"]]);
  log.length = 0;
  party.setBuffering(slow, { buffering: false }, send);
  assert.deepEqual(log.filter((m) => m.data.kind === "resume").map((m) => m.id).sort(), ["g", "h", "k"], "nobody is left on a standing picture");
  assert.deepEqual([party.get(p.code).state.playing, party.get(p.code).state.position], [true, 700]);
});

test("the others go on to something above a child's age: the child is not taken along, and is not told what it is", () => {
  reset();
  const { log, send } = sentTo();
  const p = three(send);
  const mayOf = (id) => (id === "pk" || id === "pg" ? (item) => item.id !== "m-18" : null);
  party.join(mkd("a", "Gil", "pg"), p.code, send, { device: "d" });
  party.drop(mkd("a", "Gil", "pg"), send); // (away: comes back later)
  log.length = 0;
  party.setItem(mkd("h", "Elia", "pe"), { id: "lib2", title: "For all" }, send, mayOf);
  assert.deepEqual(log.filter((m) => m.type === "party_item").map((m) => m.id).sort(), ["g", "k"], "one that fits: along");
  log.length = 0;
  party.setItem(mkd("h", "Elia", "pe"), { id: "m-18", title: "Not for children" }, send, mayOf);
  assert.deepEqual(log.filter((m) => m.id === "k").map((m) => m.data), [{ type: "party_ended", code: p.code, reason: null }]);
  assert.deepEqual(party.get(p.code).members.map((m) => m.name), ["Elia", "Dana"]);
  assert.deepEqual(log.filter((m) => m.type === "party_item").map((m) => m.id), ["g"]);
  assert.ok(party.setState(mkd("k", "Kim", "pk"), { playing: false, kind: "pause" }, send).error, "it is not in it any more");
});
