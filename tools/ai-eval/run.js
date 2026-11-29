#!/usr/bin/env node
// A LIVE evaluation of Aurora's AI on the real model (OpenRouter). It spends
// real money — a few cents — so it is run by hand, never by the tests:
//
//   OPENROUTER_API_KEY=… node tools/ai-eval/run.js [--model <id>] [--moods 14] [--no-subs] [--no-fallback] [--effort none|low|medium] [--only 2,3,11] [--verify] [--json out.json]
//   node tools/ai-eval/run.js --dry        (no key, no request: the prompts, their sizes, the plan, the cost estimate)
//
// What it runs, exactly as the server builds it (src/media/ai.js,
// src/media/subtrans.js, src/lib/llm.js — the same prompt pieces, schema,
// effort, cache breakpoints):
//   * the mood recommender on FIXED moods (the era / length / type rules the
//     2025 shoot-out timed, and more), every flavour in parallel as a search
//     does (media/ai.js requestsFor — the very calls the server makes), for
//     one synthetic viewer with a taste and an "already seen" list;
//   * a short invented English scene translated to Hebrew: the names
//     glossary, then two batches with the scene as cached context.
// What it reports, per mood and in total:
//   * time to the LAST byte of each answer (the body read whole), and the
//     wall clock of the parallel calls — the wait a viewer has before
//     resolution starts (the 2025 Flash figure to beat: 4.4 s);
//   * rule breaks on the model's own claims: a series in a films-only list
//     (or the reverse), a year outside the era, a stated length outside the
//     chip, a title the viewer has already seen, a repeat, a reason outside
//     8-12 words (counted apart: soft), a wrong number of picks, a reply
//     that did not parse;
//   * tokens: in, CACHED (read from the prompt cache), written, out, thinking;
//     cost (OpenRouter's own figure when it sends one); which model answered
//     (a fallback shows here).
//   * --verify: every distinct proposal looked up in the public catalogue
//     (Cinemeta, no key): its REAL first year and runtime against the rules
//     — the breaks a viewer would meet if the server's own checks did not
//     run — and claims that were wrong (a year off by more than one, a
//     runtime off by more than ten minutes). The rule breaks above are the
//     model's CLAIMS; these are the facts.
// The key is read from the environment (or this checkout's .env) and never
// printed: every line this script writes is passed through a mask.
//
// It runs in a PRIVATE copy of src/ (a temp folder, its own empty data/), so
// it never reads or writes a live server's data, whichever checkout it is
// started from.
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");

const REPO = path.join(__dirname, "..", "..");
const flag = (n) => process.argv.includes(`--${n}`);
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const DRY = flag("dry");
const EFFORT = arg("effort", null); // an experiment: override the recommender's thinking effort
const SUB_EFFORT = arg("sub-effort", "none"); // the subtitles' (media/subai.js DEFAULTS.effort)

