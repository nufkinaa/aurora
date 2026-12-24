// Title-page metadata (media/discover.js meta): stale while revalidate, one
// request in flight per title, failures remembered (server round, 2026-10-18).
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const discover = require("../src/media/discover");
const { metaCache, metaInflight, metaFails, metaStats, META_TTL, META_STALE_MAX, setFetchJson } = discover._internals;

const ID = "tt0099001";
const KEY = `movie|${ID}`;
let calls = 0;
let answer = () => ({ meta: { name: "First", releaseInfo: "2001", moviedb_id: null } });
const reset = () => {
  metaCache.delete(KEY);
  metaInflight.clear();
  metaFails.clear();
  calls = 0;
};
setFetchJson(async (url) => {
  calls++;
  assert.ok(url.includes(ID));
  await new Promise((r) => setTimeout(r, 20));
  return answer();
});

test("one request in flight per title: two pages asking at once share it", async () => {
  reset();
  answer = () => ({ meta: { name: "First", releaseInfo: "2001" } });
  const [a, b] = await Promise.all([discover.meta("movie", ID), discover.meta("movie", ID)]);
  assert.equal(calls, 1);
  assert.equal(a, b);
  assert.equal(a.title, "First");
  // fresh: from memory, no request
  await discover.meta("movie", ID);
  assert.equal(calls, 1);
});

test("a stale answer is answered at once, and ONE refresh brings the new one", async () => {
  reset();
  answer = () => ({ meta: { name: "Old", releaseInfo: "2001" } });
  await discover.meta("movie", ID);
  const hit = metaCache.get(KEY);
  hit.at -= META_TTL + 1000; // older than fresh
  answer = () => ({ meta: { name: "New", releaseInfo: "2001" } });
  const got = await discover.meta("movie", ID);
  assert.equal(got.title, "Old", "the old answer, not a wait");
  // a second visit during the refresh does not start another
  assert.equal((await discover.meta("movie", ID)).title, "Old");
  assert.equal(metaInflight.size, 1);
  await metaInflight.get(KEY);
  assert.equal(calls, 2, "one first fetch, one refresh");
  assert.equal((await discover.meta("movie", ID)).title, "New");
  // metaCached answers a stale entry too (and starts its refresh)
  metaCache.get(KEY).at -= META_TTL + 1000;
  assert.equal(discover.metaCached("movie", ID).title, "New");
  assert.equal(metaInflight.size, 1);
  await metaInflight.get(KEY);
  // past the stale limit: no answer from memory
  metaCache.get(KEY).at -= META_STALE_MAX;
  assert.equal(discover.metaCached("movie", ID), null);
});

test("a failure is remembered: no new request for a while, and a stale answer stays the answer", async () => {
  reset();
  answer = () => { throw new Error("503 cinemeta"); };
  await assert.rejects(discover.meta("movie", ID), /503/);
  assert.equal(calls, 1);
  // asked again at once: refused from memory, no request
  await assert.rejects(discover.meta("movie", ID), /not available/);
  assert.equal(calls, 1);
  assert.equal(discover.metaRecentlyFailed("movie", ID), true);
  // the back-off doubles
  const f = metaFails.get(KEY);
  assert.equal(f.n, 1);
  f.at -= 16 * 60 * 1000; // past the first 15 minutes
  await assert.rejects(discover.meta("movie", ID), /503/);
  assert.equal(calls, 2);
  assert.equal(metaFails.get(KEY).n, 2);
  // with an old answer on file, a failing refresh leaves it in place
  metaFails.clear();
  answer = () => ({ meta: { name: "Kept", releaseInfo: "2001" } });
  await discover.meta("movie", ID);
  metaCache.get(KEY).at -= META_TTL + 1000;
  answer = () => { throw new Error("timeout"); };
  assert.equal((await discover.meta("movie", ID)).title, "Kept");
  await metaInflight.get(KEY).catch(() => {});
  assert.equal((await discover.meta("movie", ID)).title, "Kept", "still the old answer");
  assert.equal(metaInflight.size, 0, "and no new refresh while the failure is remembered");
  assert.ok(metaStats.failed >= 3);
});

test("stamp() moves when a refresh brought something new, not when it brought the same", async () => {
  reset();
  const stamp0 = discover.stamp();
  answer = () => ({ meta: { name: "A", releaseInfo: "2001" } });
  await discover.meta("movie", ID);
  const stamp1 = discover.stamp();
  assert.notEqual(stamp1, stamp0, "what is built from the cache knows at once");
  metaCache.get(KEY).at -= META_TTL + 1000;
  await discover.meta("movie", ID);
  await metaInflight.get(KEY);
  assert.equal(discover.stamp(), stamp1);
  answer = () => ({ meta: { name: "B", releaseInfo: "2001" } });
  metaCache.get(KEY).at -= META_TTL + 1000;
  await discover.meta("movie", ID);
  await metaInflight.get(KEY);
  assert.notEqual(discover.stamp(), stamp1);
});

