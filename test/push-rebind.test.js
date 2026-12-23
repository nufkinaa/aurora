// A browser's push subscription follows the profile that is using the
// browser: filing the same endpoint under another profile MOVES it (the
// website's push.rebind on a profile switch), and what was waiting for the
// previous owner is not read out to the next one.
// Nothing is ever sent: the store is in-memory and fetch is a recorder.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const http = require("http");
const express = require("express");

const sessions = require("../src/lib/sessions");
const profiles = require("../src/profiles");
const settings = require("../src/lib/settings");
sessions._internals.store.save = () => {};
sessions._internals.store.data = {};
profiles._internals.store.save = () => {};
profiles._internals.store.data = { profiles: [], state: {}, pending: [], access: {} };
settings.save = () => {};
settings.data.authMode = "open";

const push = require("../src/lib/push");
const { store, keyOf } = push._internals;
store.save = () => {};

// the sender, stubbed: every "push" is a line in this list
const until = require("./support/until");
const sent = [];
const realFetch = global.fetch;
const stubFetch = () => {
  global.fetch = async (url, opts) => {
    const u = String(url);
    if (u.startsWith("http://127.0.0.1:")) return realFetch(url, opts); // this test's own server
    sent.push(u);
    return { ok: true, status: 201, text: async () => "" };
  };
};
stubFetch(); // (for good: a call still on its way when its test ends is not made for real)
const reset = () => {
  sent.length = 0;
  for (const ep of [EP, EP2]) push.takePending(keyOf(ep)); // (whoever was called has come)
  store.data.subs = [];
  store.data.pending = {};
};

const EP = "https://fcm.googleapis.com/fcm/send/unit-test-browser-1";
const EP2 = "https://fcm.googleapis.com/fcm/send/unit-test-browser-2";
const flush = () => new Promise((r) => setTimeout(r, 20));

test("the same endpoint filed under another profile moves there; the old profile no longer gets this browser's pushes", async () => {
  reset();
  try {
    assert.deepEqual(push.subscribe("p-a", EP, "ua"), { ok: true });
    assert.equal(push.countFor("p-a"), 1);

    // B enters on the same browser
    assert.deepEqual(push.subscribe("p-b", EP, "ua"), { ok: true });
    assert.equal(push.countFor("p-a"), 0, "the old association is gone");
    assert.equal(push.countFor("p-b"), 1);
    assert.equal(store.data.subs.length, 1, "one row per browser");

    // a download of A's lands: this browser is not tickled, nothing is queued for it
    assert.equal(push.send("p-a", { title: "Ready to watch", body: "A's film" }), 0);
    await flush();
    assert.deepEqual(sent, []);
    assert.deepEqual(push.takePending(keyOf(EP)), []);

    // B's does reach it
    assert.equal(push.send("p-b", { title: "Ready to watch", body: "B's film" }), 1);
    await flush();
    assert.deepEqual(sent, [EP]);
    assert.deepEqual(push.takePending(keyOf(EP)).map((m) => m.body), ["B's film"]);
  } finally {
    reset();
  }
});

test("a word from somebody goes to the phone only when Aurora is nowhere in front of them, and not all day long", async () => {
  reset();
  const realtime = require("../src/realtime");
  const was = realtime.inFront;
  try {
    push.subscribe("p-w", EP, "ua");
    realtime.inFront = () => true;
    assert.equal(push.nudge("p-w", { title: "Dana recommended Arrival" }, { kind: "rec", aDay: 2 }), 0);
    realtime.inFront = () => false;
    const n = [1, 2, 3].map((i) => push.nudge("p-w", { title: `Dana recommended Film ${i}` }, { kind: "rec", aDay: 2 }));
    assert.deepEqual(n, [1, 1, 0]);
    assert.equal(push.nudge("p-w", { title: "Dana is watching Arrival" }), 1, "another kind has its own count");
    assert.equal(push.takePending(keyOf(EP)).length, 3);
  } finally {
    realtime.inFront = was;
    reset();
  }
});

test("what was waiting for the previous owner is dropped on the move, and kept when the same profile files again", async () => {
  reset();
  try {
    push.subscribe("p-a", EP, "ua");
    push.send("p-a", { title: "Ready to watch", body: "A's film" });
    await flush();
    // the same profile again (every boot re-files it): the message still waits
    push.subscribe("p-a", EP, "ua");
    assert.equal((store.data.pending[keyOf(EP)] || []).length, 1);
    // another profile takes the browser over: it is not theirs to read
    push.subscribe("p-b", EP, "ua");
    assert.deepEqual(push.takePending(keyOf(EP)), []);
    // a second browser of A's is untouched by all this
    push.subscribe("p-a", EP2, "ua");
    push.subscribe("p-b", EP, "ua");
    assert.equal(push.countFor("p-a"), 1);
    assert.equal(push.countFor("p-b"), 1);
    await flush();
  } finally {
    reset();
  }
});