// ---------- the key: from the environment, else this checkout's .env; never shown ----------
let KEY = process.env.OPENROUTER_API_KEY || "";
if (!KEY) {
  try {
    for (const line of fs.readFileSync(path.join(REPO, ".env"), "utf8").split(/\r?\n/)) {
      const m = /^\s*OPENROUTER_API_KEY\s*=\s*(.*?)\s*$/.exec(line);
      if (m) KEY = m[1].replace(/^(["'])(.*)\1$/, "$2");
    }
  } catch {}
}
const mask = (s) => (KEY ? String(s).split(KEY).join("***") : String(s));
const out = (...a) => process.stdout.write(mask(a.join(" ")) + "\n");
// the modules' own log lines go through the mask too
for (const k of ["log", "warn", "error"]) {
  const real = console[k].bind(console);
  console[k] = (...a) => real(mask(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")));
}
if (!KEY && !DRY) {
  out("No OPENROUTER_API_KEY in the environment (or .env). Nothing was sent. Try --dry to see the plan for free.");
  process.exit(2);
}

// ---------- a private copy of the server's code ----------
const root = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-ai-eval-"));
fs.cpSync(path.join(REPO, "src"), path.join(root, "src"), { recursive: true });
fs.copyFileSync(path.join(REPO, "package.json"), path.join(root, "package.json"));
fs.mkdirSync(path.join(root, "data", "cache"), { recursive: true });
fs.writeFileSync(path.join(root, "config.json"), JSON.stringify({ port: 4999, onlineMetadata: false, notifications: {} }));
const cleanup = () => { try { fs.rmSync(root, { recursive: true, force: true }); } catch {} };
process.on("exit", cleanup);
delete process.env.OPENROUTER_API_KEY; // the copy's config.js must not pick it up by itself; it is handed over below
const S = (p) => require(path.join(root, "src", p));
const config = S("config");
config.OPENROUTER_KEY = KEY || null;
if (arg("model")) config.AI_MODEL = arg("model");
if (flag("no-fallback")) config.AI_FALLBACKS = [];
const llm = S("lib/llm");
const ai = S("media/ai");
const T = S("media/subtrans");
const A = ai._internals;

// ---------- the viewer ----------
const VIEWER = {
  cold: false,
  loved: [
    { title: "Heat", year: 1995, type: "movie", why: "you rated Heat 5★" },
    { title: "Arrival", year: 2016, type: "movie", why: "you rated Arrival 5★" },
    { title: "The Grand Budapest Hotel", year: 2014, type: "movie", why: "you rewatched The Grand Budapest Hotel" },
    { title: "Slow Horses", year: 2022, type: "show", why: "you binged Slow Horses" },
    { title: "Fargo", year: 2014, type: "show", why: "you finished Fargo" },
  ],
  disliked: [{ title: "Transformers: Age of Extinction", year: 2014, type: "movie", why: "you gave up on Transformers: Age of Extinction" }],
  themes: { more: ["heist", "slow-burn", "dark comedy", "spies"], less: ["slasher"] },
  genres: ["Crime", "Drama", "Thriller", "Comedy"],
  picked: ["Sci-Fi"],
  seenTitles: [
    { title: "Arrival", year: 2016, type: "movie" }, { title: "Fargo", year: 2014, type: "show" },
    { title: "Heat", year: 1995, type: "movie" }, { title: "Inception", year: 2010, type: "movie" },
    { title: "Knives Out", year: 2019, type: "movie" }, { title: "Ocean's Eleven", year: 2001, type: "movie" },
    { title: "Paddington 2", year: 2017, type: "movie" }, { title: "Severance", year: 2022, type: "show" },
    { title: "Slow Horses", year: 2022, type: "show" }, { title: "The Grand Budapest Hotel", year: 2014, type: "movie" },
    { title: "The Shining", year: 1980, type: "movie" }, { title: "Ted Lasso", year: 2020, type: "show" },
  ],
};

// ---------- the moods: [words, mix 0..100, era, length] ----------
const MOODS = [
  ["a clever heist with a twist I won't see coming", 0, "any", "any"],
  ["something cosy for a rainy Sunday", 50, "any", "any"],
  ["mind-bending science fiction", 0, "fresh", "any"],
  ["a feel-good comedy the whole family can watch", 0, "modern", "short"],
  ["slow-burn horror with no cheap jump scares", 0, "classic", "any"],
  ["a gripping crime series to binge", 100, "any", "meaty"],
  ["a limited series about a true story", 100, "modern", "limited"],
  ["an epic historical war film", 0, "any", "epic"],
  ["a romantic comedy with real wit", 0, "classic", "standard"],
  ["something like Severance but funnier", 100, "fresh", "any"],
  ["a tense thriller set in one place", 0, "modern", "short"],
  ["an animated film made for adults", 0, "any", "any"],
  ["a documentary that changes how I see the world", 50, "fresh", "any"],
  ["a quiet, beautiful film that stays with you", 0, "classic", "any"],
].filter((m, i) => !arg("only", null) || arg("only").split(",").map(Number).includes(i + 1)).slice(0, Number(arg("moods", 14)));

// ---------- the scene (invented for this test) ----------
const SCENE = [
  "Walter, are you awake?", "- Who's there?\n- It's me, Dana. Open up.", "<i>I told you never to come here at night.</i>",
  "Walter, listen to me. Jesse is gone.", "Gone? What do you mean, gone?", "He took the car and the money. All of it.",
  "[thunder rumbling]", "Dana, sit down. Breathe.", "I don't have time to breathe!", "Did Jesse say where he was going?",
  "Only that he'd call. He never calls.", "Okay. Okay. We'll find him.", "How? The roads are closed till morning.",
  "Then we wait till morning.", "You always say that. \"Wait till morning.\"", "And I'm always right.",
  "- Are you laughing?\n- No. Maybe.", "Walter, this isn't funny.", "I know. I'm sorry.", "♪ The night is long and the road is mine ♪",
  "Is that the radio?", "It's Jesse's song. He left it on.", "Then he's close. Get your coat, Dana.", "Wait, wait—where are we going?",
];

const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const words = (s) => String(s || "").split(/\s+/).filter(Boolean).length;
const secs = (ms) => `${(ms / 1000).toFixed(2)}s`;
const rough = (s) => Math.round(String(s).length / 4);

// the model's own claims against the rules the server enforces afterwards
const breaksOf = (picks, mix, eraId, lenId, askFor) => {
  const hard = [];
  const soft = [];
  const era = A.ERAS[eraId] || {};
  const kind = mix >= 95 ? "show" : "movie";
  const len = (A.LENGTHS[kind] && A.LENGTHS[kind][lenId]) || {};
  const seen = new Set(VIEWER.seenTitles.map((t) => norm(t.title)));
  const names = new Set();
  const whys = new Set();
  if (picks.length !== askFor) soft.push(`${picks.length} picks, asked ${askFor}`);
  for (const p of picks) {
    const t = `${p.title} (${p.year})`;
    if (mix <= 5 && p.type !== "movie") hard.push(`series in a films-only list: ${t}`);
    if (mix >= 95 && p.type !== "show") hard.push(`film in a series-only list: ${t}`);
    if (era.min && p.year && p.year < era.min - 1) hard.push(`before ${era.min}: ${t}`);
    if (era.max && p.year && p.year > era.max + 1) hard.push(`after ${era.max}: ${t}`);
    if (len.maxMins && p.mins > len.maxMins + 5) hard.push(`${p.mins} min > ${len.maxMins}: ${t}`);
    if (len.minMins && p.mins && p.mins < len.minMins - 5) hard.push(`${p.mins} min < ${len.minMins}: ${t}`);
    if (len.maxSeasons && p.seasons > len.maxSeasons) hard.push(`${p.seasons} seasons > ${len.maxSeasons}: ${t}`);
    if (len.minSeasons && p.seasons && p.seasons < len.minSeasons) hard.push(`${p.seasons} seasons < ${len.minSeasons}: ${t}`);
    if (seen.has(norm(p.title))) hard.push(`already seen: ${t}`);
    if (names.has(norm(p.title))) hard.push(`twice: ${t}`);
    names.add(norm(p.title));
    const w = words(p.why);
    if (w < 7 || w > 13) soft.push(`reason of ${w} words: ${t}`);
    if (whys.has(norm(p.why))) soft.push(`same reason twice: ${t}`);
    whys.add(norm(p.why));
  }
  return { hard, soft };
};

const sum = (list, f) => list.reduce((n, x) => n + (f(x) || 0), 0);

// ---------- --verify: the facts, from Cinemeta ----------
const CINEMETA = "https://v3-cinemeta.strem.io";
const getJson = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(12000), headers: { "User-Agent": "aurora-ai-eval" } });
  if (!res.ok) throw new Error(`${res.status}`);
  return res.json();
};
const factsCache = new Map();
const factsOf = async (p, wantRuntime) => {
  const key = `${p.type}|${norm(p.title)}|${p.year}|${wantRuntime ? 1 : 0}`;
  if (factsCache.has(key)) return factsCache.get(key);
  let out = null;
  try {
    const kind = p.type === "show" ? "series" : "movie";
    const d = await getJson(`${CINEMETA}/catalog/${kind}/top/search=${encodeURIComponent(p.title)}.json`);
    const metas = (d && d.metas) || [];
    const same = metas.filter((m) => norm(m.name) === norm(p.title));
    const year = (m) => parseInt(String(m.releaseInfo || m.year || ""), 10) || null;
    // the claimed year picks between remakes; else the first exact name
    const pick = same.sort((a, b) => Math.abs((year(a) || 0) - p.year) - Math.abs((year(b) || 0) - p.year))[0] || null;
    if (pick) {
      out = { id: pick.id, year: year(pick), mins: null, seasons: null };
      if (wantRuntime) {
        try {
          const m = (await getJson(`${CINEMETA}/meta/${kind}/${pick.id}.json`)).meta || {};
          out.mins = parseInt(String(m.runtime || ""), 10) || null;
          if (kind === "series") out.seasons = new Set((m.videos || []).map((v) => v.season).filter((x) => x > 0)).size || null;
        } catch {}
      }
    }
  } catch {}
  factsCache.set(key, out);
  return out;
};
const verify = async (picks, mix, eraId, lenId) => {
  const era = A.ERAS[eraId] || {};
  const kind = mix >= 95 ? "show" : "movie";
  const len = (A.LENGTHS[kind] && A.LENGTHS[kind][lenId]) || {};
  const wantRuntime = !!(len.maxMins || len.minMins || len.maxSeasons || len.minSeasons);
  const res = { checked: 0, unknown: 0, realBreaks: [], wrongClaims: [], fit: 0, leaks: [] };
  // what the server lets through: the claimed year and length pass its first
  // check; the year is checked again against the catalogue's (so a wrong
  // year is caught), the length is not (a wrong runtime reaches the viewer)
  const claimPasses = (p) =>
    !(len.maxMins && p.mins && p.mins > len.maxMins + 5) && !(len.minMins && p.mins && p.mins < len.minMins - 5) &&
    !(len.maxSeasons && p.seasons && p.seasons > len.maxSeasons) && !(len.minSeasons && p.seasons && p.seasons < len.minSeasons) &&
    !(era.min && p.year && p.year < era.min - 1) && !(era.max && p.year && p.year > era.max + 1);
  const queue = [...picks];
  const worker = async () => {
    while (queue.length) {
      const p = queue.shift();
      const f = await factsOf(p, wantRuntime);
      if (!f || !f.year) { res.unknown++; continue; }
      res.checked++;
      const t = `${p.title} (${f.year})`;
      let broke = false;
      if (era.min && f.year < era.min - 1) { res.realBreaks.push(`really ${f.year}, before ${era.min}: ${p.title}`); broke = true; }
      if (era.max && f.year > era.max + 1) { res.realBreaks.push(`really ${f.year}, after ${era.max}: ${p.title}`); broke = true; }
      if (len.maxMins && f.mins && f.mins > len.maxMins + 5) { res.realBreaks.push(`really ${f.mins} min: ${t}`); broke = true; }
      if (len.minMins && f.mins && f.mins < len.minMins - 5) { res.realBreaks.push(`really ${f.mins} min: ${t}`); broke = true; }
      if (len.maxSeasons && f.seasons && f.seasons > len.maxSeasons) { res.realBreaks.push(`really ${f.seasons} seasons: ${t}`); broke = true; }
      if (len.minSeasons && f.seasons && f.seasons < len.minSeasons) { res.realBreaks.push(`really ${f.seasons} seasons: ${t}`); broke = true; }
      const lenBroke = (len.maxMins && f.mins && f.mins > len.maxMins + 5) || (len.minMins && f.mins && f.mins < len.minMins - 5) ||
        (len.maxSeasons && f.seasons && f.seasons > len.maxSeasons) || (len.minSeasons && f.seasons && f.seasons < len.minSeasons);
      if (lenBroke && claimPasses(p)) res.leaks.push(`said ${p.mins || p.seasons}, really ${f.mins || f.seasons}: ${p.title}`);
      if (Math.abs(f.year - p.year) > 1) res.wrongClaims.push(`said ${p.year}, really ${f.year}: ${p.title}`);
      if (f.mins && p.mins && Math.abs(f.mins - p.mins) > 10) res.wrongClaims.push(`said ${p.mins} min, really ${f.mins}: ${p.title}`);
      if (!broke) res.fit++;
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  return res;
};
const pct = (xs, q) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; };

(async () => {
  const report = { model: config.AI_MODEL, fallbacks: config.AI_FALLBACKS, at: new Date().toISOString(), moods: [], subtitles: null };
  // ---------- the plan and its price ----------
  const viewer = ai.viewerBlock(VIEWER);
  const sys = A.SYSTEM;
  out(`Model: ${config.AI_MODEL}  (fallbacks: ${(config.AI_FALLBACKS || []).join(", ") || "none"})`);
  out(`Recommender prefix: instructions ~${rough(sys)} tokens (${sys.length} chars), viewer ~${rough(viewer)} tokens — cached after the first call (Haiku 5.5 caches from 512)`);
  const per = A.FLAVOURS.length;
  const calls = MOODS.length * per + (flag("no-subs") ? 0 : 3);
  // per recommender call: ~prefix in (written once, then read at a tenth) + ~150 request + ~700 out (+ thinking when asked for)
  const pre = rough(sys) + rough(viewer);
  const outPer = EFFORT && EFFORT !== "none" ? 2400 : 700;
  const estRec = (pre * per * 0.2 + (MOODS.length * per - per) * pre * 0.01 + MOODS.length * per * (150 * 0.1 + outPer * 0.5)) / 1e6;
  const estSub = flag("no-subs") ? 0 : 0.003;
  out(`Plan: ${calls} requests (${MOODS.length} moods x ${per} flavours${flag("no-subs") ? "" : ", 1 glossary + 2 subtitle batches"}). Estimated cost: about $${(estRec + estSub).toFixed(3)} (at most ~$${((estRec + estSub) * 2.5).toFixed(2)} if every reply runs long or the fallback answers).`);
  if (DRY) {
    const q = A.requestsFor(MOODS[0][0], MOODS[0][1], MOODS[0][2], MOODS[0][3], { taste: VIEWER })[0];
    out("\n--- the first request, as it would be sent (system / viewer / request) ---");
    const b = llm.bodyFor({ ...q.prompt, ...q.options, ...(EFFORT ? { effort: EFFORT } : {}) });
    const shape = (c) => (Array.isArray(c) ? c.map((x) => ({ chars: x.text.length, ...(x.cache_control ? { cache_control: x.cache_control } : {}) })) : { chars: String(c).length });
    out(JSON.stringify({ ...b, messages: b.messages.map((m) => ({ role: m.role, content: shape(m.content) })), response_format: { ...b.response_format, json_schema: { ...b.response_format.json_schema, schema: "(see PICKS_SCHEMA)" } } }, null, 1));
    out("\n--- the request part ---\n" + q.prompt.variable);
    out("\n--dry: nothing was sent.");
    return;
  }

  // ---------- the recommender ----------
  out(`\n=== mood picks (${per} flavours in parallel, as a search does${EFFORT ? `; effort ${EFFORT}` : ""}) ===`);
  for (const [vibe, mix, eraId, lenId] of MOODS) {
    const reqs = A.requestsFor(vibe, mix, eraId, lenId, { taste: VIEWER });
    const askFor = reqs[0].askFor;
    const t0 = Date.now();
    const rs = await Promise.allSettled(reqs.map((q) =>
      llm.ask({ ...q.prompt, ...q.options, ...(EFFORT ? { effort: EFFORT } : {}), timeoutMs: 60000, log: "[eval]", quiet: true })));
    const wall = Date.now() - t0;
    const row = { vibe, mix, era: eraId, length: lenId, wallMs: wall, calls: [] };
    const merged = new Map();
    for (const r of rs) {
      if (r.status === "rejected") { row.calls.push({ error: mask(r.reason && r.reason.message) }); continue; }
      const v = r.value;
      const picks = A.parseSuggestions(v.json || v.text);
      const b = breaksOf(picks, mix, eraId, lenId, askFor);
      if (!v.json) b.hard.push(v.refused ? "refused" : v.truncated ? "cut off at max_tokens" : "reply did not parse as the schema");
      for (const p of picks) if (!merged.has(`${p.type}|${norm(p.title)}`)) merged.set(`${p.type}|${norm(p.title)}`, p);
      row.calls.push({ ms: v.ms, model: v.model, provider: v.provider, picks: picks.length, hard: b.hard, soft: b.soft, usage: v.usage, usd: v.usd, truncated: !!v.truncated, retried: !!v.retried, sample: picks.slice(0, 3).map((p) => `${p.title} (${p.year}) — ${p.why}`) });
    }
    row.unique = merged.size;
    if (flag("verify")) {
      // what the server's own checks would let through: the type rule and the
      // seen list it checks by name, the rest by the facts
      const seen = new Set(VIEWER.seenTitles.map((t) => norm(t.title)));
      const kept = [...merged.values()].filter((p) => (mix <= 5 ? p.type === "movie" : mix >= 95 ? p.type === "show" : true) && !seen.has(norm(p.title)));
      row.verify = await verify(kept, mix, eraId, lenId);
    }
    report.moods.push(row);
    const ok = row.calls.filter((c) => !c.error);
    out(`\n"${vibe}" [${mix <= 5 ? "films" : mix >= 95 ? "series" : "mixed"}, era ${eraId}, length ${lenId}] — ${secs(wall)} wall clock, ${row.unique} different titles proposed`);
    for (const c of row.calls) {
      if (c.error) { out(`  ERROR ${c.error}`); continue; }
      const u = c.usage;
      out(`  ${secs(c.ms)} ${c.model}${c.retried ? " (asked again without thinking)" : ""}: ${c.picks} picks, ${c.hard.length} rule breaks, ${c.soft.length} soft | in ${u.in} (cached ${u.cachedIn}, written ${u.cacheWrite}), out ${u.out} (thinking ${u.reasoning}) | $${c.usd.toFixed(5)}`);
      for (const h of c.hard) out(`    BREAK ${h}`);
      for (const s of c.soft.slice(0, 3)) out(`    soft  ${s}`);
      for (const s of c.sample) out(`    · ${s}`);
    }
    if (!ok.length) out("  (every call failed)");
    if (row.verify) {
      const v = row.verify;
      out(`  facts: ${v.checked} looked up (${v.unknown} not found), ${v.fit} really fit, ${v.realBreaks.length} really break a rule (${v.leaks.length} past the server's checks), ${v.wrongClaims.length} wrong claims`);
      for (const l of v.leaks.slice(0, 4)) out(`    LEAK   ${l}`);
      for (const b of v.realBreaks.slice(0, 6)) out(`    REALLY ${b}`);
      for (const w of v.wrongClaims.slice(0, 6)) out(`    WRONG  ${w}`);
    }
  }

  // ---------- the subtitles ----------
  if (!flag("no-subs")) {
    out("\n=== Hebrew subtitles (glossary, then 2 batches with the scene as cached context) ===");
    const preps = SCENE.map((t) => T.prepare(t));
    const items = preps.map((p, i) => ({ id: i + 1, send: p.send })).filter((x) => x.send);
    const names = T.namesOf(items.map((x) => x.send));
    const sub = { names, glossary: null, batches: [] };
    let g = [];
    try {
      const r = await llm.ask({ ...T.glossaryPrompt(names, "en", "The Long Night (2026)"), cache: false, schema: T.GLOSSARY_SCHEMA, effort: SUB_EFFORT, maxTokens: 3000, quiet: true });
      g = T.glossaryOf(r.json, names);
      sub.glossary = { ms: r.ms, names: g, usd: r.usd, model: r.model };
      out(`glossary ${secs(r.ms)}: ${g.map((n) => `${n.name} = ${n.hebrew}`).join(", ") || "(none)"} | $${r.usd.toFixed(5)}`);
    } catch (e) { out(`glossary ERROR ${mask(e.message)}`); }
    const film = T.filmContext({ title: "The Long Night (2026)", names: g, items });
    out(`stable prefix: instructions ~${Math.round(T.SYSTEM("English").length / 3.6)} + film ~${Math.round(film.length / 3.6)} tokens`);
    const answers = {};
    for (const b of T.batches(items, { size: 12, chars: 2400 })) {
      try {
        const r = await llm.ask({ ...T.promptFor(b, "en", film), schema: T.LINES_SCHEMA, effort: SUB_EFFORT, maxTokens: 4000, ttl: "5m", timeoutMs: 90000, quiet: true });
        const got = T.parseReply(r.text);
        let okN = 0;
        for (const it of b.items) if (T.acceptable(got[String(it.id)], it.send)) { okN++; answers[it.id] = got[String(it.id)]; }
        sub.batches.push({ ms: r.ms, model: r.model, asked: b.items.length, ok: okN, usage: r.usage, usd: r.usd });
        out(`batch of ${b.items.length}: ${secs(r.ms)} ${r.model} via ${r.provider || "?"}, ${okN}/${b.items.length} acceptable Hebrew | in ${r.usage.in} (cached ${r.usage.cachedIn}, written ${r.usage.cacheWrite}), out ${r.usage.out} | $${r.usd.toFixed(5)}`);
      } catch (e) { out(`batch ERROR ${mask(e.message)}`); sub.batches.push({ error: mask(e.message) }); }
    }
    out("translation (for a Hebrew reader to judge):");
    for (const it of items) out(`  ${String(it.id).padStart(2)}  ${it.send.replace(/\n/g, " / ")}\n      ${(answers[it.id] ? T.finish(answers[it.id], preps[it.id - 1]) : "(missing)").replace(/\n/g, " / ")}`);
    report.subtitles = sub;
  }

  // ---------- totals ----------
  const all = report.moods.flatMap((m) => m.calls).filter((c) => !c.error);
  const failed = report.moods.flatMap((m) => m.calls).filter((c) => c.error).length;
  const walls = report.moods.map((m) => m.wallMs);
  const usd = sum(all, (c) => c.usd) + (report.subtitles ? sum(report.subtitles.batches, (b) => b.usd) + ((report.subtitles.glossary && report.subtitles.glossary.usd) || 0) : 0);
  const inTok = sum(all, (c) => c.usage.in);
  const cached = sum(all, (c) => c.usage.cachedIn);
  out("\n=== totals ===");
  out(`cut off at max_tokens: ${all.filter((c) => c.truncated).length}; asked again without thinking: ${all.filter((c) => c.retried).length}; different titles proposed per search: median ${pct(report.moods.map((m) => m.unique), 0.5)}`);
  out(`recommender: ${all.length} answers, ${failed} failed; wall clock per search median ${secs(pct(walls, 0.5))}, p90 ${secs(pct(walls, 0.9))}, max ${secs(Math.max(0, ...walls))} (2025 Flash: 4.4 s)`);
  out(`rule breaks: ${sum(all, (c) => c.hard.length)} hard in ${all.filter((c) => c.hard.length).length} answers; ${sum(all, (c) => c.soft.length)} soft`);
  out(`tokens: ${inTok} in, of which ${cached} cached (${inTok ? Math.round((cached / inTok) * 100) : 0}%); ${sum(all, (c) => c.usage.out)} out (${sum(all, (c) => c.usage.reasoning)} thinking)`);
  out(`answered by: ${[...new Set(all.map((c) => c.model))].join(", ")}`);
  if (flag("verify")) {
    const vs = report.moods.map((m) => m.verify).filter(Boolean);
    out(`facts (Cinemeta): ${sum(vs, (v) => v.checked)} distinct proposals checked, ${sum(vs, (v) => v.realBreaks.length)} really break a rule (${sum(vs, (v) => v.leaks.length)} would pass the server's checks), ${sum(vs, (v) => v.wrongClaims.length)} wrong claims; titles that really fit per search: median ${pct(vs.map((v) => v.fit), 0.5)}, min ${Math.min(...vs.map((v) => v.fit))}`);
  }
  out(`cost of this run: $${usd.toFixed(4)}  (per search ≈ $${(sum(all, (c) => c.usd) / Math.max(1, report.moods.length)).toFixed(5)})`);
  const jsonOut = arg("json", null);
  if (jsonOut) { fs.writeFileSync(jsonOut, mask(JSON.stringify(report, null, 1))); out(`report written to ${jsonOut}`); }
})().catch((e) => { out(`eval failed: ${mask(e && e.stack || e)}`); process.exitCode = 1; });
