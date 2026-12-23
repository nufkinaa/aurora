// The one door to the language model (src/lib/llm.js). Every request here
// goes to a stand-in fetch: nothing leaves the machine, no key is needed.
// What is held: the request's shape (the model and its fallbacks, no
// sampling settings, the thinking effort, the cache breakpoints, the schema),
// the answer's parsing (good, malformed, refused, cut off, an error), the
// cost (OpenRouter's figure, else the price table, with the cache and the
// long-prompt tier), and the once-a-day model check.
const test = require("node:test");
const assert = require("node:assert");
const config = require("../src/config");
const llm = require("../src/lib/llm");

const withConfig = async (over, fn) => {
  const old = {};
  for (const k of Object.keys(over)) { old[k] = config[k]; config[k] = over[k]; }
  try { return await fn(); } finally { Object.assign(config, old); }
};
const quietly = async (fn) => {
  const real = console.log;
  const lines = [];
  console.log = (...a) => lines.push(a.join(" "));
  try { return { value: await fn(), lines }; } finally { console.log = real; }
};
const okReply = (data) => ({ ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) });
const answer = (content, extra = {}) => okReply({
  model: "anthropic/claude-haiku-5.5",
  choices: [{ message: { role: "assistant", content }, finish_reason: "stop", native_finish_reason: "end_turn" }],
  usage: { prompt_tokens: 1200, completion_tokens: 300, prompt_tokens_details: { cached_tokens: 900, cache_write_tokens: 0 }, completion_tokens_details: { reasoning_tokens: 40 } },
  ...extra,
});

// every key anywhere in a value
const keysOf = (v, out = new Set()) => {
  if (Array.isArray(v)) v.forEach((x) => keysOf(x, out));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { out.add(k); keysOf(x, out); }
  return out;
};

const SCHEMA = { name: "picks", schema: { type: "object", additionalProperties: false, required: ["a"], properties: { a: { type: "string" } } } };

test("the request: the model then its fallbacks, no sampling settings, no thinking, a strict schema, the user's message last", async () => {
  await withConfig({ AI_MODEL: "anthropic/claude-haiku-5.5", AI_FALLBACKS: ["google/gemini-3.1-flash-lite"] }, () => {
    const body = llm.bodyFor({ stable: ["SYSTEM RULES", "THE PERSON"], variable: "the mood", schema: SCHEMA, maxTokens: 3000 });
    assert.equal(body.model, "anthropic/claude-haiku-5.5");
    assert.deepEqual(body.models, ["anthropic/claude-haiku-5.5", "google/gemini-3.1-flash-lite"]);
    for (const k of ["temperature", "top_p", "top_k"]) assert.ok(!keysOf(body).has(k), `no ${k} anywhere in the body`);
    assert.deepEqual(body.reasoning, { effort: "none", exclude: true }, "thinking off unless asked for");
    assert.deepEqual(body.response_format, { type: "json_schema", json_schema: { name: "picks", strict: true, schema: SCHEMA.schema } });
    assert.equal(body.max_tokens, 3000);
    assert.equal(body.messages[body.messages.length - 1].role, "user", "no assistant prefill: the last message is the user's");
    assert.ok(!body.messages.some((m) => m.role === "assistant"));
    // a caller's own effort, or the model's default
    assert.deepEqual(llm.bodyFor({ variable: "x", effort: "medium" }).reasoning, { effort: "medium", exclude: true });
    assert.equal("reasoning" in llm.bodyFor({ variable: "x", effort: null }), false);
    assert.equal("reasoning" in llm.bodyFor({ variable: "x", effort: "bogus" }), false);
    // no fallbacks: no `models`; the primary is never listed twice
    assert.equal("models" in llm.bodyFor({ variable: "x", fallbacks: [] }), false);
    assert.deepEqual(llm.bodyFor({ variable: "x", model: "a/b", fallbacks: ["a/b", "c/d"] }).models, ["a/b", "c/d"]);
    // json without a schema
    assert.deepEqual(llm.bodyFor({ variable: "x", json: true }).response_format, { type: "json_object" });
  });
});

test("the hosts: config.AI_PROVIDERS first, the rest allowed; a caller's own; [] leaves it to OpenRouter", async () => {
  await withConfig({ AI_PROVIDERS: ["google-vertex", "azure"] }, () => {
    assert.deepEqual(llm.bodyFor({ variable: "x" }).provider, { order: ["google-vertex", "azure"], allow_fallbacks: true });
    assert.deepEqual(llm.bodyFor({ variable: "x", providers: ["anthropic"] }).provider, { order: ["anthropic"], allow_fallbacks: true });
    assert.equal("provider" in llm.bodyFor({ variable: "x", providers: [] }), false);
  });
  await withConfig({ AI_PROVIDERS: [] }, () => assert.equal("provider" in llm.bodyFor({ variable: "x" }), false));
});

