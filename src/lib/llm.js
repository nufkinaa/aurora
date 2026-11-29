// The one door to the language model (OpenRouter), for everything that asks
// one: the mood recommender (media/ai.js), the Hebrew subtitles
// (media/subai.js), the healer's optional note (lib/healer-checks/ai.js) and
// whatever comes next. It owns what every caller would otherwise get wrong
// on its own:
//
//   the model     config.AI_MODEL first, then config.AI_FALLBACKS in
//                 OpenRouter's `models` list: a retired or failing model
//                 falls through to the next one instead of killing the feature
//                 (the answer says which model actually spoke).
//   no sampling   no temperature / top_p / top_k, ever. Claude Haiku 5.5
//                 answers a non-default value with a 400.
//   no prefill    the last message is always the user's: an assistant
//                 message at the end is a 400 on Haiku 5.5 too.
//   thinking      OFF unless a caller asks for it (effort "none" -> OpenRouter's
//                 `reasoning: { effort: "none" }`, Anthropic's thinking
//                 disabled). Measured on nufurora 2026-11-29: at effort "low"
//                 Haiku 5.5 still thought 750-4,000 tokens per mood search —
//                 10-24 s a call, five answers cut off with every token spent
//                 thinking — and the picks were no better for it. A caller
//                 that wants thinking passes "low" / "medium" / "high"; it
//                 shares max_tokens with the answer, so a reply cut off with
//                 nothing usable is asked ONCE more with thinking off.
//   caching       ask({ stable, variable }): `stable` is the part that rarely
//                 changes — instructions, rules, examples, a person's taste,
//                 a film's whole script — and goes FIRST, each piece ending in
//                 a cache breakpoint (cache_control on that content part).
//                 `variable` — the mood, the subtitle lines — goes last and is
//                 never cached. Caching is a byte-exact prefix match and Haiku
//                 5.5 caches nothing shorter than 512 tokens, so callers keep
//                 the stable part frozen (no clock, no ids, sorted lists) and
//                 large enough.
//   structure     ask({ schema }): response_format json_schema, strict —
//                 Haiku 5.5 supports structured outputs on OpenRouter, so the
//                 reply parses. `json` is null when it did not anyway.
//   time + cost   the timeout (through lib/upstream.js: its slot limit and
//                 breaker), and one log line per call with the time, the
//                 tokens (cached and written) and the cost — OpenRouter's own
//                 figure when it sends one, the price table below otherwise.
//
// Also here: watch() — once a day, with a key only, OpenRouter's public model
// list (no key needed to read it) is asked whether a model we use is about to
// be retired (expiration_date) or has gone. The healer shows it (the "AI
// model" check); nothing else depends on it.
"use strict";

const config = require("../config");

const ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
const MODELS_URL = "https://openrouter.ai/api/v1/models";

// USD per million tokens, from OpenRouter's model list (2026-11-29).
//   in / out      uncached input, output (thinking counts as output)
//   read          input served from the cache (0.1x)
//   write         input written to the 5-minute cache (1.25x); write1h: the hour (2x)
//   over          the prices once a prompt passes `at` tokens
const PRICES = {
  "anthropic/claude-haiku-5.5": {
    in: 0.1, out: 0.5, read: 0.01, write: 0.125, write1h: 0.2,
    over: { at: 100000, in: 0.5, out: 2.5, read: 0.05, write: 0.625, write1h: 1.0 },
  },
  // the fallback (config.js AI_FALLBACKS): another provider, so one outage
  // does not take out both
  "google/gemini-3.1-flash-lite": { in: 0.25, out: 1.5, read: 0.025, write: 0.083, write1h: 0.083 },
  // the old default, for a config.json that still names it (until it is retired)
  "google/gemini-2.5-flash": { in: 0.3, out: 2.5, read: 0.03, write: 0.083, write1h: 0.083 },
};
const DEFAULT_PRICE = PRICES["anthropic/claude-haiku-5.5"];
const priceOf = (model) => PRICES[model] || DEFAULT_PRICE;

const EFFORTS = new Set(["none", "low", "medium", "high"]);
const crypto = require("crypto");

// OpenRouter routes a request to one of several hosts of the same model
// (Anthropic, Bedrock, Vertex), and each keeps its OWN prompt cache. It
// sticks a "conversation" to one host by hashing the first system message
// and the first user message — and our first user message carries the
// per-request part, so without a key every request looked new and landed
// wherever (measured: subtitle batches never read each other's cache). The
// key here is the stable part's own hash: the same instructions + the same
// viewer / film go to the same host and find their cache there.
const sessionFor = (model, stable) => {
  const pieces = (Array.isArray(stable) ? stable : [stable]).filter((x) => typeof x === "string" && x);
  if (!pieces.length) return null;
  return `aurora-${crypto.createHash("sha256").update(`${model}\n${pieces.join("\u0000")}`).digest("hex").slice(0, 32)}`;
};

