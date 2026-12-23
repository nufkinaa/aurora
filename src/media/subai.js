// Hebrew subtitles for a title that has none, in the file or from the providers:
// translated by the AI provider the recommender uses (lib/llm.js) from the best
// other track. Only for a library title, and only for somebody whose subtitles are
// Hebrew:
//   landed()  a download landed for them
//   played()  they started watching it
//   asked()   a player asked the providers for Hebrew and they had none
// It makes "<video>.Hebrew (AI).srt" beside the video; every cue keeps the source's
// timing AS IT IS SERVED. Every batch carries the same context (the glossary of
// names, the whole track), the same bytes each time, so later batches read it from
// the prompt cache at a tenth of the price.
// One title at a time, who waits first; budgets per title and per day. A title that
// could not be done is not tried again for a week; one that failed for no fault of its
// own (the service away, the key out of credit) in an hour, or when a player asks. No
// key, or "subtitleAi": { "enabled": false }: nothing here runs. AURORA_AI_MOCK=1
// answers with made-up Hebrew words: a test aid, never for production.
"use strict";
const fs = require("fs");
const path = require("path");
const { EventEmitter } = require("events");
const config = require("../config");
const { JsonStore } = require("../lib/jsonstore");
const T = require("./subtrans");

const MOCK = process.env.AURORA_AI_MOCK === "1";
const DEFAULTS = {
  model: null,        // null: the recommender's (config.AI_MODEL)
  maxCues: 3000,      // a three-hour film has ~2000
  maxUsd: 0.5,        // per title, estimated before and counted while
  dailyTitles: 60,
  dailyUsd: 3,
  priceIn: 0.1,       // USD per million tokens (Claude Haiku 5.5 on OpenRouter; prompts
  priceOut: 0.5,      // past 100K tokens cost 0.5 / 2.5, which a batch never reaches)
  effort: "none",     // "none" | "low" | "medium" | "high". With thinking on, no batch reads another's cache and "medium" writes ~4x the output for little better Hebrew.
  glossary: true,     // one short first call: the film's names, spelled in Hebrew once
  context: true,      // the film's whole track goes with every batch (cached)
  batch: 40,          // cues per call
  atOnce: 4,          // calls side by side, once the first has put the film in the cache
  batchChars: 2400,
  retryDays: 7,
};
const opts = () => ({ ...DEFAULTS, ...(config.SUB_AI || {}) });
const enabled = () => opts().enabled !== false && (MOCK || !!config.OPENROUTER_KEY);
const modelOf = () => opts().model || config.AI_MODEL;

const store = new JsonStore(path.join(config.DATA_DIR, "sub-ai.json"), { files: {}, tried: {}, day: null });
const events = new EventEmitter();

const deps = {
  scanner: () => require("./scanner"),
  subtitles: () => require("./subtitles"),
  subsync: () => require("./subsync"),
  // the providers, for Hebrew (and for English when there is nothing to
  // translate from): routes/subtitles.js, the route the players use
  providerFetch: (id, lang) => require("../routes/subtitles").fetchFor(id, lang),
  profiles: () => require("../profiles").list(),
  now: () => Date.now(),
  model: null, // tests: async (messages, prompt) => ({ text, usage })
  ask: null, // tests: lib/llm.js ask() stand-in for the glossary (and, with model unset, nothing else)
  wait: (ms) => new Promise((r) => { const t = setTimeout(r, ms); t.unref?.(); }),
};

// ---------- who wants Hebrew ----------
const wantsHebrew = (who) => {
  if (!who) return false;
  let p = null;
  try { p = deps.profiles().find((x) => x && (x.id === who || x.name === who)); } catch {}
  const prefs = (p && p.prefs) || {};
  if (prefs.subPick === "he") return true;
  if (prefs.subPick === "en" || prefs.subPick === "ru") return false;
  return prefs.subLang === "he";
};

