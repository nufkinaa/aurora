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

// Returns { movies: Set<idOrImdbId>, episodes: Map<showKey, Set<episodeKey>> }.
//
// A Set, not a counter: the same episode watched from two torrents is two progress
// keys and one episode.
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
      if (meta.season && meta.episode) {
        addEpisode(`${meta.season}:${meta.episode}`, meta.imdbId);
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
      addEpisode(key, item.showId, show && show.imdbId);
      if (item.season && item.episode) {
        addEpisode(`${item.season}:${item.episode}`, item.showId, show && show.imdbId);
      }
    } else if (item.type !== "show") {
      addMovie(item.id, item.imdbId);
    }
    // Progress recorded against a show id itself names no episode, so there is
    // nothing countable in it — better ignored than guessed at.
  }
  for (const [key, row] of Object.entries(titles)) {
    if (!row || !row.finished) continue;
    const [imdbId, season, episode] = key.split(":");
    if (episode) addEpisode(`${season}:${episode}`, imdbId);
    else addMovie(imdbId);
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
    const total = totalEpisodes(item);
    if (!total) return false;
    return seen.size >= total;
  }
  return (
    (!!item.id && watched.movies.has(item.id)) ||
    (!!item.imdbId && watched.movies.has(item.imdbId))
  );
};

module.exports = { watchedIndex, makeIsSeen, watchedEpisodesFor };
