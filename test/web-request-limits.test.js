// The website's requests give up (public/js/api.js "how long a request may
// take"). Before, a server that accepted a request and never answered left
// Home on its skeleton and — for the history read boot waits for — the page
// blank, for as long as the browser cared to wait. Checked here with the
// real module under a stub `fetch` and a clock the test moves:
//   - a request that never answers ends at its limit, once, with an error the
//     screens already handle (it is not retried, and it is not an AbortError);
//   - an answer that has started is ended only by silence, never by its length;
//   - the answers the page asked for early (index.html) are held to the same clock;
//   - a history read that timed out is "could not be read": state.js reports
//     false and does not mark the history as known, which is what the
//     player's refusal to save progress keys on.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { pathToFileURL } = require("url");

const load = (name) => import(pathToFileURL(path.join(__dirname, "..", "public", "js", name)).href);

// A `fetch` whose every call is recorded and answered by the test. A request
// that is aborted rejects with the signal's reason, as the browser's does.
const stubFetch = () => {
  const calls = [];
  const fetch = (url, init = {}) => new Promise((resolve, reject) => {
    const call = { url: String(url), init, resolve, reject, aborted: false };
    calls.push(call);
    if (init.signal) {
      const stop = () => { call.aborted = true; reject(init.signal.reason || Object.assign(new Error("aborted"), { name: "AbortError" })); };
      if (init.signal.aborted) stop(); else init.signal.addEventListener("abort", stop, { once: true });
    }
  });
  return { fetch, calls };
};
const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
// lets promise chains run between two moves of the clock
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
const outcome = (p) => { const o = { done: false, value: undefined, error: null }; p.then((v) => { o.done = true; o.value = v; }, (e) => { o.done = true; o.error = e; }); return o; };

const withPage = async (t, fn) => {
  const real = { fetch: global.fetch, window: global.window };
  const { fetch, calls } = stubFetch();
  global.fetch = fetch;
  global.window = { dispatchEvent: () => true };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    await fn({ calls, tick: async (ms) => { t.mock.timers.tick(ms); await settle(); } });
  } finally {
    t.mock.timers.reset();
    global.fetch = real.fetch;
    global.window = real.window;
  }
};

test("the limits: boot's questions 20 s, reads 45 s, the calls that think 90 s, writes 30 s, an upload none", async () => {
  const { requestLimitMs } = await load("api.js");
  for (const u of ["/api/me", "/api/server-info", "/api/profiles", "/api/profiles/abc/state"]) assert.equal(requestLimitMs(u), 20000, u);
  for (const u of ["/api/home?profile=abc", "/api/item/x1", "/api/profiles/abc/wrapped", "/api/downloads", "/api/changelog?head=1"]) assert.equal(requestLimitMs(u), 45000, u);
  for (const u of ["/api/search?v=2&q=x&wait=1", "/api/torrents/sources?imdbId=tt1", "/api/discover/search?q=x", "/api/discover/catalog/movie/top", "/api/library?profile=a", "/api/xray?id=1", "/api/person/tmdb%3A1?x=1", "/api/ai/status"]) assert.equal(requestLimitMs(u), 90000, u);
  assert.equal(requestLimitMs("/api/ai/recommend", { method: "POST", body: "{}" }), 90000, "thinking is thinking, read or write");
  assert.equal(requestLimitMs("/api/profiles/abc/progress", { method: "POST", body: "{}" }), 30000);
  assert.equal(requestLimitMs("/api/profiles/abc", { method: "DELETE" }), 30000);
  assert.equal(requestLimitMs("/api/profiles/abc/avatar-image", { method: "POST", body: new Blob(["x"]) }), 0, "a file on its way up is not timed");
});

