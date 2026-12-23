// Under the picture: who recommended it, which film of a series it is, who is
// in it, and what is like it.
import { el, icons, artUrl, openDialog } from "../ui.js";
import { api } from "../api.js";
import { state } from "../state.js";
import { navigate } from "../router.js";
import { shelfRow } from "../components.js";
import { attachRowArrows } from "../rowArrows.js";
import { entryHref } from "../franchise.js";
import { recNote } from "../recommend.js";
import { asItem } from "./data.js";

// "Second of three. Before this: Before Sunrise"
const ORDER = ["First", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth", "Ninth", "Tenth"];
const COUNT = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const seriesWords = (at, total, before, after) => {
  const place = total <= 10 ? `${ORDER[at - 1]} of ${COUNT[total]}` : `Number ${at} of ${total}`;
  const next = before ? `Before this: ${before}` : after ? `After this: ${after}` : "";
  return [place, next].filter(Boolean).join(". ");
};
const note = (text, attrs, go) => el("div", { class: "note" }, el("button", { type: "button", class: "note-go focusable", ...attrs, onclick: go },
  el("span", { class: "note-icon", "aria-hidden": "true", html: icons.film }), el("span", { class: "note-words", dir: "auto" }, text), el("span", { class: "note-icon end", "aria-hidden": "true", html: icons.chevronRight })));

// The curated order when there is one, else the films the catalogue files together.
export const seriesNote = async (t) => {
  if (!t.imdbId) return null;
  const who = state.profile ? state.profile.id : null;
  const tmdbId = t.meta && t.meta.tmdbId;
  // (a show's is known by the id alone: openTitle has asked for it already, in the same words)
  const { franchise: f } = await api.franchiseFor(t.imdbId, t.isShow ? { type: "series", profileId: who } : { type: "movie", tmdbId, profileId: who });
  if (f) {
    // (one that is optional in the series has no number: "Part of the Test Saga")
    const main = f.position ? ((await api.franchise(f.id, { profileId: who })).entries || []).filter((e) => e.position) : [];
    const i = main.findIndex((e) => e.imdbId === t.imdbId);
    const text = f.position ? seriesWords(f.position, f.total, i > 0 ? main[i - 1].title : null, i >= 0 && main[i + 1] && main[i + 1].title) : f.line;
    return note(text, { "data-ui": "detail.franchise", title: f.name }, () => navigate(`#/franchise/${encodeURIComponent(f.id)}`));
  }
  if (t.isShow) return null;
  const { collection } = await api.discoverCollection("movie", t.imdbId, tmdbId);
  const films = ((collection && collection.items) || []).filter((x) => x.imdbId && x.year).sort((a, b) => a.year - b.year);
  const i = films.findIndex((x) => x.imdbId === t.imdbId);
  if (i < 0 || films.length < 2) return null;
  const open = () => {
    const d = openDialog({ title: collection.name.replace(/\s*Collection$/i, ""), size: "s", body: films.map((x) =>
      el("button", { type: "button", class: "line focusable", "aria-current": x.imdbId === t.imdbId ? "true" : null, "data-ui": "detail.franchise", onclick: () => { d.close(); if (x.imdbId !== t.imdbId) navigate(entryHref(x)); } },
        el("b", { dir: "auto" }, x.title), el("span", { class: "val" }, x.imdbId === t.imdbId ? "This one" : String(x.year)))) });
  };
  return note(seriesWords(i + 1, films.length, i > 0 ? films[i - 1].title : null, films[i + 1] && films[i + 1].title), { "data-ui": "detail.franchise", title: collection.name }, open);
};
export const fromThem = (t) => recNote(asItem(t));

// ----- who is in it -----
const initials = (name) => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("");
const face = (t, p, role) => {
  const pic = el("span", { class: "actor-pic", "aria-hidden": "true" }, initials(p.name));
  if (p.photo) pic.append(el("img", { src: artUrl(p.photo, 104), alt: "", loading: "lazy", decoding: "async", onerror: (e) => e.target.remove() }));
  return el("button", { type: "button", class: "actor focusable", "aria-haspopup": "dialog", "data-ui": "detail.xray",
    onclick: () => import("../personSheet.js").then((m) => m.openPerson({ id: p.id || null, name: p.name, role: role || null, photo: p.photo || null, of: t.imdbId, type: t.isShow ? "series" : "movie" })) },
  pic, el("b", { dir: "auto" }, p.name), el("small", { dir: "auto" }, role || "\u00a0"));
};
const rowOf = (title, kids) => {
  const scroller = el("div", { class: "row-scroller" }, kids);
  const row = el("section", { class: "row people" }, el("h2", { class: "row-title" }, title), scroller);
  attachRowArrows(row, scroller);
  return row;
};
export const castRow = (t) => {
  if (!t.imdbId) return null;
  const host = rowOf("Cast", Array.from({ length: 9 }, () => el("div", { class: "actor", "aria-hidden": "true" }, el("span", { class: "actor-pic skeleton" }), el("b", {}, "\u00a0"), el("small", {}, "\u00a0"))));
  const type = t.isShow ? "series" : "movie";
  api.xray({ type, imdbId: t.imdbId, keys: [t.lib && t.lib.id].filter(Boolean) }).then((x) => {
    // (whoever made it comes first: a film's director, a show's maker)
    const makers = (x.crew || []).filter((c) => /^(director|creator)$/i.test(c.job || ""));
    const seen = new Set();
    const list = [...makers.map((c) => [c, c.job]), ...(x.cast || []).map((c) => [c, c.role])].filter(([c]) => c.name && !seen.has(c.name) && seen.add(c.name)).slice(0, 24);
    if (!list.length) return host.remove();
    host.querySelector(".row-scroller").replaceChildren(...list.map(([c, role]) => face(t, c, role)));
  }).catch(() => host.remove());
  return host;
};

export const similarRow = (t) => {
  const host = el("div");
  if (t.imdbId) api.discoverSimilar(t.isShow ? "series" : "movie", t.imdbId, t.meta && t.meta.tmdbId, state.profile ? state.profile.id : null).then(({ items }) => {
    const row = shelfRow("More like this", (items || []).filter((m) => m.imdbId && m.poster && m.imdbId !== t.imdbId).map((m) => ({ ...m, source: "stream", cover: m.poster })));
    if (row) host.append(row);
  }).catch(() => {});
  return host;
};
