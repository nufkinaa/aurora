// Search in Hebrew and with typos, in the real Search screen: the official
// Hebrew name, the English title spelled in Hebrew letters, the wrong keyboard
// layout and an English typo each put the title meant first and large.
//
// The instance is offline: the catalogue it knows is seeded where the server
// keeps the well-known titles (cache/search-known.json) and the official
// Hebrew names (cache/search-he.json, what media/hetitles.js learns from TMDB).
const assert = require("node:assert/strict");
const { suite } = require("./helpers");

const now = Date.now();
const known = (imdbId, type, title, year, k, genres = ["Drama"]) =>
  ({ imdbId, type, title, year, poster: `https://images.example/${imdbId}.jpg`, rating: 7.5, genres, cast: [], director: [], k });
const KNOWN = [
  known("tt0903747", "show", "Breaking Bad", 2008, 23, ["Crime", "Drama"]),
  known("tt0108778", "show", "Friends", 1994, 64, ["Comedy"]),
  known("tt1632708", "movie", "Friends with Benefits", 2011, 1811, ["Comedy", "Romance"]),
  known("tt0241527", "movie", "Harry Potter and the Sorcerer's Stone", 2001, 90, ["Fantasy"]),
  known("tt0330373", "movie", "Harry Potter and the Goblet of Fire", 2005, 327, ["Fantasy"]),
  known("tt0145487", "movie", "Spider-Man", 2002, 340, ["Action"]),
  known("tt0316654", "movie", "Spider-Man 2", 2004, 1014, ["Action"]),
  known("tt0126029", "movie", "Shrek", 2001, 605, ["Animation", "Comedy"]),
  known("tt0307453", "movie", "Shark Tale", 2004, 2435, ["Animation", "Comedy"]),
  known("tt0816692", "movie", "Interstellar", 2014, 102, ["Sci-Fi"]),
  known("tt0133093", "movie", "The Matrix", 1999, 181, ["Sci-Fi", "Action"]),
  known("tt0234215", "movie", "The Matrix Reloaded", 2003, 1117, ["Sci-Fi", "Action"]),
];
const HE = {
  tt0903747: "שובר שורות",
  tt0108778: "חברים",
  tt0241527: "הארי פוטר ואבן החכמים",
  tt0330373: "הארי פוטר וגביע האש",
  tt0145487: "ספיידרמן",
  tt0316654: "ספיידרמן 2",
  tt0126029: "שרק",
  tt0816692: "בין כוכבים",
  tt0133093: "מטריקס",
};

const ui = suite({
  server: {
    seed: {
      "cache/search-known.json": { v: 1, at: now, tried: now, titles: KNOWN },
      "cache/search-he.json": { v: 1, titles: Object.fromEntries(Object.entries(HE).map(([id, he]) => [id, { he, at: now }])), miss: {} },
    },
  },
});

// what a person types → the title that stands first
const TABLE = [
  ["שובר שורות", "Breaking Bad"], // the official Hebrew name
  ["חברים", "Friends"],
  ["בין כוכבים", "Interstellar"],
  ["פרנדס", "Friends"], // the English title in Hebrew letters
  ["בריקינג בד", "Breaking Bad"],
  ["ספיידרמן", "Spider-Man"],
  ["שרק", "Shrek"],
  ["מטריקס", "The Matrix"],
  ["vtrh puyr", "Harry Potter and the Sorcerer's Stone"], // Hebrew keys, English layout
  ["ןמאקרדאקךךשר", "Interstellar"], // English keys, Hebrew layout
  ["brekaing bad", "Breaking Bad"], // English typos
  ["interstelar", "Interstellar"],
];

ui.test("Hebrew, the wrong layout and typos put the title meant first", async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/search");
  const box = page.locator("#find");
  const best = (want) => page.waitForFunction((t) => (document.querySelector(".find-body:not(.stale) .find-best .find-title") || {}).textContent === t, want);
  const next = (start) => page.waitForFunction((t) => ((document.querySelector(".find-body .grids .card") || document.body).getAttribute("aria-label") || "").startsWith(t), start);
  for (const [q, want] of TABLE) {
    await box.fill("");
    await box.pressSequentially(q, { delay: 15 });
    await best(want);
    assert.equal(await page.inputValue("#find"), q, "the field keeps what was typed");
  }
  // half a Hebrew title: the first of the series, the next right under it
  await box.fill("הארי פו");
  await best("Harry Potter and the Sorcerer's Stone");
  await next("Harry Potter");
  // the whole Hebrew name: that one, its sequel after it
  await box.fill("ספיידרמן");
  await best("Spider-Man");
  await next("Spider-Man 2");
});

ui.run();
