// The recommender's taxonomy (src/media/recs/taxonomy.{js,json}): canonical
// genre names, and TMDB's keyword folksonomy mapped onto themes. Pure data +
// pure functions — no store, no network.
const test = require("node:test");
const assert = require("node:assert/strict");

const tax = require("../src/media/recs/taxonomy");
const raw = require("../src/media/recs/taxonomy.json");

test("genres: the catalogue's, the library's and TMDB's names land on one set", () => {
  assert.deepEqual(tax.canonGenres(["Science Fiction", "Drama"]), ["Sci-Fi", "Drama"]);
  assert.deepEqual(tax.canonGenres(["sci-fi", "Sci-Fi", "SCIENCE FICTION"]), ["Sci-Fi"]);
  assert.deepEqual(tax.canonGenres(["Action & Adventure"]), ["Action", "Adventure"]);
  assert.deepEqual(tax.canonGenres(["War & Politics", "Kids", "Musical", "Reality"]), ["War", "Family", "Music", "Reality-TV"]);
  assert.deepEqual(tax.canonGenres(["TV Movie", "", null, "Nonsense"]), [], "unknown and empty names are dropped");
  assert.deepEqual(tax.canonGenres(["Science-Fiction", "Anime", "Children", "Nonsense"], { rest: true }), ["Sci-Fi", "Animation", "Family", "Nonsense"], "a title's own list keeps a name nobody knows");
});

test("genres: a lumped TMDB bucket never overrides the catalogue's finer genre", () => {
  // IMDb says Sci-Fi; TMDB's "Sci-Fi & Fantasy" must not stamp Fantasy on it
  assert.deepEqual(tax.canonGenres(["Sci-Fi", "Drama", "Sci-Fi & Fantasy"]), ["Sci-Fi", "Drama"]);
  // with nothing finer known, the bucket gives both
  assert.deepEqual(tax.canonGenres(["Drama", "Sci-Fi & Fantasy"]), ["Drama", "Sci-Fi", "Fantasy"]);
});

test("themes: five spellings of a heist are one theme", () => {
  for (const kw of ["heist", "bank robbery", "caper", "bank heist", "art theft", "casino heist"]) {
    const t = tax.themesOf({ keywords: [kw] });
    assert.ok(t.heist, `"${kw}" is a heist`);
  }
  assert.ok(!tax.themesOf({ keywords: ["courtroom"] }).heist);
});

test("themes: one keyword is weak evidence, two are solid, three settle it", () => {
  assert.equal(tax.themesOf({ keywords: ["heist"] }).heist, 0.7);
  assert.equal(tax.themesOf({ keywords: ["heist", "bank robbery"] }).heist, 1.2);
  assert.equal(tax.themesOf({ keywords: ["heist", "bank robbery", "caper", "thief"] }).heist, 1.5);
});

// What the catalogue really says of these titles.
const TITLES = {
  "The Accountant²": [["Mystery", "Crime", "Thriller"], ["hitman", "autism", "sequel", "conspiracy", "whodunit", "accountant", "mysterious death"], "When an old acquaintance is murdered, Wolff is compelled to solve the case."],
  "American History X": [["Crime", "Drama"], ["neo-nazism", "skinhead", "gangster", "tragedy", "racism"], "Derek Vineyard is paroled after serving 3 years in prison for killing two men."],
  Wildwood: [["Animation", "Adventure", "Drama", "Fantasy"], ["magic", "rescue mission", "forest", "horse", "satanism"], "Prue and her classmate Curtis are drawn into a wood filled with creatures as they look for her brother."],
  "A Different World": [["Comedy", "Family"], ["college", "racism", "sitcom", "social issues"], "The life of students at Hillman College, a fictional historically black college."],
  "Pulp Fiction": [["Crime", "Drama", "Thriller"], ["drug dealer", "gangster", "stolen money", "crime boss", "theft"], "A burger-loving hit man and his philosophical partner."],
  Arrival: [["Drama", "Mystery", "Sci-Fi"], ["spacecraft", "alien", "alien contact", "first contact", "linguist"], "Taking place after alien crafts land around the world."],
  "Reservoir Dogs": [["Crime", "Thriller"], ["heist", "thief", "gang", "heist gone wrong"], "A botched robbery indicates a police informant."],
  "Meet the Parents": [["Comedy", "Romance"], ["central intelligence agency (cia)", "wedding", "cat"], "Her father is a retired CIA agent and his worst nightmare."],
  Moonlight: [["Drama"], ["lgbt", "gay theme", "coming of age", "drug dealer", "gay"], "The tender story of a young man's struggle to find himself."],
  "Manchester by the Sea": [["Drama"], ["grief", "loss of loved one", "death", "mourning"], "A man is asked to look after his nephew after his brother dies."],
};
const toldOf = (name) => { const [genres, keywords, overview] = TITLES[name]; return tax.told({ genres, keywords, overview }); };

