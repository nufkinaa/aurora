// Preloaded (node -r, after the fence) into a private instance by the "Let
// Aurora pick" tests and by a hand-run test server: the model is a stub, so
// the whole flow runs with no key and costs nothing. Nothing else changes.
//
//   UI_GROUP_AI_STUB=1   turns it on (the instance's env, ui-test-server opts.env)
//
// The stub reads the list it is given like the model would and answers by its
// numbers: a made-up number first (which the server must drop), then the
// first candidates that suit a vibe someone said, each reason naming people by
// their tokens (the server puts the names in). Every call is written to
// data/group-ai-calls.json, so a test can read what was sent.
"use strict";
const fs = require("fs");
const path = require("path");

if (process.env.UI_GROUP_AI_STUB === "1") {
  const ai = require(path.join(process.env.UI_CODE, "src", "media", "groupai.js"));
  const log = path.join(process.cwd(), "data", "group-ai-calls.json");
  ai._setAsk(async (req) => {
    let calls = [];
    try { calls = JSON.parse(fs.readFileSync(log, "utf8")); } catch {}
    calls.push({ stable: req.stable, variable: req.variable, effort: req.effort, maxTokens: req.maxTokens, tag: req.tag, hasSchema: !!(req.schema && req.schema.schema) });
    try { fs.writeFileSync(log, JSON.stringify(calls)); } catch {}
    await new Promise((r) => setTimeout(r, 700)); // a visible "thinking" moment
    const v = String(req.variable);
    const ids = [...v.matchAll(/^(c\d+) \|/gm)].map((m) => m[1]);
    const people = [...v.matchAll(/^(P\d+): ([^.]*)\./gm)].map((m) => ({ tok: m[1], vibe: m[2] }));
    const a = people[0] ? people[0].tok : "P1";
    const b = people[1] ? people[1].tok : a;
    const lines = [
      `${a} gets the ${(people[0] && people[0].vibe !== "anything" ? people[0].vibe : "easy fun").toLowerCase()}, ${b} gets a story worth following`,
      `Sharp and quick: right for ${a} and ${b} tonight`,
      `The safe middle ground — ${b} will like the pace, ${a} the warmth`,
    ];
    // (the shape lib/llm.js answers with: the words, and the JSON read from them)
    const json = {
      picks: [
        { id: "c99", for: [a], why: "A title the list does not have" },
        ...ids.slice(0, 3).map((id, i) => ({ id, for: [a, b], why: lines[i] })),
      ],
    };
    return { text: JSON.stringify(json), json, usage: {}, usd: 0, ms: 700, model: "stub", finish: "stop", refused: false, truncated: false };
  });
}
