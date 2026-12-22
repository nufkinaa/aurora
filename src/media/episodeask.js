// "breaking bad s2e5", "2x05", "season 2 episode 5", "fargo season 2",
// "שובר שורות עונה 2 פרק 5": the show's name, and which episode of it.
//
// ask(text) → { title, season, episode } or null when no episode is named.
// The long forms are spoken.js's (a microphone hears the same sentences);
// the short ones are written out as the long ones first.
"use strict";
const { normalize } = require("./spoken");

const HINT = /\bs\s?\d{1,2}(?!\d)|\b\d{1,2}\s?x\s?\d{1,3}\b|\b(?:season|episode|ep)\b|עונה|עונת|פרק/i;

const ask = (text) => {
  const said = String(text || "");
  if (!HINT.test(said)) return null;
  const long = said
    .replace(/\bs\s?(\d{1,2})[\s.,:-]*(?:episode|ep|e)\.?\s*(\d{1,3})\b/gi, " season $1 episode $2 ")
    .replace(/\b(\d{1,2})\s?x\s?(\d{1,3})\b/gi, " season $1 episode $2 ")
    .replace(/\bs(\d{1,2})\b/gi, " season $1 ");
  const n = normalize(long);
  if (!n.q || (n.season == null && n.episode == null)) return null;
  const words = n.candidates.find((c) => c.via === "words"); // ("one tree hill" as it was typed, not "1 tree hill")
  return { title: words && !said.toLowerCase().includes(n.q.toLowerCase()) ? words.q : n.q, season: n.season, episode: n.episode };
};

module.exports = { ask };
