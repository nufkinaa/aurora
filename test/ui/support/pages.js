// The pages the robot opens (press.test.js), as a person gets to them.
//   hash    where it is, or a function of what the library holds
//   ready   it is drawn
//   then    what to press first
"use strict";
const tapOn = (sel) => async ({ page }) => { await page.locator(sel).first().tap(); };

const PAGES = [
  { name: "Home", hash: "#/", ready: ".hero .btn" },
  { name: "Movies", hash: "#/movies", ready: ".grids .card" },
  { name: "Shows", hash: "#/shows", ready: ".grids .card" },
  { name: "Search", hash: "#/search", ready: ".screen.finding" },
  { name: "Search: found", hash: "#/search/tide", ready: ".screen.finding .card" },
  { name: "Search: nothing", hash: "#/search/qqzzx", ready: ".screen.finding .empty" },
  { name: "a film that is here", hash: ({ film1 }) => `#/movie/${film1.id}`, ready: ".title-page .btn" },
  { name: "a film that is not", hash: "#/discover/movie/tt7200006", ready: ".title-page .btn" },
  { name: "a show, some of it here", hash: ({ show }) => `#/show/${show.id}`, ready: ".episodes .ep" },
  { name: "a show that is not", hash: "#/discover/series/tt7200102", ready: ".episodes .ep" },
  { name: "My List", hash: "#/list", ready: ".grids .card" },
  { name: "My List: Edit", hash: "#/list", ready: ".grids .card", then: tapOn('[data-ui="mylist.edit"]') },
  { name: "Calendar", hash: "#/calendar", ready: ".cal-day" },
  { name: "Downloads: empty", hash: "#/downloads" },
  { name: "Downloads: full", hash: "#/downloads", ready: ".dl-row", jobs: true },
  { name: "You", hash: "#/you", ready: ".you-lines .line", only: "iPhone" },
  { name: "Settings", hash: "#/preferences" },
  ...["account", "watching", "watched", "subtitles", "downloads", "devices"].map((g) => ({ name: `Settings: ${g}`, hash: `#/preferences/${g}`, ready: ".set-main .line, .set-main .card, .set-main .btn" })),
  { name: "Help me choose", hash: "#/choose" },
  { name: "Choose together", hash: "#/group", ready: ".lobby" },
  { name: "Wrapped", hash: "#/wrapped", as: "Wren", ready: ".year" },
  { name: "Taste", hash: "#/taste" },
  { name: "What's new", hash: "#/new" },
  { name: "From people you know", hash: "#/household" },
  { name: "What you sent", hash: "#/household/sent" },
  { name: "A series of films", hash: "#/franchise/test-saga", ready: ".grids .card" },
  { name: "The remote", hash: "#/remote", ready: ".rm" },
  { name: "Link a TV", hash: "#/pair" },
];
module.exports = { PAGES };
