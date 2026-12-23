// Somebody from a film: their photo, two lines, and what they made, what is
// here first. It opens over whatever is open (a title, Search, a paused film)
// and Back or Escape closes only it. A press on a poster opens the title; over
// a film, where that would end the film, it opens the title's menu instead.
import { el, artUrl, openDialog, emptyState } from "./ui.js";
import { api } from "./api.js";
import { state } from "./state.js";
import { navigate } from "./router.js";
import { openAgain } from "./place.js";
import { track } from "./usage.js";
import { card } from "./components.js";
import { placeholders } from "./grid.js";
import { openCardMenu, warmMyList } from "./cardmenu.js";

const KNOWN = { Acting: "Actor", Directing: "Director", Writing: "Writer", Production: "Producer", Sound: "Composer", Camera: "Cinematographer", Editing: "Editor", Creator: "Creator" };
const DID = { directing: "Director", creating: "Creator", writing: "Writer", producing: "Producer", music: "Composer", camera: "Camera", editing: "Editor" };
const year = (iso) => (/^\d{4}/.test(iso || "") ? iso.slice(0, 4) : null);
const asItem = (c) => ({
  id: c.inLibrary || `disc:${c.imdbId}`, inLibrary: c.inLibrary || null, source: c.inLibrary ? "downloaded" : "stream",
  imdbId: c.imdbId, type: c.type === "show" ? "show" : "movie", title: c.title, year: c.year, cover: c.poster, poster: c.poster, genres: c.genres || [], rating: c.rating || null,
  did: [c.year, (c.dept === "acting" && c.role) || DID[c.dept]].filter(Boolean).join(" \u00b7 "),
});
let open = null; // one at a time

// who: { id?, name, role?, photo?, of?: the title's IMDb id, type?: "movie"|"series" }
// `down`: how far down their films it was (Back from one of them comes here again)
export const openPerson = (who, { inPlayer = false, down = 0 } = {}) => {
  if (!who || !who.name) return;
  if (open) open.close();
  track("feat", { f: inPlayer ? "person_player" : "person" });
  warmMyList();
  const id = who.id || `name:${who.name}`;
  let timer = 0;

  const face = el("div", { class: "person-face", "aria-hidden": "true" }, el("span", {}, who.name[0]));
  const photo = (src) => {
    if (!src || face.querySelector("img")) return;
    const img = el("img", { src: artUrl(src, 200), alt: "", decoding: "async" });
    img.onerror = () => img.remove(); // (the letter stays)
    face.append(img);
  };
  const story = el("button", { type: "button", class: "person-story focusable", "data-ui": "person.story", "aria-expanded": "false", onclick: () => story.setAttribute("aria-expanded", String(story.classList.toggle("open"))) });
  const films = el("div", { class: "grid" }, ...placeholders(10));
  const dlg = openDialog({
    title: who.name, sub: who.role || "\u00a0", label: who.name, size: "l", cls: "person", wrapCls: "person-wrap", closeUi: "person.close", body: [story, films], // data-ui
    onClose: () => { clearTimeout(timer); window.removeEventListener("hashchange", away); if (open === dlg) open = null; },
  });
  open = dlg;
  dlg.head.prepend(face);
  photo(who.photo);
  const away = () => dlg.close(); // (its menu led to another page)
  window.addEventListener("hashchange", away);
  films.addEventListener("click", (e) => {
    const node = e.target.closest(".card");
    if (!node || !node._item) return;
    if (!inPlayer) { // the card opens its title
      const y = dlg.body.scrollTop;
      openAgain(() => openPerson(who, { down: y }));
      return dlg.close();
    }
    e.stopPropagation();
    openCardMenu(node, node._item, { card: true }, { keys: e.detail === 0 });
  }, true);

  const shown = new Set();
  const add = (credits) => {
    const fresh = credits.filter((c) => c.imdbId && !shown.has(c.imdbId));
    for (const c of fresh) shown.add(c.imdbId);
    const sorted = [...fresh.filter((c) => c.inLibrary), ...fresh.filter((c) => !c.inLibrary)];
    return sorted.map((c, i) => card(asItem(c), { words: (x) => x.did, eager: i < 10 }));
  };
  const say = (node) => films.replaceChildren(node);
  const load = async (again = false) => {
    let d;
    try {
      d = await api.person(id, { of: who.of, type: who.type, profile: state.profile && state.profile.id });
    } catch (err) {
      if (open !== dlg || again) return;
      story.hidden = true;
      const unknown = err && !err.net && (err.status === 404 || err.status === 503);
      const find = { label: "Search the name", ui: "person.search", onclick: () => { dlg.close(); navigate(`#/search/${encodeURIComponent(who.name)}`); } };
      return say(emptyState({
        title: unknown ? "Nothing more is known here" : "Can't reach Aurora",
        text: unknown ? null : "Check your connection, or give it a moment.",
        action: unknown ? (inPlayer ? null : find) : { label: "Try again", ui: "person.retry", onclick: () => { films.replaceChildren(...placeholders(10)); load(); } },
      }));
    }
    if (open !== dlg) return;
    if (again) films.append(...add(d.credits)); // (what was still being looked up comes after the rest: nothing moves)
    else {
      photo(d.photos[0] && d.photos[0].url);
      const life = year(d.born) && (year(d.died) ? `${year(d.born)} to ${year(d.died)}` : `born ${year(d.born)}`);
      dlg.head.querySelector(".modal-title").textContent = d.name;
      dlg.head.querySelector(".modal-sub").textContent = [who.role || KNOWN[d.knownFor], life].filter(Boolean).join(" \u00b7 ") || "\u00a0";
      story.textContent = d.bio || "";
      story.hidden = !d.bio;
      films.replaceChildren(...add(d.credits));
      if (down) dlg.body.scrollTop = down;
      if (!d.credits.length && !d.partial) say(emptyState({ compact: true, text: d.kids ? "Nothing of theirs is for you yet." : "No movies or shows are known." }));
    }
    if (d.partial && !again) timer = setTimeout(() => load(true), 2600);
  };
  load();
  return dlg;
};