test("TMDB does not answer: the rating and the language known before stand, and it is asked again in an hour, not in a week", async () => {
  reset();
  const certification = require("../src/media/certification");
  const config = require("../src/config");
  const { certStore, certFresh, fetchMetaOnce } = discover._internals;
  const real = { key: config.TMDB_KEY, facts: certification.titleFacts, certs: certStore.data, save: certStore.save, now: Date.now };
  config.TMDB_KEY = "a key";
  certStore.data = {};
  certStore.save = () => {};
  let facts = { certificate: "12+", kidsAge: 12, originalLanguage: "ko" };
  certification.titleFacts = async () => facts;
  answer = () => ({ meta: { name: "Known", releaseInfo: "2001", moviedb_id: 7 } });
  const later = (ms) => { Date.now = () => real.now() + ms; };
  const HOUR = 3600 * 1000;
  try {
    await fetchMetaOnce("movie", ID);
    facts = certification.NOTHING; // (what titleFacts says when TMDB is down)
    const again = await fetchMetaOnce("movie", ID);
    assert.deepEqual([again.certificate, again.kidsAge, again.originalLanguage], ["12+", 12, "ko"]);

    // an age read an older way (before a country's second rating counted) is still asked about
    certStore.data = { [ID]: { c: "12+", a: 12, v: 2, t: "movie", n: "known", y: 2001, at: real.now() } };
    await fetchMetaOnce("movie", ID);
    assert.deepEqual([certStore.data[ID].a, certFresh(certStore.data[ID])], [12, false]);

    // one nothing was known of: a child's lists hide it until somebody says its age
    metaCache.delete(KEY);
    certStore.data = {};
    await fetchMetaOnce("movie", ID);
    assert.equal(certFresh(certStore.data[ID]), true, "not again at once");
    later(HOUR + 1000);
    assert.equal(certFresh(certStore.data[ID]), false, "in an hour");
    assert.ok(discover.metaAge("movie", ID) >= META_TTL, "with the title itself");
    // a title TMDB answered for, and has no rating of, is still asked once a week
    Date.now = real.now;
    facts = { certificate: null, kidsAge: null, originalLanguage: "en" };
    await fetchMetaOnce("movie", ID);
    later(6 * 24 * HOUR);
    assert.equal(certFresh(certStore.data[ID]), true);
  } finally {
    Date.now = real.now;
    config.TMDB_KEY = real.key;
    certification.titleFacts = real.facts;
    certStore.data = real.certs;
    certStore.save = real.save;
    metaCache.delete(KEY);
  }
});

test("a page that only looks ahead (?ahead=1) gets what is on file; an unknown title is not asked for outside", async () => {
  reset();
  const app = require("express")();
  app.use(require("../src/routes/discover"));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const ask = async (q) => (await fetch(`http://127.0.0.1:${server.address().port}/api/discover/meta/movie/${ID}${q}`)).json();
  try {
    answer = () => ({ meta: { name: "First", releaseInfo: "2001" } });
    assert.equal(await ask("?ahead=1"), null);
    assert.equal(calls, 0, "nobody was asked");
    assert.equal((await ask("")).title, "First", "somebody opens it: asked for");
    assert.equal(calls, 1);
    assert.equal((await ask("?ahead=1")).title, "First");
    assert.equal(calls, 1);
  } finally { server.closeAllConnections(); server.close(); }
});

test("the age of a title a child's page left out is asked before the rest of the store", async () => {
  reset();
  const certification = require("../src/media/certification");
  const config = require("../src/config");
  const { certStore } = discover._internals;
  const real = { key: config.TMDB_KEY, facts: certification.titleFacts, certs: certStore.data, save: certStore.save };
  const order = [];
  config.TMDB_KEY = "a key";
  certStore.save = () => {};
  certification.titleFacts = async () => ({ certificate: "ALL", kidsAge: 0, originalLanguage: "en" });
  const old = Array.from({ length: 450 }, (_, i) => `tt88${String(i).padStart(5, "0")}`);
  certStore.data = Object.fromEntries(old.map((id) => [id, { c: "12+", a: 12, v: 2, t: "movie", n: "old", y: 2001, at: Date.now() }]));
  setFetchJson(async (url) => {
    const id = /tt\d+/.exec(url)[0];
    order.push(id);
    return { meta: { name: id, releaseInfo: "2001", moviedb_id: 7 } };
  });
  try {
    assert.equal(discover.refreshCertificates(), old.length);
    assert.equal(discover.warmCertificate("movie", ID), true, "however long the round is");
    for (let i = 0; i < 2000 && order.length < 5; i++) await new Promise((r) => setTimeout(r, 1));
    assert.ok(order.indexOf(ID) >= 0 && order.indexOf(ID) < 5, `asked as number ${order.indexOf(ID)}`);
    for (let i = 0; i < 5000 && order.length <= old.length; i++) await new Promise((r) => setTimeout(r, 1));
    assert.equal(new Set(order).size, old.length + 1, "and the round is finished after it");
  } finally {
    config.TMDB_KEY = real.key;
    certification.titleFacts = real.facts;
    certStore.data = real.certs;
    certStore.save = real.save;
    for (const id of order) metaCache.delete(`movie|${id}`);
  }
});

test("what a title has won is noted beside what the recommender knows of it: Home's large picture may say it", async () => {
  reset();
  const titleindex = require("../src/media/recs/titleindex");
  titleindex._internals.useMemory();
  titleindex.put({ id: ID, k: "movie", title: "First", g: [], vc: 10 });
  setFetchJson(async () => ({ meta: { name: "First", releaseInfo: "2001", awards: "Won 4 Oscars. 160 wins & 220 nominations total" } }));
  await discover.meta("movie", ID);
  assert.equal(titleindex.get(ID).aw, "Won 4 Oscars");
});
