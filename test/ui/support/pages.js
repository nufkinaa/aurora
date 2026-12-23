// The pages the robot opens (press.js), as a person gets to them.
//   hash    where it is, or a function of what the library holds
//   ready   it is drawn
//   then    what is done first
//   beside  what leads to a page beside this one, not a step further
//   iPad    what is different there
//   as      one of the people of made-up.js instead of a new one; nobody: nobody is in
"use strict";
const door = require("./door");
const tapOn = (sel) => async ({ page }) => { await page.locator(sel).first().tap(); };
const typed = (...steps) => async ({ page }) => { for (const [name, text] of steps) await door.answer(page, name, text); };

// (on an iPad the groups stand beside the one that is open)
const GROUPS = { beside: /^(You$|Account|Watching|Subtitles|Downloads|Devices)/ };
const LINES = ".set-main .line, .set-main .card, .set-main .btn";
const film = ({ film1 }) => `#/movie/${film1.id}`;
const show = ({ show }) => `#/show/${show.id}`;
// (the film stands still, or its controls leave in the middle of a press)
const still = async ({ page, tap }) => {
  const plays = () => page.waitForFunction(() => { const v = document.querySelector(".player video"); return v && !v.paused && v.readyState >= 3 && !document.querySelector(".player.waiting"); }, null, { timeout: 2500 }).then(() => true, () => false);
  for (let i = 0; i < 5 && !(await plays()); i++) { // (opened by its address it waits for a press)
    const b = await page.locator('.player button[aria-label="Play"]').boundingBox().catch(() => null);
    if (b) await tap(b.x + b.width / 2, b.y + b.height / 2);
  }
  await page.evaluate(() => document.querySelector(".player video").pause());
  await page.waitForSelector(".player.paused:not(.quiet)");
};

const PAGES = [
  { name: "Home", friend: true, hash: "#/", ready: ".hero .btn" },
  { name: "Movies", hash: "#/movies", ready: ".grids .card" },
  { name: "Shows", hash: "#/shows", ready: ".grids .card" },
  { name: "Search", hash: "#/search", ready: ".screen.finding" },
  { name: "Search: found", hash: "#/search/tide", ready: ".screen.finding .card" },
  { name: "Search: nothing", hash: "#/search/qqzzx", ready: ".screen.finding .empty" },
  { name: "a film that is here", hash: film, ready: ".title-page .btn" },
  { name: "a film that is not", hash: "#/discover/movie/tt7200006", ready: ".title-page .btn" },
  { name: "a show, some of it here", hash: show, ready: ".episodes .ep" },
  { name: "a show: the next season", hash: (lib) => `${show(lib)}?s=2&e=1`, ready: ".episodes .ep" },
  { name: "a show that is not", hash: "#/discover/series/tt7200102", ready: ".episodes .ep" },
  { name: "My List", hash: "#/list", ready: ".grids .card" },
  { name: "My List: Edit", hash: "#/list", ready: ".grids .card", then: tapOn('[data-ui="mylist.edit"]') },
  { name: "My List: Edit, one chosen", hash: "#/list", ready: ".grids .card", then: async (h) => { await tapOn('[data-ui="mylist.edit"]')(h); await tapOn(".grids .card")(h); await h.page.waitForSelector(".pick-bar:not([hidden])"); } },
  { name: "Calendar", hash: "#/calendar", ready: ".cal-day" },
  { name: "Downloads: empty", hash: "#/downloads" },
  { name: "Downloads: full", hash: "#/downloads", ready: ".dl-row", jobs: true },
  { name: "You", hash: "#/you", ready: ".you-lines .line", iPad: { ...GROUPS, ready: ".set-main .line" } },
  ...["account", "watching", "watched", "subtitles", "downloads", "devices"].map((g) => ({ name: `Settings: ${g}`, hash: `#/preferences/${g}`, ready: LINES, iPad: g === "watched" ? {} : GROUPS })), // (what was watched is a page under Watching)
  { name: "Help me choose", hash: "#/choose", ready: ".screen .btn" },
  { name: "Choose together", hash: "#/group", ready: ".lobby" },
  { name: "Wrapped", hash: "#/wrapped", as: "Wren", ready: ".year" },
  { name: "Taste", hash: "#/taste" },
  { name: "What's new", hash: "#/new" },
  { name: "From people you know", friend: true, hash: "#/household", beside: /^You sent/ },
  { name: "What you sent", hash: "#/household/sent", beside: /^For you/ },
  { name: "A series of films", hash: "#/franchise/test-saga", ready: ".grids .card" },
  { name: "The remote", hash: "#/remote", ready: ".rm" },
  { name: "Link a TV", hash: "#/pair" },
  { name: "The player: a film", hash: ({ film1 }) => `#/play/${film1.id}`, ready: ".player video", then: still, beside: /./ },
  { name: "The player: an episode", hash: ({ e2 }) => `#/play/${e2.id}`, ready: ".player video", then: still, beside: /./ },
  { name: "A child: Home", hash: "#/", as: "kid", ready: ".screen .card, .screen .empty" },
  { name: "A child: Movies", hash: "#/movies", as: "kid", ready: ".screen .card, .screen .empty" },
  { name: "A child: Search", hash: "#/search", as: "kid", ready: ".screen.finding" },
  { name: "A child: You", hash: "#/you", as: "kid", ready: ".you-lines .line", only: "iPhone" },
  { name: "Who is watching?", hash: "#/", nobody: true, ready: ".door .door-face" },
  { name: "Who is watching? A password", hash: "#/", nobody: true, ready: ".door .door-face", then: async ({ page }) => { await door.face(page, "Noa").tap(); await page.waitForSelector(`${door.at} input.in`); } },
];

// The sign-in, on a server that asks for one (press-door.test.js).
const ASK = `${door.at} input.in`;
const asking = async ({ page }) => { await page.locator(".door").getByText("Ask for a profile").first().tap(); await page.waitForSelector(`${door.at} input.in[name="name"]`); };
// (somebody new every time: a name can be asked for once)
const dana = (...upTo) => async (h) => {
  const n = Date.now().toString(36);
  await asking(h);
  await typed(...[["name", `Dana ${n}`], ["email", `dana${n}@example.com`], ["password", "a long enough one 7"]].slice(0, upTo.length))(h);
};
const DOOR = [
  { name: "Sign in" },
  { name: "Sign in: the password", then: typed(["username", "dana"]) },
  { name: "Ask for a profile", then: asking },
  { name: "Ask for a profile: the email", then: dana("name") },
  { name: "Ask for a profile: the password", then: dana("name", "email") },
  { name: "Ask for a profile: a word", then: dana("name", "email", "password") },
  { name: "A forgotten password", then: async (h) => { await typed(["username", "dana"])(h); await h.page.getByText("Forgot your password?").tap(); await h.page.getByText("I have a code").waitFor(); } },
  { name: "A code", then: async (h) => { await typed(["username", "dana"])(h); await h.page.getByText("Forgot your password?").tap(); await h.page.getByText("I have a code").tap(); await h.page.waitForSelector(`${door.at} input.in[name="code"]`); } },
].map((p) => ({ hash: "#/", nobody: true, ready: ASK, ...p }));

module.exports = { PAGES, DOOR };