const deps = {
  // (url, init) -> Response. lib/upstream.js: its timeout, two calls at once
  // to openrouter.ai, its breaker.
  fetch: (url, init) => require("./upstream").fetch(url, init),
  now: () => Date.now(),
};

const enabled = () => !!config.OPENROUTER_KEY;

// ---------- the request ----------

const breakpoint = (ttl) => (ttl === "1h" ? { type: "ephemeral", ttl: "1h" } : { type: "ephemeral" });

// The messages for { stable, variable }. PURE (tests hold the bytes).
//   stable    string | string[]: the first piece is the system prompt; any
//             more lead the user message. Empty pieces are skipped.
//   cache     false: plain strings, no breakpoints (a prompt too short or
//             too rare to be worth caching)
// At most three breakpoints are placed (Anthropic allows four), one at the
// end of each stable piece, in order.
const messagesFor = ({ stable = [], variable = "", cache = true, ttl = "5m" } = {}) => {
  const pieces = (Array.isArray(stable) ? stable : [stable]).filter((s) => typeof s === "string" && s.length);
  const sys = pieces[0] || null;
  const lead = pieces.slice(1, 3);
  const messages = [];
  if (sys) {
    messages.push({
      role: "system",
      content: cache ? [{ type: "text", text: sys, cache_control: breakpoint(ttl) }] : sys,
    });
  }
  const tail = typeof variable === "string" ? variable : JSON.stringify(variable);
  if (!lead.length) {
    messages.push({ role: "user", content: tail || "(nothing)" });
  } else {
    const parts = lead.map((text) => (cache ? { type: "text", text, cache_control: breakpoint(ttl) } : { type: "text", text }));
    if (tail) parts.push({ type: "text", text: tail });
    messages.push({ role: "user", content: parts });
  }
  return messages;
};

// The whole body. PURE.
const bodyFor = (o = {}) => {
  const model = o.model || config.AI_MODEL;
  const fallbacks = (o.fallbacks !== undefined ? o.fallbacks : config.AI_FALLBACKS) || [];
  const chain = [model, ...fallbacks.filter((m) => typeof m === "string" && m && m !== model)];
  const body = {
    model,
    // OpenRouter tries these in order when one errors, is down, rate limited
    // or refuses the context; `model` is the first of them
    ...(chain.length > 1 ? { models: chain } : {}),
    messages: messagesFor(o),
    max_tokens: Math.max(64, Math.round(o.maxTokens || 2000)),
    usage: { include: true },
  };
  const effort = o.effort === undefined ? "none" : o.effort;
  if (effort && EFFORTS.has(effort)) body.reasoning = { effort, exclude: true };
  const session = o.cache === false ? null : o.sessionId || sessionFor(model, o.stable);
  if (session) body.session_id = session;
  // the hosts, in order (OpenRouter provider.order; the rest stay allowed
  // as fallbacks): one host first, every time, is one prompt cache.
  const hosts = o.providers !== undefined ? o.providers : config.AI_PROVIDERS;
  if (Array.isArray(hosts) && hosts.length) body.provider = { order: hosts, allow_fallbacks: true };
  if (o.schema && o.schema.schema) {
    body.response_format = {
      type: "json_schema",
      json_schema: { name: o.schema.name || "answer", strict: true, schema: o.schema.schema },
    };
  } else if (o.json) {
    body.response_format = { type: "json_object" };
  }
  return body;
};

// ---------- the answer ----------

// OpenRouter's usage -> ours. prompt_tokens counts every input token, the
// cached and the newly written ones included.
const usageOf = (u) => {
  u = u || {};
  const pd = u.prompt_tokens_details || {};
  const cd = u.completion_tokens_details || {};
  const total = Number(u.prompt_tokens) || 0;
  const cachedIn = Number(pd.cached_tokens) || 0;
  const cacheWrite = Number(pd.cache_write_tokens) || 0;
  return {
    in: total,
    out: Number(u.completion_tokens) || 0,
    cachedIn,
    cacheWrite,
    fresh: Math.max(0, total - cachedIn - cacheWrite),
    reasoning: Number(cd.reasoning_tokens) || 0,
    cost: Number.isFinite(Number(u.cost)) && u.cost !== null && u.cost !== undefined ? Number(u.cost) : null,
  };
};