// ---------- what a title has ----------
const isFull = (t) => !t.forced && !t.commentary && !/forced|(?:^|[^a-z])signs?(?:[^a-z]|$)|songs|commentary/i.test(String(t.label || ""));
const hasHebrew = (subs) => (subs || []).some((t) => t && t.lang === "he" && isFull(t));

// The tracks to translate from, the best first: English, then any other language; a full track
// before SDH; the ★ (matches this release) first, then one inside the file, then a
// sidecar found in time, never one that matched nothing.
const sourcesOf = (subs) => {
  const score = (t) => {
    let s = 0;
    if (t.lang !== "en") s += 100;
    if (t.sdh || /(?:^|[^a-z])(?:sdh|cc)(?:[^a-z]|$)/i.test(String(t.label || ""))) s += 10;
    if (t.star) s -= 5;
    else if (t.embedded) s -= 3;
    const v = t.timing && t.timing.verdict;
    if (v === "unmatched") s += 50;
    else if (v === "in-time" || v === "moved" || v === "parts") s -= 2;
    return s;
  };
  const ok = (subs || []).filter((t) => t && t.url && !t.ai && t.lang && t.lang !== "he" && isFull(t));
  return ok.sort((a, b) => score(a) - score(b));
};
const pickSource = (subs) => sourcesOf(subs)[0] || null;

// ---------- the store ----------
const today = () => new Date(deps.now()).toISOString().slice(0, 10);
const dayUse = () => {
  const d = store.data.day;
  return d && d.day === today() ? d : { day: today(), titles: 0, usd: 0 };
};
// A title that could not be done waits until `until`. Asked on every progress save,
// so nothing here touches the disk: a network drive that hangs must not hold the
// server. A replaced copy is a new path anyway.
const triedRecently = (video, why) => {
  const t = store.data.tried[video];
  return !!(t && t.until && deps.now() < t.until && !(t.passing && why === "asked"));
};
const remember = (video, why, { until = null, passing = 0 } = {}) => {
  store.data.tried[video] = { at: new Date(deps.now()).toISOString(), why, until: until || deps.now() + opts().retryDays * 864e5, ...(passing ? { passing } : {}) };
  store.save();
};
// Not this title's fault: again in an hour, then in two, in four…
const putOff = (video, why) => {
  const passing = ((store.data.tried[video] || {}).passing || 0) + 1;
  remember(video, why, { passing, until: deps.now() + Math.min(opts().retryDays * 24, 2 ** (passing - 1)) * 36e5 });
};

// ---------- the queue ----------
const queue = []; // { id, video, why, skipProviders }, who waits the most first
const RANK = { asked: 0, opened: 1 }; // a player asked; somebody watches it; then the rest
const rankOf = (why) => (Object.hasOwn(RANK, why) ? RANK[why] : 2);
const line = (job) => {
  const at = queue.findIndex((q) => rankOf(q.why) > rankOf(job.why));
  queue.splice(at < 0 ? queue.length : at, 0, job);
};
const queued = new Set(); // video paths
let running = null; // the job being done

const stateOf = (video) => (running && running.video === video ? "translating" : queued.has(video) ? "queued" : null);

// Should this library title get one? -> { ok, why, video, item }
const check = (id, why = "") => {
  if (!enabled()) return { ok: false, why: "off" };
  if (!id || String(id).startsWith("torrent|")) return { ok: false, why: "not a library title" };
  const scanner = deps.scanner();
  const item = scanner.findById(id);
  const entry = scanner.resolve(id);
  if (!item || !entry || !entry.path || !item.videoUrl) return { ok: false, why: "not a playable library title" };
  if (hasHebrew(item.subtitles)) return { ok: false, why: "has Hebrew", video: entry.path };
  // (it had nothing to translate from, and now it has: fetched since, or named from its text)
  const last = store.data.tried[entry.path];
  if (last && last.why === "no subtitle to translate from" && pickSource(item.subtitles)) delete store.data.tried[entry.path];
  if (stateOf(entry.path)) return { ok: true, why: stateOf(entry.path), video: entry.path, item, already: true };
  if (triedRecently(entry.path, why)) return { ok: false, why: store.data.tried[entry.path].why, video: entry.path };
  return { ok: true, video: entry.path, item };
};