test("the cache breakpoints: one at the end of each stable piece, none on the variable part", () => {
  const m = llm.messagesFor({ stable: ["RULES", "FILM SCRIPT"], variable: "LINES" });
  assert.equal(m.length, 2);
  assert.deepEqual(m[0], { role: "system", content: [{ type: "text", text: "RULES", cache_control: { type: "ephemeral" } }] });
  assert.deepEqual(m[1], {
    role: "user",
    content: [
      { type: "text", text: "FILM SCRIPT", cache_control: { type: "ephemeral" } },
      { type: "text", text: "LINES" },
    ],
  });
  // one stable piece: the user's message is a plain string
  assert.deepEqual(llm.messagesFor({ stable: "RULES", variable: "LINES" })[1], { role: "user", content: "LINES" });
  // the hour-long cache
  assert.deepEqual(llm.messagesFor({ stable: "RULES", variable: "x", ttl: "1h" })[0].content[0].cache_control, { type: "ephemeral", ttl: "1h" });
  // no caching: plain strings, no breakpoint anywhere
  const plain = llm.messagesFor({ stable: ["RULES", "MORE"], variable: "x", cache: false });
  assert.ok(!keysOf(plain).has("cache_control"));
  assert.equal(plain[0].content, "RULES");
  // at most three breakpoints, whatever is passed
  const many = llm.messagesFor({ stable: ["a", "b", "c", "d", "e"], variable: "x" });
  assert.equal(JSON.stringify(many).split("cache_control").length - 1, 3);
  // empty pieces are skipped, not sent as blank blocks
  assert.deepEqual(llm.messagesFor({ stable: ["RULES", ""], variable: "x" })[1], { role: "user", content: "x" });
});

test("an answer: the JSON, the tokens (cached and written), the time, the model, one log line", async () => {
  const seen = [];
  const fetch = async (url, init) => { seen.push({ url, init }); return answer('{"a":"hello"}'); };
  const { value: r, lines } = await quietly(() => withConfig({ OPENROUTER_KEY: "sk-or-test-not-real", AI_MODEL: "anthropic/claude-haiku-5.5", AI_FALLBACKS: [] }, () =>
    llm.ask({ stable: "RULES", variable: "mood", schema: SCHEMA, fetch, tag: " #1" })));
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, llm.ENDPOINT);
  assert.equal(seen[0].init.method, "POST");
  assert.equal(seen[0].init.headers.Authorization, "Bearer sk-or-test-not-real");
  assert.ok(seen[0].init.timeoutMs > 0);
  assert.deepEqual(r.json, { a: "hello" });
  assert.equal(r.text, '{"a":"hello"}');
  assert.deepEqual(r.usage, { in: 1200, out: 300, cachedIn: 900, cacheWrite: 0, fresh: 300, reasoning: 40, cost: null });
  assert.equal(r.model, "anthropic/claude-haiku-5.5");
  assert.equal(r.refused, false);
  assert.equal(r.truncated, false);
  assert.ok(r.ms >= 0);
  // 300 fresh at $0.10, 900 cached at $0.01, 300 out at $0.50 (per million)
  assert.ok(Math.abs(r.usd - (300 * 0.1 + 900 * 0.01 + 300 * 0.5) / 1e6) < 1e-12, `cost ${r.usd}`);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^\[ai\] anthropic\/claude-haiku-5\.5 #1 answered in \d+\.\ds: 1200 in \(900 cached, 0 written\), 300 out \(40 thinking\), \$0\.000/);
  assert.doesNotMatch(lines[0], /sk-or/, "the key is never logged");
});