test("a theme is NAMED only when the title clearly carries it: not for one loose word, though the ranking may go by it", () => {
  const themes = (name) => { const [genres, keywords, overview] = TITLES[name]; return Object.keys(tax.themesOf({ genres, keywords, overview })); };
  assert.ok(themes("The Accountant²").includes("serial-killer"), "one loose keyword: enough to rank by");
  assert.ok(!toldOf("The Accountant²").includes("serial-killer"), "not enough to say so");
  assert.ok(!toldOf("American History X").includes("organized-crime"));
  assert.ok(!toldOf("Pulp Fiction").includes("heist"), "stolen money is no heist");
  assert.ok(!toldOf("Meet the Parents").includes("espionage"));
  for (const t of ["Wildwood", "A Different World"]) assert.deepEqual(toldOf(t).filter((x) => /alien|space/.test(x)), [], t);
  assert.ok(toldOf("Arrival").includes("aliens"));
  assert.ok(toldOf("Reservoir Dogs").includes("heist"));
  assert.ok(toldOf("Pulp Fiction").includes("organized-crime"));
});

test("what is private is never named: whom somebody loves, their grief, their faith", () => {
  for (const x of ["lgbtq", "grief", "faith", "kidnapping", "terrorism"]) {
    assert.ok(tax.THEMES[x], `${x} is a theme the ranking knows`);
    assert.ok(!raw.says[x], x);
  }
  assert.ok(!toldOf("Moonlight").includes("lgbtq"));
  assert.deepEqual(toldOf("Manchester by the Sea"), []);
});

test("the names of themes: every one a theme that exists, in plain words, with what proves it", () => {
  for (const [slug, x] of Object.entries(raw.says)) {
    assert.ok(tax.THEMES[slug], slug);
    assert.ok(x.as.length > 3 && !/&/.test(x.as), `${slug}: ${x.as}`);
    assert.ok(x.kw.length >= 2 && x.kw.every((k) => k === k.toLowerCase()), slug);
    assert.deepEqual(tax.canonGenres(x.in || []), x.in || [], slug);
    for (const k of x.kw) assert.ok(tax.themesOf({ keywords: [k], genres: x.in || ["Action", "Horror"] })[slug], `"${k}" is one of ${slug}'s own keywords`);
  }
});

test("themes: the synopsis alone counts a little, and lifts a single keyword", () => {
  const plotOnly = tax.themesOf({ keywords: [], overview: "A crew plans the perfect heist on a casino." });
  assert.equal(plotOnly.heist, 0.4);
  const both = tax.themesOf({ keywords: ["heist"], overview: "A crew plans the perfect heist on a casino." });
  assert.equal(both.heist, 1);
});

test("themes: a mood, a setting and a plot can all be read off one title", () => {
  const t = tax.themesOf({
    keywords: ["dystopia", "totalitarianism", "slow burn", "philosophical", "artificial intelligence (a.i.)", "android"],
    genres: ["Sci-Fi", "Drama"],
  });
  assert.ok(t.dystopia >= 1.2);
  assert.ok(t["slow-burn"] >= 1.2);
  assert.ok(t["ai-robots"] >= 1.2);
});

test("themes: genre fences hold (a slasher needs to be horror or a thriller)", () => {
  const horror = tax.themesOf({ keywords: ["slasher", "masked killer"], genres: ["Horror"] });
  const comedy = tax.themesOf({ keywords: ["slasher", "masked killer"], genres: ["Comedy"] });
  assert.ok(horror.slasher);
  assert.ok(!comedy.slasher);
});

test("the mapping file is well formed: every theme has a group, a label, a row title and lower-case keywords", () => {
  const groups = Object.keys(raw.groups);
  assert.ok(groups.length >= 5);
  const slugs = Object.keys(raw.themes);
  assert.ok(slugs.length >= 80, `a real taxonomy, not a handful (${slugs.length})`);
  for (const slug of slugs) {
    const t = raw.themes[slug];
    assert.match(slug, /^[a-z0-9-]+$/);
    assert.ok(groups.includes(t.group), `${slug}: group "${t.group}"`);
    assert.ok(t.label && t.title, `${slug}: label + title`);
    assert.ok(Array.isArray(t.kw) && t.kw.length >= 3, `${slug}: keywords`);
    for (const k of t.kw) assert.equal(k, k.toLowerCase(), `${slug}: "${k}" is lower-case`);
    assert.equal(new Set(t.kw).size, t.kw.length, `${slug}: no keyword listed twice`);
    if (t.plot) assert.doesNotThrow(() => new RegExp(t.plot, "i"), `${slug}: plot pattern compiles`);
    assert.equal(tax.themeTitle(slug), t.title);
  }
});

test("stop list: paperwork keywords are known and never a theme of their own", () => {
  for (const k of ["based on novel or book", "sequel", "duringcreditsstinger", "woman director", "new york city"]) {
    assert.ok(tax.STOP.has(k), k);
  }
  assert.deepEqual(tax.themesOf({ keywords: ["based on novel or book", "sequel", "new york city"] }), {});
});