// -> "queued" | "translating" | null (nothing will happen)
const ensure = (id, { why = "landed", skipProviders = false } = {}) => {
  const c = check(id, why);
  if (!c.ok) return null;
  if (c.already) {
    // waiting its turn, and now somebody waits for it: it moves up
    const at = queue.findIndex((q) => q.video === c.video);
    if (rankOf(why) < rankOf((at < 0 ? running : queue[at]).why)) {
      if (at < 0) running.why = why;
      else line({ ...queue.splice(at, 1)[0], why, skipProviders });
    }
    return stateOf(c.video);
  }
  queued.add(c.video);
  line({ id, video: c.video, why, skipProviders });
  console.log(`[subai] ${path.basename(c.video)}: queued (${why})`);
  pump();
  return stateOf(c.video);
};

// "in 52000 (41000 cached, 2400 written), out 61000, " — or nothing
const tokensLine = (t) => (t && (t.in || t.out) ? `in ${t.in || 0} (${t.cachedIn || 0} cached, ${t.cacheWrite || 0} written), out ${t.out || 0}, ` : "");

const pump = () => {
  if (running || !queue.length) return;
  const job = queue.shift();
  queued.delete(job.video);
  running = job;
  const t0 = deps.now();
  run(job)
    .then((r) => console.log(`[subai] ${path.basename(job.video)}: ${r.ok ? `written (${r.cues} cues, ${r.calls} calls, ${tokensLine(r.tokens)}$${r.usd.toFixed(4)}, ${((deps.now() - t0) / 1000).toFixed(1)} s)` : r.why}`))
    .catch((e) => {
      console.warn(`[subai] ${path.basename(job.video)} failed: ${e.message}`);
      (e.passing ? putOff : remember)(job.video, `failed: ${String(e.message).slice(0, 120)}`);
    })
    .finally(() => {
      running = null;
      setImmediate(pump);
    });
};

