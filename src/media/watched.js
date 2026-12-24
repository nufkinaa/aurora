// Turning watch history back into "have I seen this title?". Progress is keyed by
// whatever was PLAYED, and none of these is the id a catalogue entry carries:
//
//   <libraryId>                      a scanner item (movie, show or episode)
//   torrent|<infoHash>|<fileIdx>     a torrent, resolved through streamItems,
//                                    the only record of which title it was
//   stream|<imdbId>                  a film ticked off without a local copy
//   stream|<imdbId>|<season>|<ep>    one episode of a show, same
const discover = require("./discover");
const scanner = require("./scanner");

const episodeKey = (ep) => (ep.season != null && ep.episode != null ? `${ep.season}:${ep.episode}` : ep.id);

// Returns { movies: Set<idOrImdbId>, episodes: Map<showKey, Set<episodeKey>> }.
//
// A Set, not a counter: the same episode watched from two torrents is two progress
// keys and one episode. For the same reason one episode has ONE key, "season:episode"
// (a library file with no number: its own id), wherever it was played from.
// `titles`: the history by title ("tt1", "tt1:2:3": profiles.stateOf), which alone still
// says what a library file was that is no longer there.
const watchedIndex = ({ progress = {}, streamItems = {}, titles = {} } = {}) => {
  const movies = new Set();
  const episodes = new Map();

  const addMovie = (...keys) => {
    for (const k of keys) if (k) movies.add(k);
  };
  const addEpisode = (episodeKey, ...showKeys) => {
    for (const k of showKeys) {
      if (!k) continue;
      if (!episodes.has(k)) episodes.set(k, new Set());
      episodes.get(k).add(episodeKey);
    }
  };

  for (const [key, prog] of Object.entries(progress)) {
    if (!prog || !prog.finished) continue;

    if (key.startsWith("torrent|")) {
      const meta = streamItems[key];
      if (!meta || !meta.imdbId) continue;
      // (season 0, the specials, is a season: the same rule as identity.titleKeyFor)
      if (meta.season != null && meta.season !== "" && meta.episode != null) {
        addEpisode(`${Number(meta.season)}:${Number(meta.episode)}`, meta.imdbId);
      } else {
        addMovie(meta.imdbId);
      }
      continue;
    }

    if (key.startsWith("stream|")) {
      const [, imdbId, season, episode] = key.split("|");
      if (!imdbId) continue;
      if (season && episode) addEpisode(`${season}:${episode}`, imdbId);
      else addMovie(imdbId);
      continue;
    }

    const item = scanner.findById(key);
    if (!item) continue;
    if (item.showId) {
      const show = scanner.findById(item.showId);
      // Keyed by the library id AND the show's IMDb id, because the thing being
      // filtered might have arrived from either side.
      addEpisode(episodeKey(item), item.showId, show && show.imdbId);
    } else if (item.type !== "show") {
      addMovie(item.id, item.imdbId);
    }
    // Progress recorded against a show id itself names no episode, so there is
    // nothing countable in it — better ignored than guessed at.
  }
  for (const key in titles) {
    if (!titles[key] || !titles[key].finished) continue;
    const cut = key.indexOf(":");
    if (cut < 0) addMovie(key);
    else addEpisode(key.slice(cut + 1), key.slice(0, cut));
  }

  return { movies, episodes };
};

// Every episode key we hold for a show, under either of its ids.
const watchedEpisodesFor = (watched, item) =>
  new Set([
    ...(item.id ? watched.episodes.get(item.id) || [] : []),
    ...(item.imdbId ? watched.episodes.get(item.imdbId) || [] : []),
  ]);

// How many episodes the show has in total. Streamable ones know it only once someone
// has opened their detail page and warmed meta(); 0 reads as "don't know" below.
const totalEpisodes = (item) => {
  if (item.episodeCount) return item.episodeCount;
  if (!item.imdbId) return 0;
  const meta = discover.metaCached("series", item.imdbId);
  return (meta && meta.episodeCount) || 0;
};

// Is the profile done with this title? Movies: watched to the end. Shows: every episode watched.
//
// Fails OPEN on purpose: without an episode count the answer is "not finished".
// Hiding a show you are halfway through is much worse than offering one you
// completed.
const makeIsSeen = (watched) => (item) => {
  if (item.type === "show") {
    const seen = watchedEpisodesFor(watched, item);
    if (!seen.size) return false;
    // A show on disk: each of ITS episodes. A season watched elsewhere is not the one here.
    const here = (item.seasons || []).flatMap((s) => s.episodes || []);
    if (here.length) return here.every((ep) => seen.has(episodeKey(ep)));
    const total = totalEpisodes(item);
    if (!total) return false;
    // (the catalogue's total leaves the specials out)
    return [...seen].filter((k) => !k.startsWith("0:")).length >= total;
  }
  return (
    (!!item.id && watched.movies.has(item.id)) ||
    (!!item.imdbId && watched.movies.has(item.imdbId))
  );
};

module.exports = { watchedIndex, makeIsSeen, watchedEpisodesFor };