// What a call cost, USD. OpenRouter's own figure when it gave one; else the
// price table (`price` overrides it: subtitleAi priceIn/priceOut).
const costOf = (usage, model, price = null, ttl = "5m") => {
  if (!usage) return 0;
  if (usage.cost != null) return usage.cost;
  let p = { ...priceOf(model) };
  if (p.over && (usage.in || 0) > p.over.at) p = { ...p, ...p.over };
  p = { ...p, ...(price || {}) }; // a caller's own prices win, whatever the tier
  const fresh = usage.fresh != null ? usage.fresh : Math.max(0, (usage.in || 0) - (usage.cachedIn || 0) - (usage.cacheWrite || 0));
  const write = ttl === "1h" ? p.write1h || p.write : p.write;
  return (fresh * p.in + (usage.cachedIn || 0) * (p.read != null ? p.read : p.in) + (usage.cacheWrite || 0) * (write != null ? write : p.in) + (usage.out || 0) * p.out) / 1e6;
};

// A reply's text as JSON, however it came: plain, in a fence, with prose
// around it. null when there is none.
const parseJson = (text) => {
  if (!text) return null;
  let raw = String(text).trim();
  try { return JSON.parse(raw); } catch {}
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) {
    raw = fence[1].trim();
    try { return JSON.parse(raw); } catch {}
  }
  for (const [a, b] of [["{", "}"], ["[", "]"]]) {
    const s = raw.indexOf(a);
    const e = raw.lastIndexOf(b);
    if (s >= 0 && e > s) { try { return JSON.parse(raw.slice(s, e + 1)); } catch {} }
  }
  return null;
};

const secs = (ms) => `${(ms / 1000).toFixed(1)}s`;

// Ask once.
//   stable, variable, cache, ttl   the prompt (messagesFor)
//   schema    { name, schema }: strict JSON schema; `json` in the answer
//   json      true: "a JSON object" without a schema
//   effort    "none" (default: no thinking) | "low" | "medium" | "high" | null (the model's own)
//   maxTokens the answer AND the thinking (a reply cut off with nothing
//             usable is asked once more with thinking off)
//   sessionId the sticky-routing key (default: the stable part's hash)
//   model, fallbacks               default config.AI_MODEL / AI_FALLBACKS
//   timeoutMs default 45 s
//   tag, log  the log line: `${log} ${model}${tag} answered in …` ("[ai]")
//   quiet     no log line at all (the healer's rule)
//   price     price overrides for the cost
//   title     X-Title (OpenRouter's usage page)
//   fetch     a stand-in (tests; the healer passes its own)
// -> { text, json, usage, usd, ms, model, finish, refused, truncated }
// Throws on a non-ok answer: `OpenRouter <status> after <s>s: <body>`, with .status.
const ask = async (o = {}) => {
  const r = await once(o);
  const thought = (o.effort === undefined ? "none" : o.effort) !== "none" && o.effort !== null;
  const empty = !r.refused && (o.schema || o.json ? r.json == null : !r.text);
  if (r.truncated && empty && thought) {
    if (!o.quiet) console.log(`${o.log || "[ai]"} ${r.model}${o.tag || ""}: cut off while thinking; asked again without`);
    const again = await once({ ...o, effort: "none" });
    return { ...again, usd: again.usd + r.usd, ms: again.ms + r.ms, retried: true };
  }
  return r;
};

const once = async (o = {}) => {
  const t0 = deps.now();
  const body = bodyFor(o);
  const doFetch = o.fetch || deps.fetch;
  const res = await doFetch(ENDPOINT, {
    method: "POST",
    timeoutMs: o.timeoutMs || 45000,
    headers: {
      Authorization: `Bearer ${o.key || config.OPENROUTER_KEY}`,
      "Content-Type": "application/json",
      // OpenRouter asks for these; they also make its usage page readable
      "HTTP-Referer": "http://localhost:4000",
      "X-Title": o.title || "Aurora",
    },
    body: JSON.stringify(body),
  });
  if (!res || !res.ok) {
    const text = res && res.text ? await res.text().catch(() => "") : "";
    throw Object.assign(new Error(`OpenRouter ${res ? res.status : "?"} after ${secs(deps.now() - t0)}: ${String(text).slice(0, 200)}`), { status: res ? res.status : 0 });
  }
  const data = await res.json();
  if (data && data.error && !data.choices) {
    const st = Number(data.error.code) || 502;
    throw Object.assign(new Error(`OpenRouter ${st} after ${secs(deps.now() - t0)}: ${String(data.error.message || "").slice(0, 200)}`), { status: st });
  }
  const choice = (data && data.choices && data.choices[0]) || {};
  const msg = choice.message || {};
  const text = typeof msg.content === "string" ? msg.content : Array.isArray(msg.content) ? msg.content.map((p) => (p && p.text) || "").join("") : "";
  const finish = choice.finish_reason || null;
  const native = choice.native_finish_reason || null;
  const refused = !!msg.refusal || native === "refusal" || finish === "content_filter";
  const truncated = finish === "length" || native === "max_tokens";
  const model = (data && data.model) || body.model;
  const usage = usageOf(data && data.usage);
  const usd = costOf(usage, model, o.price, o.ttl);
  const ms = deps.now() - t0;
  const json = (o.schema || o.json) && !refused ? parseJson(text) : null;
  if (!o.quiet) {
    console.log(
      `${o.log || "[ai]"} ${model}${o.tag || ""} answered in ${secs(ms)}: ${usage.in} in (${usage.cachedIn} cached, ${usage.cacheWrite} written), ` +
        `${usage.out} out${usage.reasoning ? ` (${usage.reasoning} thinking)` : ""}, $${usd.toFixed(5)}` +
        (model !== body.model ? ` — the fallback answered (${body.model} did not)` : "") +
        (refused ? " — refused" : truncated ? " — cut off at max_tokens" : ""),
    );
  }
  // provider: which host OpenRouter used (each keeps its own prompt cache)
  return { text: refused ? "" : text, json, usage, usd, ms, model, provider: (data && data.provider) || null, finish, refused, truncated };
};

