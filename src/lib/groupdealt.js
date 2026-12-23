// What this household has already been dealt in Pick together. Every card a deck
// shows is remembered here for every person in the room, and a later deck for any of
// them never deals it again. Only which titles, for whom and when; nothing about who
// said what.
//
// A title is remembered by every name it goes by, its card key ("lib:<id>", or the
// IMDb id for a catalogue one) and its IMDb id: a film dealt from the catalogue is
// not dealt again from the library after it was downloaded.
//
// data/group-dealt.json: { v: 1, people: { <profileId>: { <key>: <dealt at ms> } } }
// At most MAX_PER_PERSON names a person; the oldest go first.
"use strict";
const path = require("path");
const config = require("../config");
const { JsonStore } = require("./jsonstore");

const MAX_PER_PERSON = 8000;

let store = null;
const db = () => {
  if (!store) {
    store = new JsonStore(path.join(config.DATA_DIR, "group-dealt.json"), () => ({ v: 1, people: {} }), { kind: "state" });
    if (!store.data.people || typeof store.data.people !== "object" || Array.isArray(store.data.people)) store.data.people = {};
  }
  return store;
};

const namesOf = (card) => {
  const out = [];
  if (!card) return out;
  if (card.key) out.push(String(card.key));
  if (card.imdbId && card.imdbId !== card.key) out.push(String(card.imdbId));
  if (card.id && `lib:${card.id}` !== card.key) out.push(`lib:${card.id}`);
  return out;
};

// Every name any of these people has been dealt.
const dealtFor = (profileIds = []) => {
  const out = new Set();
  const people = db().data.people;
  for (const pid of profileIds) {
    const had = people[pid];
    if (!had) continue;
    for (const k of Object.keys(had)) out.add(k);
  }
  return out;
};

// These cards were dealt to these people now.
const remember = (profileIds = [], cards = [], at = Date.now()) => {
  const s = db();
  const names = [];
  for (const c of cards) names.push(...namesOf(c));
  if (!names.length || !profileIds.length) return 0;
  for (const pid of profileIds) {
    if (!pid) continue;
    const had = s.data.people[pid] || (s.data.people[pid] = {});
    for (const k of names) had[k] = at;
    const keys = Object.keys(had);
    if (keys.length > MAX_PER_PERSON) {
      keys.sort((a, b) => had[a] - had[b]);
      for (const k of keys.slice(0, keys.length - MAX_PER_PERSON)) delete had[k];
    }
  }
  s.save();
  return names.length;
};

// The person is gone (profiles.js remove).
const forget = (profileId) => {
  const s = db();
  if (s.data.people[profileId]) { delete s.data.people[profileId]; s.save(); }
};

module.exports = { dealtFor, remember, forget, namesOf, _internals: { db } };
