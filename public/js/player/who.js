// "Who is this?": asked while the film is paused. The people of this episode or film, with
// their faces and who they play.
import { el, artUrl, initials } from "../ui.js";
import { api } from "../api.js";
import { track } from "../usage.js";
import { heading } from "./panels.js";

export const addWho = (player) => {
  const { item, isEpisode } = player;
  let people = null; // null: still asking
  const ask = async () => {
    const show = isEpisode || !!(item.season && item.episode);
    // (a saved copy carries its own)
    if (item._offline) return (item.xray && item.xray.data) || null;
    let id = item.imdbId;
    if (isEpisode) id = (await player.show().catch(() => null) || {}).imdbId || id;
    if (!id) id = ((await api.imdbFor(show ? "show" : "movie", show ? item.showTitle || item.title : item.title, item.year)) || {}).imdbId;
    return id ? api.xray({ type: show ? "series" : "movie", imdbId: id, season: item.season, episode: item.episode, keys: [item.id, item.showId].filter(Boolean) }) : null;
  };
  let asked = null;
  player.panels.who = {
    label: "Who is this?",
    start: () => {
      track("feat", { f: "xray_player" });
      asked = asked || ask().then((x) => {
        const seen = new Set();
        people = [...((x && x.episode && x.episode.guests) || []), ...((x && x.cast) || [])]
          .filter((p) => p && p.name && !seen.has(p.name) && seen.add(p.name)).slice(0, 24);
      }).catch(() => { people = []; asked = null; }).then(() => player.paintPanel());
    },
    build: () => [
      heading("Who is this?"),
      people === null ? el("p", { class: "panel-said" }, "Looking…")
        : !people.length ? el("p", { class: "panel-said" }, "Aurora doesn't know who plays in this one")
          : el("ul", { class: "who-list" }, people.map((p) => el("li", {},
            el("span", { class: "who-face", "aria-hidden": "true" }, initials(p.name), p.photo ? el("img", { src: artUrl(p.photo, 160), alt: "", loading: "lazy", decoding: "async", onerror: (e) => e.target.remove() }) : null),
            el("b", { dir: "auto" }, p.name), p.role ? el("small", { dir: "auto" }, p.role) : null))),
    ],
  };
};