test("parsing: fenced or wrapped JSON still parses; malformed JSON is null with the text kept; refusals and cut-off replies say so", async () => {
  const ask = (reply, o = {}) => quietly(() => withConfig({ OPENROUTER_KEY: "k" }, () => llm.ask({ variable: "x", schema: SCHEMA, fetch: async () => reply, ...o }))).then((x) => x.value);
  assert.deepEqual((await ask(answer('Sure:\n```json\n{"a":"b"}\n```'))).json, { a: "b" });
  const bad = await ask(answer('{"a": "half'));
  assert.equal(bad.json, null);
  assert.equal(bad.text, '{"a": "half');
  const refused = await ask(okReply({ model: "anthropic/claude-haiku-5.5", choices: [{ message: { content: "I can't help with that." }, finish_reason: "stop", native_finish_reason: "refusal" }] }));
  assert.equal(refused.refused, true);
  assert.equal(refused.json, null);
  assert.equal(refused.text, "", "a refusal's text is not handed on as an answer");
  const filtered = await ask(okReply({ choices: [{ message: { content: null }, finish_reason: "content_filter" }] }));
  assert.equal(filtered.refused, true);
  const cut = await ask(okReply({ choices: [{ message: { content: '{"a":"b"' }, finish_reason: "length" }] }));
  assert.equal(cut.truncated, true);
  assert.equal(cut.json, null);
  const empty = await ask(okReply({}));
  assert.equal(empty.text, "");
  assert.equal(empty.json, null);
  // content as parts
  assert.deepEqual((await ask(okReply({ choices: [{ message: { content: [{ type: "text", text: '{"a":' }, { type: "text", text: '"c"}' }] } }] }))).json, { a: "c" });
  // no schema: text only, no JSON attempted
  assert.equal((await ask(answer('{"a":"b"}'), { schema: null })).json, null);
});

test("errors: a non-ok answer throws 'OpenRouter <status> after <s>s: <body>' with the status; so does an error object", async () => {
  await withConfig({ OPENROUTER_KEY: "k" }, async () => {
    await assert.rejects(
      llm.ask({ variable: "x", fetch: async () => ({ ok: false, status: 402, text: async () => "insufficient credits" }) }),
      (e) => e.status === 402 && /^OpenRouter 402 after \d+\.\ds: insufficient credits$/.test(e.message),
    );
    await assert.rejects(
      llm.ask({ variable: "x", fetch: async () => okReply({ error: { code: 429, message: "rate limited" } }) }),
      (e) => e.status === 429 && /^OpenRouter 429 after/.test(e.message),
    );
    await assert.rejects(llm.ask({ variable: "x", fetch: async () => { throw new Error("network down"); } }), /network down/);
    // a host that broke down half-way: said inside a 200, in the choice itself
    const broken = (over) => llm.ask({ variable: "x", quiet: true, schema: SCHEMA, fetch: async () => okReply({ choices: [{ message: { content: "" }, finish_reason: "error", ...over }] }) });
    await assert.rejects(broken({ error: { code: 529, message: "Overloaded" } }), (e) => e.status === 529 && /Overloaded/.test(e.message));
    await assert.rejects(broken({}), (e) => e.status === 502);
    // …with something written: a cut-off answer, not a whole one
    const half = await broken({ error: { code: 502, message: "gone" }, message: { content: '{"a":"b' } });
    assert.deepEqual([half.truncated, half.json, half.text], [true, null, '{"a":"b']);
  });
});

test("the fallback: the model that answered is reported and priced, and the log says the first did not", async () => {
  const reply = answer('{"a":"x"}', {
    model: "google/gemini-3.1-flash-lite",
    usage: { prompt_tokens: 1000, completion_tokens: 200 },
  });
  const { value: r, lines } = await quietly(() => withConfig({ OPENROUTER_KEY: "k", AI_MODEL: "anthropic/claude-haiku-5.5", AI_FALLBACKS: ["google/gemini-3.1-flash-lite"] }, () =>
    llm.ask({ variable: "x", schema: SCHEMA, fetch: async () => reply })));
  assert.equal(r.model, "google/gemini-3.1-flash-lite");
  assert.ok(Math.abs(r.usd - (1000 * 0.25 + 200 * 1.5) / 1e6) < 1e-12);
  assert.match(lines[0], /the fallback answered \(anthropic\/claude-haiku-5\.5 did not\)/);
});

