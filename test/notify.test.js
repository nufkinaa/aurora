// lib/notify.js: the alerts to the admin's own phone. Nothing is sent: fetch is a recorder
// that takes its headers the way the real one does.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const config = require("../src/config");
const notify = require("../src/lib/notify");

const settle = () => new Promise((r) => setTimeout(r, 20));

test("an alert whose title is not plain ASCII reaches ntfy, with the title as it was written", async () => {
  const real = global.fetch;
  const was = config.NOTIFICATIONS;
  const sent = [];
  global.fetch = async (url, init) => {
    sent.push({ url: String(url), title: new Headers(init.headers).get("title"), body: init.body });
    return new Response("{}", { status: 200 });
  };
  config.NOTIFICATIONS = { ntfy: { topic: "unit-test" } };
  try {
    // (the keeper's own words when Aurora is down for good, and a name in Hebrew)
    const titles = ["Aurora: URGENT — the server keeps crashing", "Aurora healer: הסרטים", "Aurora: download ready"];
    for (const t of titles) notify.send(t, "words");
    await settle();
    const read = (t) => (/^=\?UTF-8\?B\?(.+)\?=$/.test(t) ? Buffer.from(t.slice(10, -2), "base64").toString("utf8") : t);
    assert.deepEqual(sent.map((s) => read(s.title)), titles);
    assert.equal(sent[2].title, titles[2], "a plain title goes as it is");
    assert.equal(notify.outcomes().ntfy.failsInARow, 0);
  } finally {
    global.fetch = real;
    config.NOTIFICATIONS = was;
    for (const k of Object.keys(notify._internals.outcome)) delete notify._internals.outcome[k];
  }
});