test("the route files a subscription under the profile in the address only for someone inside that profile; on:false takes it off", async () => {
  reset();
  const { salt, hash } = await profiles._internals.hashPassword("pw-locked-1");
  profiles._internals.store.data.profiles = [
    { id: "p-open", name: "Open", avatar: "🦊", color: "#fff" },
    { id: "p-locked", name: "Locked", avatar: "🐼", color: "#fff", passwordHash: hash, passwordSalt: salt },
  ];
  const app = express();
  app.use(express.json());
  app.use(require("../src/routes/profiles"));
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (id, body, headers = {}) => {
    const res = await realFetch(`${base}/api/profiles/${id}/push`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  try {
    const a = await post("p-open", { endpoint: EP });
    assert.equal(a.status, 200);
    assert.equal(a.body.devices, 1);
    // a rebind sends no "test": nothing goes out
    await flush();
    assert.deepEqual(sent, []);

    // not inside the protected profile: refused, and the subscription stays where it was
    const refused = await post("p-locked", { endpoint: EP });
    assert.equal(refused.status, 401);
    assert.equal(push.countFor("p-open"), 1);
    assert.equal(push.countFor("p-locked"), 0);

    // inside it (an unlock token): the browser moves over
    const tok = profiles.issueToken("p-locked");
    const moved = await post("p-locked", { endpoint: EP }, { "X-Profile-Token": tok });
    assert.equal(moved.status, 200);
    assert.equal(moved.body.devices, 1);
    assert.equal(push.countFor("p-open"), 0);

    // an address that is not a push service is never stored
    assert.equal((await post("p-open", { endpoint: "https://evil.example/x" })).status, 400);

    // signing out: off the server
    const off = await post("p-locked", { endpoint: EP, on: false }, { "X-Profile-Token": tok });
    assert.equal(off.status, 200);
    assert.equal(push.countFor("p-locked"), 0);
    assert.equal(store.data.subs.length, 0);
    await flush();
    assert.deepEqual(sent, [], "no push was sent by any of this");
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    profiles._internals.store.data.profiles = [];
    reset();
  }
});

// The routes of a person's own pushes, with the sender stubbed. fn(post)
const withRoutes = async (fn) => {
  reset();
  profiles._internals.store.data.profiles = [{ id: "p-open", name: "Open", avatar: "🦊", color: "#fff" }];
  const app = express();
  app.use(express.json());
  app.use(require("../src/routes/profiles"));
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    await fn((path, body, headers = {}) => realFetch(`http://127.0.0.1:${server.address().port}/api/profiles/p-open${path}`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) }));
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    profiles._internals.store.data.profiles = [];
    sessions._internals.store.data = {};
    reset();
  }
};

test("\"Notifications are on for this device\" is said on the device they were switched on for, not on the person's others", () =>
  withRoutes(async (post) => {
    await post("/push", { endpoint: EP });
    assert.equal((await post("/push", { endpoint: EP2, test: true })).status, 200);
    await until(() => sent.length, "the message leaves", 5000);
    assert.deepEqual(sent, [EP2]);
    assert.deepEqual(push.takePending(keyOf(EP)), []);
    assert.deepEqual(push.takePending(keyOf(EP2)).map((m) => m.body), ["Notifications are on for this device."]);
  }));

test("three episodes land at once: the phone is called once and reads all three; the next message calls it again", async () => {
  reset();
  const topics = [];
  global.fetch = async (url, init) => { topics.push(new Headers(init.headers).get("topic")); return new Response(null, { status: 201 }); };
  try {
    const calls = (n) => until(() => topics.length === n, `${n} calls`, 5000);
    push.subscribe("p-a", EP, "ua");
    for (const e of [1, 2, 3]) push.send("p-a", { title: `Haven · S1 E${e}`, tag: `dl-${e}` });
    await calls(1);
    await flush();
    assert.equal(topics.length, 1, "a second call would find nothing left and say \"Something new is ready\"");
    assert.ok(/^[\w-]{1,32}$/.test(topics[0]), "of the calls a phone was off for, the push service keeps the last");
    assert.equal(push.takePending(keyOf(EP)).length, 3);
    push.send("p-a", { title: "Haven · S1 E4", tag: "dl-4" });
    await calls(2);

    // a call that did not go out does not hold the next one back
    push.takePending(keyOf(EP));
    global.fetch = async () => { topics.push(null); throw new Error("no line"); };
    push.send("p-a", { title: "Haven · S1 E5" });
    await calls(3);
    await flush();
    push.send("p-a", { title: "Haven · S1 E6" });
    await calls(4);
  } finally {
    stubFetch();
    reset();
  }
});