test("the cost: OpenRouter's own figure first; else the table, with cache writes and the long-prompt tier", () => {
  const H = "anthropic/claude-haiku-5.5";
  assert.equal(llm.costOf({ in: 10, out: 10, cost: 0.0042 }, H), 0.0042);
  // written to the 5-minute cache at $0.125, to the hour at $0.20
  const w = { in: 2000, out: 0, cachedIn: 0, cacheWrite: 2000, cost: null };
  assert.ok(Math.abs(llm.costOf(w, H) - 2000 * 0.125 / 1e6) < 1e-12);
  assert.ok(Math.abs(llm.costOf(w, H, null, "1h") - 2000 * 0.2 / 1e6) < 1e-12);
  // past 100K tokens of prompt: $0.50 in / $2.50 out
  const big = { in: 150000, out: 1000, cachedIn: 0, cacheWrite: 0, cost: null };
  assert.ok(Math.abs(llm.costOf(big, H) - (150000 * 0.5 + 1000 * 2.5) / 1e6) < 1e-12);
  // a caller's price overrides (subtitleAi priceIn/priceOut)
  assert.ok(Math.abs(llm.costOf({ in: 1e6, out: 0, cost: null }, H, { in: 1 }) - 1) < 1e-12);
  // a model the table does not know is priced as Haiku 5.5
  assert.ok(Math.abs(llm.costOf({ in: 50000, out: 10000, cost: null }, "someone/else") - (50000 * 0.1 + 10000 * 0.5) / 1e6) < 1e-12);
  assert.equal(llm.costOf(null, H), 0);
});

test("the Haiku 5.5 price table: $0.10 / $0.50 a million up to 100K tokens, $0.50 / $2.50 beyond", () => {
  const p = llm.PRICES["anthropic/claude-haiku-5.5"];
  assert.equal(p.in, 0.1);
  assert.equal(p.out, 0.5);
  assert.equal(p.over.at, 100000);
  assert.equal(p.over.in, 0.5);
  assert.equal(p.over.out, 2.5);
});

test("the model check: retiring soon or gone warns; fine is ok; the primary's problem says what to change", () => {
  const now = Date.parse("2026-11-29T12:00:00Z");
  const list = [
    { id: "anthropic/claude-haiku-5.5", expiration_date: null },
    { id: "google/gemini-2.5-flash", expiration_date: "2026-12-01" },
    { id: "google/gemini-3.1-flash-lite" },
    { id: "far/away", expiration_date: "2027-06-01" },
  ];
  assert.equal(llm.judge(list, ["anthropic/claude-haiku-5.5", "google/gemini-3.1-flash-lite"], now).status, "ok");
  assert.equal(llm.judge(list, ["far/away"], now).status, "ok");
  const old = llm.judge(list, ["google/gemini-2.5-flash"], now);
  assert.equal(old.status, "warn");
  assert.match(old.summary, /google\/gemini-2\.5-flash is retired on 2026-12-01 \(in 2 days\).*"aiModel"/);
  const gone = llm.judge(list, ["anthropic/claude-haiku-5.5", "no/such-model"], now);
  assert.equal(gone.status, "warn");
  assert.match(gone.summary, /no\/such-model is no longer offered.*the others still answer/);
});

test("the model check runs once a day, only with a key; a failed read waits an hour", async () => {
  const W = llm._internals.watched;
  const D = llm._internals.deps;
  const realNow = D.now;
  let now = Date.parse("2026-11-29T12:00:00Z");
  D.now = () => now;
  let calls = 0;
  let fail = false;
  const fetch = async (url) => {
    calls++;
    assert.equal(url, llm.MODELS_URL);
    if (fail) throw new Error("offline");
    return okReply({ data: [{ id: "anthropic/claude-haiku-5.5" }, { id: "google/gemini-3.1-flash-lite" }] });
  };
  try {
    await withConfig({ OPENROUTER_KEY: null, AI_MODEL: "anthropic/claude-haiku-5.5", AI_FALLBACKS: ["google/gemini-3.1-flash-lite"], SUB_AI: {} }, async () => {
      W.at = 0; W.result = null; W.failedAt = 0;
      assert.equal((await llm.watch({ fetch })).status, "info");
      assert.equal(calls, 0, "no key: no call");
    });
    await withConfig({ OPENROUTER_KEY: "k", AI_MODEL: "anthropic/claude-haiku-5.5", AI_FALLBACKS: ["google/gemini-3.1-flash-lite"], SUB_AI: {} }, async () => {
      W.at = 0; W.result = null; W.failedAt = 0;
      assert.equal((await llm.watch({ fetch })).status, "ok");
      now += 6 * 3600 * 1000;
      await llm.watch({ fetch });
      assert.equal(calls, 1, "the same day: the remembered answer");
      now += 19 * 3600 * 1000;
      fail = true;
      const r = await llm.watch({ fetch });
      assert.equal(calls, 2, "a day later: asked again");
      assert.equal(r.status, "ok", "a failed read keeps the last answer");
      now += 10 * 60 * 1000;
      await llm.watch({ fetch });
      assert.equal(calls, 2, "within the hour of a failure: not asked again");
      now += 61 * 60 * 1000;
      fail = false;
      await llm.watch({ fetch });
      assert.equal(calls, 3);
      // a list with nothing in it (an error page, half a minute of maintenance) says nothing about our models
      for (const odd of [{ data: [] }, { error: { message: "Internal" } }]) {
        now += 25 * 3600 * 1000;
        assert.equal((await llm.watch({ fetch: async () => okReply(odd) })).status, "ok", "the last answer stands");
      }
      W.result = null;
      assert.equal((await llm.watch({ force: true, fetch: async () => okReply({}) })).status, "info", "never 'no longer offered'");
    });
  } finally {
    D.now = realNow;
    W.at = 0; W.result = null; W.failedAt = 0;
  }
});

