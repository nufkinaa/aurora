// What a copy is, said the same way everywhere: how sharp, which picture and
// sound formats (Dolby Vision, HDR10+, Dolby Atmos, DTS:X...), and whether a
// title is on the server at all. Every file carries `formats`
// (src/media/formats.js): one from the net off its name, one that is here as it was measured.
import { el, icons, resBadge } from "./ui.js";
import { state } from "./state.js";

export const sharpOf = (c) => {
  if (c.quality) return c.quality === "2160p" ? "4K" : c.quality;
  const r = resBadge(c);
  return r === "HD" ? "1080p" : r;
};

export const formatsOf = (c) => c.formats || [];

// The tags: how sharp in white, the picture's in gold, the sound's in violet. Words, never a logo.
const isPicture = (f) => /vision|hdr|hlg/i.test(f);
const tag = (words, kind) => el("span", { class: `tag ${kind}` }, words);
export const tagsOf = (c, { sharp = true } = {}) => [
  sharp && sharpOf(c) ? tag(sharpOf(c), "sharp") : null,
  ...formatsOf(c).map((f) => tag(f, isPicture(f) ? "pic" : "snd")),
].filter(Boolean);
export const tagRow = (c, opts) => { const l = tagsOf(c, opts); return l.length ? el("span", { class: "tags" }, l) : null; };

// Is it on the server? Lists say so themselves; one that came from elsewhere is looked up in the library.
const OWN = /^[0-9a-f]{12}$/; // (the server's own ids)
let known = { of: null, ids: new Set() };
const inLibrary = (imdbId) => {
  const { library } = state;
  if (library !== known.of) known = { of: library, ids: new Set(library ? [...(library.movies || []), ...(library.shows || [])].map((x) => x.imdbId).filter(Boolean) : []) };
  return known.ids.has(imdbId);
};
export const isHere = (item) => !!item && !!(item.inLibrary || item.ready || (item.source !== "stream" && OWN.test(item.showId || item.id || "")) || (item.imdbId && inLibrary(item.imdbId)));
export const HERE = "On the server";
export const NOT_HERE = "Not on the server yet";
// (in a line of facts: here, with what it is; or not yet)
export const hereFacts = (item) => (isHere(item) ? [hereMark(), tagRow(item)].filter(Boolean) : [el("span", {}, NOT_HERE)]);
export const hereMark = (words = HERE) => el("span", { class: "here" }, el("i", { "aria-hidden": "true", html: icons.play }), words);