test("Home that is accepted and never answered: an error at 45 s — once, not retried, not an AbortError", async (t) => {
  const { api } = await load("api.js");
  await withPage(t, async ({ calls, tick }) => {
    const o = outcome(api.home("p1"));
    await settle();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "/api/home?profile=p1");
    await tick(44000);
    assert.equal(o.done, false, "44 s in: still waiting — a slow answer is not a dead one");
    await tick(1000);
    assert.equal(o.done, true, "45 s: given up");
    assert.equal(o.error.name, "TimeoutError");
    assert.equal(o.error.timeout, true);
    assert.match(o.error.message, /took too long/);
    assert.equal(o.error.status, undefined, "not a refusal: nothing here says 401 or 404");
    assert.equal(calls[0].aborted, true, "the request itself was ended, not left hanging");
    await tick(5000);
    assert.equal(calls.length, 1, "a request that got no answer is not asked again behind the screen's back");
  });
});

test("a press that did not get through says so in words: never the browser's own, nor a status and an address", async (t) => {
  const { api } = await load("api.js");
  await withPage(t, async ({ calls }) => {
    const said = [];
    for (const words of ["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource."]) {
      const o = outcome(api.updateProfile("p1", { name: "Dana" }));
      await settle();
      calls.at(-1).reject(new TypeError(words));
      await settle();
      assert.equal(o.error.name, "TypeError", "(still no answer, for those who ask: js/offline.js)");
      said.push(o.error.message);
    }
    assert.deepEqual(said, Array(3).fill("Can't reach Aurora. Check your connection and try again."));
    // the proxy in front, while the server restarts
    const o = outcome(api.updateProfile("p1", { name: "Dana" }));
    await settle();
    calls.at(-1).resolve(new Response("<html>502 Bad Gateway</html>", { status: 502 }));
    await settle();
    assert.equal(o.error.status, 502);
    assert.equal(o.error.message, "Something went wrong on the server. Try again in a moment.");
    assert.equal(o.error.net, true, "nobody answered");
  });
});

test("the worker's own \"offline\" is no word for a person; a refusal in Aurora's words stays one", async (t) => {
  const { api } = await load("api.js");
  await withPage(t, async ({ calls }) => {
    const said = async (body, status) => {
      const o = outcome(api.item("m1"));
      await settle();
      calls.at(-1).resolve(jsonResponse(body, status));
      await settle();
      return [o.error.message, !!o.error.net, o.error.status];
    };
    assert.deepEqual(await said({ error: "offline" }, 503), ["Can't reach Aurora. Check your connection and try again.", true, 503]);
    assert.deepEqual(await said({ error: "Couldn't reach the source provider." }, 502), ["Couldn't reach the source provider.", false, 502]);
    assert.deepEqual(await said({ error: "Not found" }, 404), ["Not found", false, 404]);
  });
});

test("a request that fails outright is still retried twice, and the caller's own abort is still the caller's", async (t) => {
  const { api } = await load("api.js");
  await withPage(t, async ({ calls, tick }) => {
    const o = outcome(api.item("x1"));
    await settle();
    calls[0].reject(new TypeError("Failed to fetch"));
    await settle();
    await tick(600);
    assert.equal(calls.length, 2, "first retry");
    calls[1].reject(new TypeError("Failed to fetch"));
    await settle();
    await tick(1000);
    assert.equal(calls.length, 3, "second retry");
    calls[2].resolve(jsonResponse({ id: "x1" }));
    await settle();
    assert.deepEqual(o.value, { id: "x1" });
    await tick(60000);
    assert.equal(calls.every((c) => !c.aborted), true, "no limit fires on a request that has ended");

    const ctrl = new AbortController();
    const s = outcome(api.suggest("ab", "", 5, { signal: ctrl.signal }));
    await settle();
    ctrl.abort();
    await settle();
    assert.equal(s.error.name, "AbortError", "a newer search replaced this one: silence, as before");
    assert.equal(s.error.timeout, undefined);
  });
});