test("the models in use: the primary, the fallbacks, a subtitle model of its own — once each", async () => {
  await withConfig({ AI_MODEL: "a/one", AI_FALLBACKS: ["b/two", "a/one"], SUB_AI: { model: "c/three" } }, () => {
    assert.deepEqual(llm.modelsInUse(), ["a/one", "b/two", "c/three"]);
  });
});

test("the sticky key: the stable part's hash — the same for every request on the same prefix, another for another prefix, none uncached", () => {
  const a = llm.bodyFor({ model: "m/x", stable: ["RULES", "FILM 1"], variable: "lines 1-40" });
  const b = llm.bodyFor({ model: "m/x", stable: ["RULES", "FILM 1"], variable: "lines 41-80" });
  const c = llm.bodyFor({ model: "m/x", stable: ["RULES", "FILM 2"], variable: "lines 1-40" });
  assert.match(a.session_id, /^aurora-[0-9a-f]{32}$/);
  assert.equal(a.session_id, b.session_id, "batches of one film: one host, one cache");
  assert.notEqual(a.session_id, c.session_id);
  assert.notEqual(a.session_id, llm.bodyFor({ model: "m/y", stable: ["RULES", "FILM 1"], variable: "x" }).session_id, "per model");
  assert.equal("session_id" in llm.bodyFor({ stable: "RULES", variable: "x", cache: false }), false);
  assert.equal("session_id" in llm.bodyFor({ variable: "x" }), false);
  assert.equal(llm.bodyFor({ stable: "RULES", variable: "x", sessionId: "own-key" }).session_id, "own-key");
  // the key carries nothing readable of the prompt
  assert.doesNotMatch(a.session_id, /RULES|FILM/);
});

test("thinking that ate max_tokens: asked once more without thinking; a plain cut-off is not", async () => {
  const bodies = [];
  const replies = [
    okReply({ model: "anthropic/claude-haiku-5.5", choices: [{ message: { content: "" }, finish_reason: "length" }], usage: { prompt_tokens: 100, completion_tokens: 1200, completion_tokens_details: { reasoning_tokens: 1200 } } }),
    answer('{"a":"after"}'),
  ];
  const fetch = async (url, init) => { bodies.push(JSON.parse(init.body)); return replies.shift(); };
  const { value: r, lines } = await quietly(() => withConfig({ OPENROUTER_KEY: "k" }, () => llm.ask({ variable: "x", schema: SCHEMA, effort: "low", maxTokens: 1200, fetch })));
  assert.equal(bodies.length, 2);
  assert.deepEqual(bodies[0].reasoning, { effort: "low", exclude: true });
  assert.deepEqual(bodies[1].reasoning, { effort: "none", exclude: true });
  assert.deepEqual(r.json, { a: "after" });
  assert.equal(r.retried, true);
  assert.ok(r.usd > 0);
  assert.ok(lines.some((l) => /cut off while thinking; asked again without/.test(l)));
  // no thinking asked for: a cut-off reply is what it is (one call)
  let n = 0;
  const cut = async () => { n++; return okReply({ choices: [{ message: { content: '{"a":"b"' }, finish_reason: "length" }] }); };
  const r2 = await quietly(() => withConfig({ OPENROUTER_KEY: "k" }, () => llm.ask({ variable: "x", schema: SCHEMA, fetch: cut })));
  assert.equal(n, 1);
  assert.equal(r2.value.truncated, true);
  // thinking asked for, cut off, but the answer parsed anyway: kept, not asked again
  n = 0;
  const half = async () => { n++; return okReply({ choices: [{ message: { content: '{"a":"b"}' }, finish_reason: "length" }] }); };
  await quietly(() => withConfig({ OPENROUTER_KEY: "k" }, () => llm.ask({ variable: "x", schema: SCHEMA, effort: "low", fetch: half })));
  assert.equal(n, 1);
});
