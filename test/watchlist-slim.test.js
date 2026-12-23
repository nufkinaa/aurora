// GET /api/profiles/:id/watchlist as the TV and the phone ask it: `?slim=1` is the same list as cards, with
// only which episodes of a show there are, and `?has=…&imdb=…` says of one title whether it is on it.
// Without either it stays what the website and older apps read.
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const home = require("./support/home");

let base, profiles, scanner;
const ask = async (q = "") => (await fetch(`${base}/api/profiles/ann/watchlist${q}`)).json();

before(async () => {
  const H = home();
  profiles = H.S("profiles");
  profiles._internals.store.data.profiles.push({ id: "ann", name: "ann", color: "#888", avatar: "x" });
  scanner = H.S("media/scanner");
  const file = (id) => ({ id, videoUrl: `/stream/video/${id}`, hlsUrl: `/stream/hls/${id}`, downloadUrl: `/d/${id}`, transcodeBase: `/t/${id}`, video: { codec: "hevc" }, audio: { codec: "eac3" }, audioTracks: [], subtitles: [{ label: "English", url: `/s/${id}` }] });
  const show = {
    id: "show1", type: "show", title: "A Show", synopsis: "s", certificate: "TV-14", cover: "/img/a",
    seasons: [1, 2].map((number) => ({ number, episodes: [1, 2, 3].map((episode) => ({ season: number, episode, title: "t", fileName: "f", ...file(`e${number}${episode}`) })) })),
  };
  const film = { ...file("film1"), type: "movie", title: "A Film", synopsis: "s", files: [], extras: [], cover: "/img/b" };
  scanner.findById = (id) => [show, film].find((i) => i.id === id) || null;
  profiles.toggleWatchlist("ann", "show1", true);
  profiles.toggleWatchlist("ann", "film1", true);
  profiles.toggleWatchlist("ann", { stream: true, imdbId: "tt0000009", type: "movie", title: "Elsewhere" }, true);
  base = await H.listen("routes/profiles");
});

test("the same titles in the same order, without what no card shows", async () => {
  const full = (await ask()).items;
  const slim = (await ask("?slim=1")).items;
  assert.equal(full.length, 3);
  assert.deepEqual(slim.map((i) => [i.id, i.title, i.type, i.cover, i.synopsis, i.imdbId, i.listKey, i.certificate]), full.map((i) => [i.id, i.title, i.type, i.cover, i.synopsis, i.imdbId, i.listKey, i.certificate]));
  const show = slim.find((i) => i.id === "show1");
  assert.deepEqual(show.seasons[1], { number: 2, episodes: [{ id: "e21", episode: 1 }, { id: "e22", episode: 2 }, { id: "e23", episode: 3 }] });
  assert.ok(!/videoUrl|subtitles|codec/.test(JSON.stringify(slim)));
  assert.ok(full.find((i) => i.id === "show1").seasons[0].episodes[0].videoUrl, "older apps read the whole items");
});

test("one title, by either of its numbers", async () => {
  assert.deepEqual(await ask("?has=show1&imdb="), { on: true });
  assert.deepEqual(await ask("?has=other&imdb=tt0000009"), { on: true });
  assert.deepEqual(await ask("?has=other&imdb=tt0000001"), { on: false });
  assert.deepEqual(await ask("?has=&imdb=tt0000001"), { on: false });
});