test("an answer that has started is ended by silence, not by its length", async (t) => {
  const { api } = await load("api.js");
  await withPage(t, async ({ calls, tick }) => {
    const body = (feed) => new Response(new ReadableStream({ start: feed }), { status: 200 });
    // slow but coming: a piece every 25 s for 100 s — far past any limit — arrives whole
    let slow;
    const a = outcome(api.home("p1"));
    await settle();
    calls[0].resolve(body((c) => { slow = c; }));
    await settle();
    const text = JSON.stringify({ rows: ["a", "b", "c", "d"] });
    for (let i = 0; i < 4; i++) {
      await tick(25000);
      slow.enqueue(new TextEncoder().encode(text.slice(i * 6, i === 3 ? undefined : (i + 1) * 6)));
      await settle();
    }
    slow.close();
    await settle();
    assert.deepEqual(a.value, { rows: ["a", "b", "c", "d"] });

    // begun, then nothing: 30 s of silence ends it
    let stuck;
    const b = outcome(api.home("p2"));
    await settle();
    calls[1].resolve(body((c) => { stuck = c; }));
    await settle();
    stuck.enqueue(new TextEncoder().encode('{"rows":['));
    await settle();
    await tick(29000);
    assert.equal(b.done, false);
    await tick(1000);
    assert.equal(b.done, true);
    assert.equal(b.error.name, "TimeoutError");
    assert.match(b.error.message, /went quiet/);
    assert.equal(calls[1].init.signal.aborted, true, "the connection is let go");
  });
});

test("the answers the page asked for early are held to the same clock, counted from when they were asked", async (t) => {
  const { api } = await load("api.js");
  await withPage(t, async ({ calls, tick }) => {
    // asked 5 s ago by index.html, never answered
    global.window.__auroraEarly = { "/api/profiles/p1/state|": { at: performance.now() - 5000, res: new Promise(() => {}) } };
    const o = outcome(api.profileState("p1"));
    await tick(14000);
    assert.equal(o.done, false);
    await tick(1100);
    assert.equal(o.done, true, "20 s after the page asked — not 20 s after boot got round to it");
    assert.equal(o.error.timeout, true);
    assert.equal(calls.length, 0, "and it is not asked a second time for another 20 s");

    // an early answer that FAILED is still asked again the ordinary way
    global.window.__auroraEarly = { "/api/profiles/p1/state|": { at: performance.now(), res: Promise.reject(new TypeError("Failed to fetch")) } };
    global.window.__auroraEarly["/api/profiles/p1/state|"].res.catch(() => {});
    const again = outcome(api.profileState("p1"));
    await settle();
    assert.equal(calls.length, 1);
    calls[0].resolve(jsonResponse({ progress: {} }));
    await settle();
    assert.deepEqual(again.value, { progress: {} });
  });
});

test("a history read that timed out is \"could not be read\": nothing is marked as known, so the player will not save over it", async (t) => {
  const { state, refreshProgress } = await load("state.js");
  // refreshProgress ends by reading the device's own queue (offline.js, loaded
  // when first needed): loaded here, so that no test step waits on the disk —
  // and each step below waits for the read to END, however long the machine takes
  await load("offline.js").catch(() => {});
  const ended = async (o) => { for (let i = 0; i < 5000 && !o.done; i++) await new Promise((r) => setImmediate(r)); };
  await withPage(t, async ({ calls, tick }) => {
    state.profile = { id: "p1", name: "P" };
    state.historyOf = null;
    const o = outcome(refreshProgress());
    await settle();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "/api/profiles/p1/state");
    await tick(19000);
    assert.equal(o.done, false, "boot is still waiting for the history");
    await tick(1000);
    await ended(o);
    assert.equal(o.done, true, "20 s: boot goes on without it — no blank page for ever");
    assert.equal(o.value, false, "the read is reported as failed");
    assert.equal(state.historyOf, null, "and the history is NOT known (player.js: historyKnown() === false → it refuses to save)");
    assert.deepEqual(state.progress, {});

    // a later read that answers makes it known again
    const next = outcome(refreshProgress());
    await settle();
    calls[1].resolve(jsonResponse({ progress: { x1: { position: 3000, duration: 6000 } } }));
    await ended(next);
    assert.equal(next.value, true);
    assert.equal(state.historyOf, "p1");
    assert.equal(state.progress.x1.position, 3000);

    // ...and a read that times out AFTER the history was known keeps what was read (the resume point is real)
    const third = outcome(refreshProgress());
    await settle();
    await tick(20000);
    await ended(third);
    assert.equal(third.value, false);
    assert.equal(state.historyOf, "p1");
    assert.equal(state.progress.x1.position, 3000);
    state.profile = null;
  });
});