test("the push service cannot be reached as the film lands: it is asked again, until it takes the call or the message was read", async (t) => {
  reset();
  const warned = [];
  t.mock.method(console, "warn", (...a) => warned.push(a.join(" ")));
  const again = push._internals.AGAIN_MS;
  const real = again.splice(0, 3, 20, 20, 20);
  let n = 0;
  let answers = [];
  global.fetch = async () => { n++; const a = answers.shift(); if (!a) throw new Error("no line"); return new Response(null, { status: a }); };
  try {
    push.subscribe("p-a", EP, "ua");
    answers = [0, 503, 201];
    push.send("p-a", { title: "Ready to watch" });
    await until(() => n === 3, "the third call, which is taken", 5000);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(n, 3, "taken: not called again");
    assert.deepEqual(warned, ["[push] send failed: fcm.googleapis.com: no line"], "one message, one warning: three would be \"Notifications are failing to send\" (healer-checks/signatures.js)");
    assert.equal(push.takePending(keyOf(EP)).length, 1);

    // read meanwhile (Aurora was opened): nobody is called to find nothing
    push.send("p-a", { title: "Ready to watch" });
    await until(() => n === 4, "the call that fails", 5000);
    push.takePending(keyOf(EP));
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(n, 4);

    // refused for good (a bad token): asking again would not help
    answers = [403];
    push.send("p-a", { title: "Ready to watch" });
    await until(() => n === 5, "the call that is refused", 5000);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(n, 5);
  } finally {
    again.splice(0, 3, ...real);
    stubFetch();
    reset();
  }
});

test("a phone that was off for the whole party is not asked into it the next morning; what else waits is said", async (t) => {
  reset();
  const ttl = [];
  global.fetch = async (url, init) => { ttl.push(Number(new Headers(init.headers).get("ttl"))); return new Response(null, { status: 201 }); };
  try {
    push.subscribe("p-a", EP, "ua");
    const party = { title: "Dana is watching Arrival", forMs: 2 * 3600 * 1000 };
    push.send("p-a", party);
    await until(() => ttl.length === 1, "the call", 5000);
    assert.ok(ttl[0] > 7100 && ttl[0] <= 7200, `kept for the phone while the party may last: ${ttl[0]} s`);
    assert.equal(push.takePending(keyOf(EP)).length, 1);

    push.send("p-a", party);
    push.send("p-a", { title: "Ready to watch" });
    await until(() => ttl.length === 2, "the call", 5000);
    const now = Date.now();
    t.mock.method(Date, "now", () => now + 9 * 3600 * 1000);
    assert.deepEqual(push.takePending(keyOf(EP)).map((m) => m.title), ["Ready to watch"]);
    t.mock.restoreAll();
    push.send("p-a", { title: "Ready to watch" });
    await until(() => ttl.length === 3, "the call", 5000);
    assert.equal(ttl[2], 86400);
  } finally {
    t.mock.restoreAll();
    stubFetch();
    reset();
  }
});

test("a profile the admin locked hears nothing on its phones until it is let in again", () =>
  withRoutes(async (post) => {
    await post("/push", { endpoint: EP });
    profiles.setLocked("p-open", true);
    assert.equal(push.send("p-open", { title: "Ready to watch" }), 0);
    assert.equal(push.sendToKey("p-open", keyOf(EP), { title: "Ready to save on this device" }), 0);
    await flush();
    assert.deepEqual(sent, []);
    profiles.setLocked("p-open", false);
    assert.equal(push.send("p-open", { title: "Ready to watch" }), 1);
    await until(() => sent.length, "the message leaves", 5000);
  }));

test("a phone signed out from another device hears nothing more; the device that is still signed in does", () =>
  withRoutes(async (post) => {
    const lost = sessions.create("p-open", { kind: "web" });
    const here = sessions.create("p-open", { kind: "web" });
    await post("/push", { endpoint: EP }, { "X-Session": lost });
    await post("/push", { endpoint: EP2 }, { "X-Session": here });
    assert.equal(push.countFor("p-open"), 2);
    const out = await (await post("/signout-everywhere", {}, { "X-Session": here })).json();
    assert.equal(out.ended, 1);
    push.send("p-open", { title: "Dana recommended Arrival" });
    await until(() => sent.length, "the message leaves", 5000);
    assert.deepEqual(sent, [EP2]);
    assert.deepEqual(push.takePending(keyOf(EP)), []);
    // a username taken in Settings replaces the sign-in, not the person
    const named = sessions.create("p-open", { kind: "web" });
    sessions.revoke(here);
    push.signedInAgain(here, named);
    assert.equal(push.countFor("p-open"), 1);
    // somebody else's sign-in in this browser is not this person's
    const other = sessions.create("p-b", { kind: "web" });
    await post("/push", { endpoint: EP }, { "X-Session": other });
    assert.equal(push.countFor("p-open"), 2);
  }));
