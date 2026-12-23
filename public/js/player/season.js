// The show this episode belongs to: its episodes, for the panel, and the real name of one the
// file only calls "Episode 5".
import { el, icons, fmtDuration } from "../ui.js";
import { api } from "../api.js";
import { progressFor } from "../state.js";

const bare = (title) => !title || /^Episode \d+$/.test(title);

export const addSeason = (player) => {
  const { item, isEpisode, localEpisode } = player;
  // asked once; a miss may be asked again
  let showP = null;
  player.show = () => showP || (showP = api.item(item.showId).catch((e) => { showP = null; throw e; }));
  let namesP = null;
  const names = () => namesP || (namesP = player.show()
    .then((show) => (show.imdbId || item.imdbId ? api.discoverMeta("series", show.imdbId || item.imdbId) : null))
    .then((meta) => new Map(((meta && meta.seasons) || []).flatMap((s) => s.episodes || []).map((e) => [`${e.season}x${e.episode}`, e.title])))
    .catch(() => { namesP = null; return new Map(); }));

  // (called once the picture is up: nothing of this may slow a start)
  player.learnName = async () => {
    if (!isEpisode || item._offline || !bare(item.title)) return;
    const real = (await names()).get(`${item.season}x${item.episode}`);
    if (player.exited || bare(real)) return;
    item.title = real;
    player.paintTitle();
    if (player.paintSession) player.paintSession();
  };

  if (!isEpisode || localEpisode) return;
  let show = null;
  let known = new Map();
  let failed = false;
  let season = item.season;
  // Several files of one episode are one line: the one that plays, else the one that was chosen.
  const oneEach = (list) => {
    const by = new Map();
    const better = (e) => e.id === item.id || (show.chosenVersions || []).includes(e.id);
    for (const e of list) { const k = e.episode ?? e.id; if (!by.has(k) || (better(e) && by.get(k).id !== item.id)) by.set(k, e); }
    return [...by.values()];
  };
  const episode = (e) => {
    const here = e.id === item.id || (e.season === item.season && e.episode === item.episode); // (another file of the same one)
    const p = here ? { position: player.effTime(), duration: player.totalDuration() } : progressFor(e.id);
    const share = p && p.duration ? Math.min(1, p.position / p.duration) : 0;
    const title = bare(e.title) ? known.get(`${e.season}x${e.episode}`) : e.title;
    return el("button", {
      type: "button", "data-ui": "player.episodes.pick", "data-key": e.id, "data-here": here ? "1" : null, "aria-current": here ? "true" : null,
      class: "epi focusable",
      onclick: () => { player.closePanel(); if (!here) player.goNext(e); },
    },
    el("span", { class: "epi-still" },
      el("img", { src: `/img/still/${encodeURIComponent(e.id)}`, alt: "", loading: "lazy", decoding: "async", onerror: (x) => x.target.remove() }),
      share > 0.02 && share < 0.95 ? el("i", { class: "epi-at" }, el("i", { style: { transform: `translateX(${share * 100 - 100}%)` } }, el("i", { style: { transform: `translateX(${100 - share * 100}%)` } }))) : null),
    el("span", { class: "epi-words" },
      el("b", { dir: "auto" }, title || `Episode ${e.episode}`),
      el("small", {}, here ? "You are watching this one" : title ? `Episode ${e.episode}` : fmtDuration(e.duration))),
    !here && p && (p.finished || share >= 0.95) ? el("span", { class: "epi-seen", role: "img", "aria-label": "Watched", html: icons.check }) : null);
  };
  player.panels.episodes = {
    label: "Episodes",
    start: () => {
      season = item.season;
      failed = false;
      if (show) return;
      player.show().then((s) => { show = s; }).catch(() => { failed = true; }).then(() => {
        if (!player.panelOpen("episodes")) return;
        player.paintPanel();
        const node = player.overlay.querySelector(".player-panel.at-episodes");
        const at = node && node.querySelector("[data-here]");
        if (at) { at.focus({ preventScroll: true }); node.scrollTop = at.offsetTop - node.clientHeight / 2 + at.offsetHeight / 2; }
        names().then((m) => { known = m; if (m.size && player.panelOpen("episodes")) player.paintPanel(); });
      });
    },
    build: () => {
      if (!show) return el("p", { class: "panel-said" }, failed ? "Aurora didn't answer. Try again in a moment" : "Looking…");
      const seasons = (show.seasons || []).filter((s) => (s.episodes || []).length);
      const now = seasons.find((s) => (s.number != null ? s.number : s.episodes[0].season) === season) || seasons[0];
      const numberOf = (s) => (s.number != null ? s.number : s.episodes[0].season);
      return [
        el("div", { class: "words season-row", role: "tablist", "aria-label": "Season" }, seasons.map((s) =>
          el("button", { type: "button", role: "tab", "data-ui": "player.episodes.season", "data-key": `s${numberOf(s)}`, class: "focusable", "aria-selected": String(s === now), onclick: () => { season = numberOf(s); player.paintPanel(); } },
            numberOf(s) ? `Season ${numberOf(s)}` : "Specials"))),
        el("div", {}, now ? oneEach(now.episodes).map(episode) : null),
      ];
    },
  };
};