// ---------- the model ----------
// The mock: every word becomes a Hebrew word; everything else stays where it was.
const MOCK_WORDS = ["שלום", "אני", "כאן", "בוא", "נלך", "מה", "קרה", "טוב", "לא", "כן", "אתה", "הוא", "היא", "עכשיו"];
const lastText = (messages) => {
  const c = messages[messages.length - 1].content;
  return Array.isArray(c) ? c[c.length - 1].text : c;
};
const mockModel = async (messages) => {
  const body = JSON.parse(lastText(messages));
  const out = {};
  let k = 0;
  for (const [id, text] of Object.entries(body.lines || {})) {
    out[id] = String(text).replace(/(<[^>]*>)|([A-Za-zÀ-ɏЀ-ӿ']+)/g, (m, tag) => (tag ? tag : MOCK_WORDS[k++ % MOCK_WORDS.length]));
  }
  await deps.wait(30);
  const text = JSON.stringify(out);
  return { text, usage: { in: Math.round(JSON.stringify(messages).length / 3.6), out: Math.round(text.length / 2), usd: 0 } };
};

// Prices for the cost: subtitleAi's own priceIn/priceOut when config.json
// sets them, else lib/llm.js's table for the model that answered.
const priceOverride = () => {
  const own = config.SUB_AI || {};
  const p = {};
  if (Number.isFinite(Number(own.priceIn)) && own.priceIn != null) p.in = Number(own.priceIn);
  if (Number.isFinite(Number(own.priceOut)) && own.priceOut != null) p.out = Number(own.priceOut);
  return Object.keys(p).length ? p : null;
};
const effortOf = () => {
  const o = opts();
  return (o.reasoning && typeof o.reasoning === "object" && o.reasoning.effort) || o.effort || "none";
};

// One call for one batch. `prompt` is { stable, variable } (subtrans.promptFor).
const callModel = async (prompt, outChars) => {
  const llm = require("../lib/llm");
  if (deps.model) return deps.model(llm.messagesFor(prompt), prompt);
  if (MOCK) return mockModel(llm.messagesFor(prompt));
  const r = await llm.ask({
    ...prompt,
    schema: T.LINES_SCHEMA,
    effort: effortOf(),
    // Hebrew runs to ~1.2 tokens a character of the English it came from;
    // room for that twice over, and for the thinking (it shares this budget)
    maxTokens: Math.min(16000, Math.max(2500, Math.round(outChars * 2.5) + 1500)),
    timeoutMs: 90000,
    model: modelOf(),
    price: priceOverride(),
    // the batches of one film follow each other within seconds: the 5-minute cache is plenty
    ttl: "5m",
    log: "[subai]",
    quiet: true, // a film is dozens of calls: run() logs the totals once
  });
  if (r.refused) throw Object.assign(new Error(`the model refused the batch (${r.model})`), { refused: true });
  return {
    text: r.text,
    usage: { in: r.usage.in, out: r.usage.out, cachedIn: r.usage.cachedIn, cacheWrite: r.usage.cacheWrite, usd: r.usd },
  };
};

const costOf = (usage) => {
  if (!usage) return 0;
  if (usage.usd != null) return usage.usd;
  const o = opts();
  return ((usage.in || 0) * o.priceIn + (usage.out || 0) * o.priceOut) / 1e6;
};

// The film's names, spelled in Hebrew once, so every batch writes "Walter" the same
// way. A failure is no failure: the batches go without it.
const glossaryFor = async (names, from, { title = "" } = {}) => {
  if (!names.length) return { names: [], usd: 0 };
  const ask = deps.ask || ((o) => require("../lib/llm").ask(o));
  try {
    const r = await ask({
      ...T.glossaryPrompt(names, from, title),
      cache: false, // small, and asked once per film
      schema: T.GLOSSARY_SCHEMA,
      effort: "none",
      maxTokens: 3000,
      timeoutMs: 45000,
      model: modelOf(),
      price: priceOverride(),
      log: "[subai]",
      quiet: true,
    });
    const list = T.glossaryOf(r && r.json, names);
    return { names: list, usd: (r && r.usd) || 0, usage: (r && r.usage) || {} };
  } catch {
    return { names: [], usd: 0 };
  }
};

// The service, the line or the key, not what was asked of it
const passes = (e) => !e.refused && !(e.status >= 400 && e.status < 500 && ![401, 402, 403, 408, 429].includes(e.status));

// One batch -> { answers: {id: text}, usd, calls }. A failed call is tried again
// twice, a little later; then it throws. `context`: this film
// (subtrans.filmContext), the same string for every batch, which is what lets the
// cache serve it.
const askBatch = async (batch, from, context = "") => {
  const prompt = T.promptFor(batch, from, context);
  const outChars = batch.items.reduce((n, x) => n + x.send.length, 0);
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await deps.wait(3000 * attempt);
    try {
      const r = await callModel(prompt, outChars);
      return { answers: T.parseReply(r.text), usd: costOf(r.usage), tokens: r.usage || {} };
    } catch (e) {
      lastErr = e;
      if (e.status === 401 || e.status === 402 || e.status === 403) break; // the key: no point asking again
    }
  }
  throw Object.assign(lastErr, { passing: passes(lastErr) });
};

// ---------- one title ----------
const AI_NAME = T.AI_FILE_LABEL;

const dateOf = (file) => fs.promises.stat(file).then((st) => st.mtimeMs, () => null);
const cuesOfTrack = async (track, video) => {
  const subtitles = deps.subtitles();
  const emb = /^\/stream\/embedded\/[^/]+\/(\d+)$/.exec(track.url);
  let text = null;
  if (emb) text = await subtitles.vttText({ videoPath: video, trackIndex: Number(emb[1]) });
  else {
    const sub = /^\/stream\/subtitle\/([^/]+)$/.exec(track.url);
    const file = sub && deps.scanner().resolve(sub[1]);
    if (file && file.path) text = await subtitles.vttText({ subPath: file.path });
  }
  return text ? deps.subsync().parse(text) : [];
};

// fn over the list, `n` side by side. The first failure stops what has not begun, and once
// what has begun is over (its cost is counted like any other) it is thrown; or, when it is
// one that passes, what was not done is answered.
const inLanes = async (list, n, fn) => {
  const left = [...list];
  const undone = [];
  let failed = null;
  const lane = async () => {
    while (left.length && !failed) {
      const x = left.shift();
      try { await fn(x); } catch (e) { undone.push(x); if (!failed || failed.passing) failed = e; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, lane));
  if (failed && !failed.passing) throw failed;
  return [...undone, ...left];
};

// Translate `cues` -> { cues (translated), kept, usd, calls, tokens }.
// Throws when over budget.
//   film   { title } — named in the film's context
const translateCues = async (cues, from, { maxUsd = opts().maxUsd, meter = { usd: 0 }, film = null } = {}) => {
  const o = opts();
  const preps = cues.map((c) => T.prepare(c.text));
  const items = preps.map((p, i) => ({ id: i + 1, send: p.send })).filter((x) => x.send);
  const list = T.batches(items, { size: o.batch, chars: o.batchChars });
  const answers = {};
  let usd = 0;
  let calls = 0;
  const tokens = { in: 0, out: 0, cachedIn: 0, cacheWrite: 0 };
  // The film's names (not with a stand-in model or the mock) and its whole track.
  // Built ONCE and handed unchanged to every batch below: the cache's prefix.
  let names = [];
  if (o.glossary !== false && !MOCK && (!deps.model || deps.ask)) {
    const g = await glossaryFor(T.namesOf(items.map((x) => x.send)), from, { title: film && film.title });
    if (g && g.names) {
      names = g.names;
      usd += g.usd || 0;
      meter.usd = usd;
    }
  }
  const context = o.context !== false || names.length
    ? T.filmContext({ title: film && film.title, names, items: o.context !== false ? items : [] })
    : "";
  const take = (r, wanted) => {
    usd += r.usd;
    meter.usd = usd;
    calls++;
    tokens.in += r.tokens.in || 0;
    tokens.out += r.tokens.out || 0;
    tokens.cachedIn += r.tokens.cachedIn || 0;
    tokens.cacheWrite += r.tokens.cacheWrite || 0;
    for (const it of wanted) {
      const a = r.answers[String(it.id)];
      if (T.acceptable(a, it.send)) answers[it.id] = a;
    }
    if (usd > maxUsd * 1.5) throw Object.assign(new Error(`over the title's budget ($${usd.toFixed(3)} spent)`), { budget: true });
  };
  // The first alone: it writes the cache the others read (a tenth of the price). A film
  // is about 40 calls: one after the other it took minutes that somebody waits for.
  // When the service goes away in the middle, four at once are soon enough failures for
  // lib/upstream.js to leave it alone for half a minute: what is left is asked for after
  // that, again one alone first (it throws when the service is still away).
  const one = async (b) => take(await askBatch(b, from, context), b.items);
  for (let left = list; left.length; ) {
    await one(left[0]);
    left = await inLanes(left.slice(1), o.atOnce, one);
    if (left.length) await deps.wait(31e3);
  }
  // what came back missing or untranslated: asked again in small batches, alone
  const missing = items.filter((it) => !answers[it.id]);
  if (missing.length) {
    for (const b of T.batches(missing, { size: 10, chars: 800, context: 0 })) {
      const prev = items.findIndex((x) => x.id === b.items[0].id);
      b.context = items.slice(Math.max(0, prev - 3), prev).map((x) => x.send);
      try { take(await askBatch(b, from, context), b.items); } catch (e) { if (e.budget) throw e; }
    }
  }
  let kept = 0;
  const out = cues.map((c, i) => {
    const p = preps[i];
    const a = answers[i + 1];
    let text;
    if (p.skip) text = T.finish(p.source, { ...p, dialogue: false });
    else if (a) text = T.finish(a, p);
    else { kept++; text = T.finish(p.send, p); }
    return { start: c.start, end: c.end, text: text || " " };
  });
  return { cues: out, kept, usd, calls, tokens, sent: items.length, names: names.length };
};

// A forced track that no file marks as one has a few lines of the whole film. When the
// best track is that short (a film with little talk has five lines a minute), one with
// four times its lines is taken instead: the rule of media/sublang.js for such a track.
const fullOf = async (src, item, video) => {
  let cues = await cuesOfTrack(src, video);
  const short = () => cues.length < 5 || cues.length < (Math.max(item.duration || 0, cues[cues.length - 1].end) / 60) * 2;
  for (const t of sourcesOf(item.subtitles)) {
    if (!short()) break;
    const c = await cuesOfTrack(t, video);
    if (cues.length < c.length * 0.25) { src = t; cues = c; }
  }
  return src;
};

const run = async (job) => {
  const scanner = deps.scanner();
  const fresh = () => scanner.findById(job.id);
  let item = fresh();
  if (!item) return { ok: false, why: "gone from the library" };
  if (hasHebrew(item.subtitles)) return { ok: false, why: "has Hebrew now" };
  // the providers first: a person's translation beats a model's
  if (!job.skipProviders) {
    const r = await deps.providerFetch(job.id, "he").catch(() => ({ unanswered: true }));
    item = fresh();
    if (!item) return { ok: false, why: "gone from the library" };
    if ((r && r.tracks && r.tracks.length) || hasHebrew(item.subtitles)) {
      events.emit("ready", { video: job.video, id: job.id }); // (whoever is watching gets it now)
      return { ok: false, why: "the providers had Hebrew" };
    }
    // A provider that did not answer is no "there is none". Nobody waits for a title
    // that just landed: they are asked once more in an hour, before a model is.
    if (r && r.unanswered && job.why === "landed" && !(store.data.tried[job.video] || {}).passing) {
      putOff(job.video, "the subtitle providers did not answer");
      deps.wait(61 * 60e3).then(() => ensure(job.id, { why: job.why })).catch(() => {});
      return { ok: false, why: "the subtitle providers did not answer" };
    }
  }
  let src = pickSource(item.subtitles);
  let unanswered = false;
  if (!src) {
    const r = await deps.providerFetch(job.id, "en").catch(() => ({ unanswered: true }));
    unanswered = !!(r && r.unanswered);
    item = fresh();
    src = item ? pickSource(item.subtitles) : null;
  }
  if (!src) {
    (unanswered ? putOff : remember)(job.video, "no subtitle to translate from");
    return { ok: false, why: "no subtitle to translate from" };
  }
  src = await fullOf(src, item, job.video);
  const o = opts();
  const made = await dateOf(job.video);
  const cues = await cuesOfTrack(src, job.video);
  if (cues.length < 5) { remember(job.video, `the ${src.label} track has no lines`); return { ok: false, why: "nothing to translate" }; }
  if (cues.length > o.maxCues) { remember(job.video, `too long (${cues.length} lines)`); return { ok: false, why: `too long (${cues.length} lines)` }; }
  const preps = cues.map((c) => T.prepare(c.text)).filter((p) => p.send);
  // the film's track goes with every batch as cached context when it fits
  const trackChars = preps.reduce((n, p) => n + p.send.length + 6, 0);
  const contextTokens = o.context !== false && trackChars <= T.SCRIPT_MAX ? T.tokensOf("x".repeat(Math.min(trackChars, T.SCRIPT_MAX))) : 0;
  const est = T.estimate(preps.map((p) => ({ send: p.send })), { batchCount: Math.ceil(preps.length / o.batch), priceIn: o.priceIn, priceOut: o.priceOut, contextTokens });
  if (est.usd > o.maxUsd) { remember(job.video, `over the title's budget (about $${est.usd.toFixed(3)})`); return { ok: false, why: "over budget" }; }
  const day = dayUse();
  if (day.titles >= o.dailyTitles || day.usd + est.usd > o.dailyUsd) {
    // tomorrow, then (a person who opens it again then gets it)
    const until = Date.parse(`${today()}T00:00:00Z`) + 864e5;
    remember(job.video, "the day's budget is used up", { until });
    return { ok: false, why: "the day's budget is used up" };
  }
  const t0 = deps.now();
  const meter = { usd: 0 };
  let r;
  try {
    const film = item && item.title ? { title: item.year ? `${item.title} (${item.year})` : item.title } : null;
    r = await translateCues(cues, src.lang, { meter, film });
  } finally {
    // what was spent counts, done or not
    const d = dayUse();
    store.data.day = { day: d.day, titles: d.titles + 1, usd: Math.round((d.usd + meter.usd) * 10000) / 10000 };
    store.save();
  }
  if (r.kept > Math.max(3, r.sent * 0.03)) {
    remember(job.video, `${r.kept} of ${r.sent} lines did not come back translated`);
    return { ok: false, why: `${r.kept} of ${r.sent} lines did not come back` };
  }
  // the folder may have got a Hebrew file meanwhile (a provider, the admin)
  item = fresh();
  if (item && hasHebrew(item.subtitles)) return { ok: false, why: "has Hebrew now" };
  // …or another version of the film has its place: these lines are timed for the old one
  if ((await dateOf(job.video)) !== made) return { ok: false, why: "the film was replaced or removed meanwhile" };
  const srt = deps.subsync().toSrt(r.cues);
  const base = path.basename(job.video, path.extname(job.video));
  const file = path.join(path.dirname(job.video), `${base}.${AI_NAME}.srt`);
  const tmp = `${file}.part`;
  await fs.promises.writeFile(tmp, srt, "utf8");
  // (Windows refuses while a virus scanner reads the new file: once more in a moment, or what was
  // paid for is thrown away, and the film is left alone for a week)
  for (let left = 240; ; left--) {
    try { await fs.promises.rename(tmp, file); break; } catch (e) {
      if (!left || !/^(EPERM|EBUSY|EACCES)$/.test(e.code)) throw e;
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  store.data.files[file] = {
    video: job.video,
    from: { label: src.label, lang: src.lang, url: src.url },
    model: deps.model || MOCK ? "mock" : modelOf(),
    cues: cues.length,
    kept: r.kept,
    calls: r.calls,
    tokens: r.tokens,
    usd: Math.round(r.usd * 10000) / 10000,
    estUsd: est.usd,
    ms: deps.now() - t0,
    why: job.why,
    at: new Date(deps.now()).toISOString(),
  };
  delete store.data.tried[job.video];
  store.save();
  events.emit("ready", { video: job.video, id: job.id, file });
  return { ok: true, cues: cues.length, calls: r.calls, usd: r.usd, file, tokens: r.tokens };
};

// ---------- the ways in ----------
// (all fire-and-forget: none of them ever waits on the model)
const landed = (destPath, askers = []) => {
  try {
    if (!enabled() || !askers.some(wantsHebrew)) return null;
    const id = deps.scanner().idForPath(destPath);
    return id ? ensure(id, { why: "landed" }) : null;
  } catch { return null; }
};
const played = (profileId, itemId) => {
  try {
    if (!enabled() || !wantsHebrew(profileId)) return null;
    return ensure(itemId, { why: "opened" });
  } catch { return null; }
};
// the providers were just asked for Hebrew and had none (`unanswered`: or one of them
// did not say in the time a player waits: it is asked again, with time)
const asked = (id, { unanswered = false } = {}) => {
  try { return ensure(id, { why: "asked", skipProviders: !unanswered }); } catch { return null; }
};

const idle = () => !running && !queue.length;

module.exports = {
  enabled, wantsHebrew, hasHebrew, pickSource, ensure, landed, played, asked, idle, events,
  _internals: { deps, store, queue, check, mockModel, opts, DEFAULTS, dayUse, glossaryFor, callModel },
};