// ---- with the server's turn-taking (1.6.93: lib/admission.js answers 429 +
// Retry-After when a client has too many heavy requests waiting) ----
test("429 + Retry-After is \"wait\", not a failure and not a timeout: the wait is honoured, then the request is asked again on a fresh clock", async (t) => {
  const { api } = await load("api.js");
  await withPage(t, async ({ calls, tick }) => {
    const busy = () => new Response('{"error":"busy"}', { status: 429, headers: { "Retry-After": "2" } });
    const o = outcome(api.item("x9"));
    await settle();
    // the server takes 40 s to say "busy" (inside the 45 s limit), then asks for 2 s
    await tick(40000);
    calls[0].resolve(busy());
    await settle();
    await tick(1900);
    assert.equal(calls.length, 1, "not before the server's 2 s are up");
    await tick(1700); // (2 s + up to 1.5 s of spread)
    assert.equal(calls.length, 2, "asked again");
    assert.equal(o.done, false);
    // 40 s more on the second try: 80 s+ since the first was sent, and still no timeout — each try has its own clock
    await tick(40000);
    assert.equal(o.done, false, "the time spent being told to wait is not held against the request");
    calls[1].resolve(jsonResponse({ id: "x9" }));
    await settle();
    assert.deepEqual(o.value, { id: "x9" });

    // told to wait three times running: the third refusal is handed to the screen as what it is — a 429, not a timeout
    const p = outcome(api.item("x8"));
    await settle();
    for (let i = 2; i < 5; i++) {
      calls[i].resolve(busy());
      await settle();
      await tick(3600);
    }
    assert.equal(calls.length, 5, "two more tries, no more");
    assert.equal(p.error.status, 429);
    assert.equal(p.error.timeout, undefined);

    // a write is never repeated behind the person's back
    const w = outcome(api.logout());
    await settle();
    calls[5].resolve(busy());
    await settle();
    await tick(5000);
    assert.equal(calls.length, 6);
    assert.equal(w.error.status, 429);
  });
});

test("Home: one request in flight, whoever asks — the page's early one included (one mechanism, not two)", async (t) => {
  const { api } = await load("api.js");
  await withPage(t, async ({ calls, tick }) => {
    // the page asked for Home before any code ran; boot, a refresh and the prefetch all ask for it now
    let answer;
    global.window.__auroraEarly = { "/api/home?profile=p1|": { at: performance.now(), res: new Promise((r) => { answer = r; }) } };
    const a = api.home("p1"), b = api.home("p1"), c = api.home("p1");
    assert.equal(a, b);
    assert.equal(b, c, "the same promise");
    await settle();
    assert.equal(calls.length, 0, "nobody asked the server again: the early request IS the one in flight");
    answer(jsonResponse({ rows: [1] }));
    await settle();
    assert.deepEqual(await a, { rows: [1] });
    // answered: the next one asks afresh (and alone)
    const d = api.home("p1"), e = api.home("p1");
    assert.equal(d, e);
    await settle();
    assert.equal(calls.length, 1);
    calls[0].resolve(jsonResponse({ rows: [2] }));
    assert.deepEqual(await d, { rows: [2] });

    // an early answer that says "busy" is waited out like any other, then asked once
    global.window.__auroraEarly = { "/api/home?profile=p2|": { at: performance.now(), res: Promise.resolve(new Response("{}", { status: 429, headers: { "Retry-After": "1" } })) } };
    const f = outcome(api.home("p2"));
    await settle();
    assert.equal(calls.length, 1, "not asked again the instant the refusal is read");
    await tick(2600);
    assert.equal(calls.length, 2);
    calls[1].resolve(jsonResponse({ rows: [3] }));
    await settle();
    assert.deepEqual(f.value, { rows: [3] });
  });
});