// ---------- is a model we use about to go? ----------
// Once a day at most, with a key only (no key: no feature, no call). The
// list is public and ~1 MB; it is read through lib/upstream.js like every
// other call to openrouter.ai.
const WATCH_MS = 24 * 3600 * 1000;
const WATCH_RETRY_MS = 3600 * 1000; // a failed read is tried again in an hour, not every round
const WARN_DAYS = 14;
const watched = { at: 0, result: null, failedAt: 0 };

const modelsInUse = () => {
  const set = [];
  const add = (m) => { if (typeof m === "string" && m && !set.includes(m)) set.push(m); };
  add(config.AI_MODEL);
  for (const m of config.AI_FALLBACKS || []) add(m);
  add(config.SUB_AI && config.SUB_AI.model);
  return set;
};

// PURE. The list's entries for `ids` -> the finding.
const judge = (list, ids, now = Date.now(), warnDays = WARN_DAYS) => {
  const byId = new Map((list || []).filter((m) => m && m.id).map((m) => [m.id, m]));
  const soon = [];
  const gone = [];
  const fine = [];
  for (const id of ids) {
    const m = byId.get(id);
    if (!m) { gone.push(id); continue; }
    const exp = m.expiration_date ? Date.parse(m.expiration_date) : NaN;
    if (Number.isFinite(exp)) {
      const days = Math.ceil((exp - now) / 864e5);
      if (days <= warnDays) { soon.push({ id, date: m.expiration_date, days }); continue; }
    }
    fine.push(id);
  }
  const primary = ids[0];
  const bad = [...soon.map((s) => s.id), ...gone];
  const parts = [
    ...soon.map((s) => `${s.id} is retired on ${s.date}${s.days <= 0 ? " (already past)" : ` (in ${s.days} day${s.days === 1 ? "" : "s"})`}`),
    ...gone.map((id) => `${id} is no longer offered by OpenRouter`),
  ];
  if (!bad.length) return { status: "ok", summary: `${ids.join(", ")}: offered, no retirement date within ${warnDays} days`, soon, gone };
  const fix = bad.includes(primary)
    ? ' — set "aiModel" in config.json to a model that is offered (or remove it to use the default)'
    : " — the others still answer; update config.json when convenient";
  return { status: "warn", summary: parts.join("; ") + fix, soon, gone };
};

const watch = async ({ force = false, fetch: f = null } = {}) => {
  if (!enabled()) return { status: "info", summary: "no AI key: nothing to check" };
  const now = deps.now();
  if (!force && watched.result && now - watched.at < WATCH_MS) return watched.result;
  if (!force && watched.failedAt && now - watched.failedAt < WATCH_RETRY_MS) {
    return watched.result || { status: "info", summary: "could not read OpenRouter's model list; trying again within the hour" };
  }
  try {
    const res = await (f || deps.fetch)(MODELS_URL, { method: "GET", timeoutMs: 15000, maxBytes: 8 * 1024 * 1024, headers: { Accept: "application/json" } });
    if (!res || !res.ok) throw new Error(`status ${res && res.status}`);
    const data = await res.json();
    const result = judge((data && data.data) || [], modelsInUse(), now);
    watched.at = now;
    watched.failedAt = 0;
    watched.result = result;
    if (result.status !== "ok") console.log(`[llm] model check: ${result.summary}`);
    return result;
  } catch (e) {
    watched.failedAt = now;
    return watched.result || { status: "info", summary: `could not read OpenRouter's model list (${(e && e.message) || e}); trying again within the hour` };
  }
};

module.exports = {
  enabled, ask, messagesFor, bodyFor, usageOf, costOf, parseJson, priceOf, PRICES, ENDPOINT, MODELS_URL,
  watch, judge, modelsInUse, WARN_DAYS,
  _internals: { deps, watched },
};
