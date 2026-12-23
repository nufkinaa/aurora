// What answers.js asks both servers, in this order. One question:
//
//   name     what the report calls it                       p   the address (or a function of m)
//   who      whose session: a number (dataset.js), null = signed out, "admin"
//   app      who asks: "web" (default), "tv" (6.0.1), "phone" (2.0.1), "old" (TV 5.x: says no name)
//   m b h    method, body (sent as JSON; a string or bytes as they are), more headers; p, b and h can be functions of m
//   learn    (json, m, answer): keep what a later question needs (m.v), name what this server made up by chance (m.name)
//   types    only which fields there are and their kind: an answer full of measurements
//   luck     the places in it that are drawn by lot (what kind of thing is there is compared all the same)
//   cut      stop reading after so many bytes      wait   so many ms before it
//   needs    the name of a question of another part without which this one says nothing (--only asks it too)
//   talk     not a request but a conversation over the socket (answers.js: converse)      raw   bytes on a bare line
//
// Not asked, on purpose: the torrent streaming routes, and whatever would reach the internet, a drive, the
// download engine, nginx or a restart. `answers.js --list` prints the questions, `--routes` what none of them reaches.
"use strict";

const enc = encodeURIComponent;
const WRONG = "not it"; // (nobody's password)
const PASS = "2468"; // the passcode of a made-up child, on a server that lives for these minutes
const CAPS = {
  client: "tv", model: "BRAVIA 4K", sdk: 34, video: { h264: { maxW: 3840, maxH: 2160, maxFps: 60 }, hevc: { maxW: 3840, maxH: 2160, maxFps: 60, profiles: ["main10"] } }, hdr: ["hdr10"],
  audio: { decode: ["aac", "ac3"], passthrough: ["ac3", "eac3"], maxChannels: 6 }, containers: { mp4: true, mkv: true }, display: { w: 3840, h: 2160, hz: 60, modes: [[3840, 2160, 60], [3840, 2160, 23.976]] },
};

module.exports = (ds) => {
  const S = ds.sample, P = (i) => ds.sessions[i].profileId;
  const kid = ds.sessions.length - 1; // (dataset.js: the last one is a child's)
  const me = P(0), f = S.films, e = S.episodes, show = S.show, cat = S.catalogue, jit = S.jit;
  const film = cat.find((c) => c.type === "movie") || cat[0];
  const out = [];
  let group = "", base = {};
  const part = (name, rest = {}) => { group = name; base = rest; };
  const q = (name, p, more = {}) => out.push({ group, name: `${group}: ${name}`, p, ...base, ...more });
  const post = (name, p, b, more = {}) => q(name, p, { m: "POST", b, ...more });

  // ---------------------------------------------------------------- pages and files
  part("page", { who: null });
  for (const p of ["/", "/index.html", "/link", "/link?code=ABC123", "/install", "/install/changes", "/admin", "/healthz", "/robots.txt", "/manifest.webmanifest", "/sw.js", "/sw-manifest.json", "/css/styles.css", "/css/aurora.css", "/js/main.js",
    "/js/no-such.js", "/no/such/page", "/film/abc", "/favicon.ico", "/tv-version.json", "/phone-version.json", "/.well-known/assetlinks.json", "/download", "/download/phone", "/aurora-tv.apk", "/..%2f..%2fconfig.json", "/%E0%A4%A", "/config.json", "/data/profiles.json", "//api/ping"]) q(p, p, { cut: 3e6, types: p === "/healthz" });
  for (const c of ["br", "gzip", "deflate", "identity", "zstd"]) q(`main.js as ${c}`, "/js/main.js", { h: { "Accept-Encoding": c } });
  q("main.js, only asked about", "/js/main.js", { m: "HEAD" });
  q("a page, posted to", "/", { m: "POST", b: {} });

  // ---------------------------------------------------------------- what every app reads
  const reads = () => {
    q("me", "/api/me");
    q("ping", "/api/ping");
    q("server-info", "/api/server-info");
    q("profiles", "/api/profiles");
    q("state", `/api/profiles/${me}/state`);
    q("library", "/api/library");
    q("watchlist", `/api/profiles/${me}/watchlist`);
    q("downloads", "/api/downloads");
    q("my downloads", `/api/downloads?profile=${me}`);
    q("changelog", "/api/changelog");
    q("party", "/api/party");
    q("kids status", "/api/kids/status");
    q("searches", `/api/profiles/${me}/searches`);
    q("AI status", "/api/ai/status");
    q("film", `/api/item/${f[0]}?profile=${me}`);
    q("film, a device not known", `/api/item/${jit}?profile=${me}&exact=1&caps=nosuchreport0000`);
    q("show", `/api/item/${show.id}?profile=${me}`);
    q("episode", `/api/item/${e[1]}?profile=${me}`);
    q("no such title", "/api/item/zzzzzzzzzzzz");
    q("title page", `/api/discover/meta/movie/${film.imdbId}`);
    q("title page of a show", `/api/discover/meta/series/${show.imdbId}`);
    q("similar", `/api/discover/similar/movie/${film.imdbId}`);
    q("collection", `/api/discover/collection/movie/${film.imdbId}`);
    q("trending", "/api/catalog?type=movie&category=trending&page=0");
    q("a genre", "/api/catalog?type=series&category=popular&genre=Drama&page=1");
    q("genres", "/api/catalog/genres?type=movie");
    q("popular", `/api/popular?profile=${me}`);
    q("which title is it", `/api/imdb-for?type=movie&title=${enc(film.title)}`);
    q("suggest", `/api/search/suggest?v=2&limit=6&q=si&profile=${me}`);
    q("search", `/api/search?v=2&q=silent&profile=${me}`);
    q("search, two words turned round", `/api/search?v=2&q=${enc("river golden")}&profile=${me}`);
    q("search in Hebrew", `/api/search?v=2&q=${enc("סרט")}&profile=${me}`);
    q("search, nothing", `/api/search?v=2&q=${enc("qqqq zzzz")}&profile=${me}`);
    q("next episode", `/api/next-episode?id=${e[0]}`);
    q("next episode by number", `/api/next-episode?profile=${me}&imdbId=${show.imdbId}&season=1&episode=1`);
    q("part of", `/api/franchises/for/${film.imdbId}?type=movie&profile=${me}`);
    q("next of a series of films", `/api/franchises/next/${film.imdbId}?profile=${me}`);
    q("intro", `/api/intro/${enc(`${show.id}:1`)}`);
    q("intro by itself", `/api/intro/auto/${e[0]}`);
    q("segments", `/api/segments?imdbId=${show.imdbId}&season=1&episode=1&duration=1500`);
    q("scrub pictures", `/api/scrub/${jit}`, { types: true });
    q("calendar", `/api/profiles/${me}/calendar?grid=1&locale=en-GB&tz=${enc("Europe/London")}`);
    q("calendar in Hebrew", `/api/profiles/${me}/calendar?grid=1&locale=he-IL&tz=${enc("Asia/Jerusalem")}`);
    q("taste", `/api/profiles/${me}/taste`);
    q("taste, new", `/api/profiles/${me}/taste?new=1`);
    q("taste cards", `/api/profiles/${me}/taste/deck?n=6`);
    q("history", `/api/profiles/${me}/watch-history`);
    q("wrapped", `/api/profiles/${me}/wrapped`);
    q("from the household", `/api/profiles/${me}/household?slim=1`);
    q("from the household, one title", `/api/profiles/${me}/household/for?key=${film.imdbId}`);
    q("sent by me", `/api/profiles/${me}/household/sent?slim=1`);
    q("loved by the others", `/api/profiles/${me}/household/loved`);
    q("household settings", `/api/profiles/${me}/household/settings`);
    q("whom to send it", `/api/profiles/${me}/recommend/people?key=${film.imdbId}&type=movie`);
    q("children mode", `/api/profiles/${me}/child-mode`);
    q("remark", `/api/profiles/${me}/remark?tzo=-120&tz=${enc("Asia/Jerusalem")}`, { luck: /^\.body\.(id|text|kind)$/ });
    q("another copy?", `/api/replace/${f[0]}?profile=${me}`);
    q("tonight, choices", `/api/profiles/${me}/group/options`);
    q("offline wishes", `/api/profiles/${me}/offline-wishes?device=devicedevice1`);
    q("password options", "/api/auth/password/options");
    q("my devices", "/api/auth/sessions");
    q("reset options", "/api/auth/reset/options");
  };
  part("web", { who: 0, app: "web" });
  q("home", `/api/home?profile=${me}`);
  reads();
  q("home, old address", "/api/home");
  q("library, one title", `/api/library/for?imdbId=${film.imdbId}&type=movie`);
  q("library, one episode", `/api/library/for?imdbId=${show.imdbId}&type=show&season=1&episode=2`);
  q("a series of films", `/api/franchises/none?profile=${me}`);
  q("changelog, its head", "/api/changelog?head=1");
  q("discover", "/api/discover");
  q("who is in it", `/api/person/tt0000001?of=${film.imdbId}&type=movie&profile=${me}`);
  q("X-Ray", `/api/xray?itemId=${f[0]}`);
  q("trailer", `/api/trailer?imdbId=${film.imdbId}&type=movie`);
  q("push key", "/api/push/key", { types: true });
  q("push pending", "/api/push/pending");
  q("48 kB to measure the line", "/api/netprobe?kb=48", { types: true });
  q("may it have a sign-in?", `/api/auth/claimable/${me}`);
  for (const [n, p] of [["home", `/api/home?profile=${me}`], ["library", "/api/library"], ["film", `/api/item/${f[0]}`], ["state", `/api/profiles/${me}/state`]]) for (const c of ["br", "gzip", "identity"]) q(`${n} as ${c}`, p, { h: { "Accept-Encoding": c } });
  for (const [n, p] of [["home", `/api/home?profile=${me}`], ["library", "/api/library"], ["state", `/api/profiles/${me}/state`], ["trending", "/api/catalog?type=movie&category=trending&page=0"], ["changelog", "/api/changelog"]]) {
    q(`${n}, its tag`, p, { learn: (_, m, a) => { m.v[`tag ${n}`] = m.header(a, "etag"); } });
    q(`${n}, held already`, p, { h: (m) => ({ "If-None-Match": m.v[`tag ${n}`] || '"none"' }) });
  }

  const slim = () => {
    q("home", `/api/home?slim=1&profile=${me}`);
    q("films", "/api/library?slim=1&type=movie");
    q("shows", "/api/library?slim=1&type=show");
    q("tuning", "/api/tv/tuning");
    q("how a film begins", `/api/tv/start/${jit}?at=20&pk=1`);
    q("its key pictures", `/api/tv/keyframes/${jit}`);
    post("what this device plays", "/api/caps", CAPS, { learn: (j, m) => { m.v.caps = j && j.id; } });
    q("what it said", (m) => `/api/caps/${m.v.caps}`);
    q("a film for this device", (m) => `/api/item/${jit}?profile=${me}&caps=${m.v.caps}&exact=1`);
    q("an episode for this device", (m) => `/api/item/${e[0]}?profile=${me}&caps=${m.v.caps}`);
  };
  part("tv", { who: 0, app: "tv" });
  reads();
  slim();
  part("phone", { who: 0, app: "phone" });
  reads();
  slim();
  q("copies to keep", `/api/offline/options/${jit}?q=original&hevc=1`);
  q("a copy to keep", `/api/offline/status/${jit}?q=720&hevc=1`);
  q("copies of what is not here", `/api/offline/wish-options?type=movie&imdbId=${film.imdbId}&duration=6000&hevc=1`);
  part("old TV", { who: 1, app: "old" });
  for (const [n, p] of [["home", `/api/home?profile=${P(1)}`], ["home, slim", `/api/home?slim=1&profile=${P(1)}`], ["library", "/api/library"], ["state", `/api/profiles/${P(1)}/state`], ["calendar", `/api/profiles/${P(1)}/calendar`], ["search, first kind", "/api/discover/search?q=silent"],
    ["search without v", "/api/search?q=silent"], ["suggest without v", "/api/search/suggest?q=si"], ["film", `/api/item/${f[2]}`], ["show", `/api/item/${show.id}`], ["segments of a file", `/api/segments?itemId=${e[0]}`], ["household", `/api/profiles/${P(1)}/household`], ["kids", `/api/kids/status?profile=${P(1)}`], ["parties", `/api/party?profile=${P(1)}`]]) q(n, p);

  // ---------------------------------------------------------------- somebody else's, nobody's
  part("not mine", { who: 1, app: "tv" });
  for (const p of [`/api/profiles/${me}/state`, `/api/profiles/${me}/watchlist`, `/api/home?profile=${me}`, `/api/profiles/${me}/child-mode`, "/api/profiles/nobody/state", `/api/downloads?profile=${me}`, `/api/popular?profile=${me}`]) q(p.replace(me, "<somebody else>"), p);
  part("signed out", { who: null });
  for (const p of ["/api/me", "/api/ping", "/api/server-info", "/api/profiles", `/api/home?profile=${me}`, "/api/library", `/api/item/${f[0]}`, `/api/profiles/${me}/state`, "/api/search?v=2&q=silent", "/api/changelog", "/api/party", "/api/kids/status", "/api/tv/tuning", "/api/auth/reset/options", "/api/auth/sessions", "/api/auth/password/options",
    `/api/auth/claimable/${me}`, "/api/caps/0123456789abcdef", "/api/nothing/here", `/img/${f[0]}`, `/stream/video/${jit}`, `/stream/download/${jit}`, `/offline/file/${jit}`, "/avatars/none.jpg", "/api/admin/overview", "/api/admin/people", "/clipwave/v1/library"]) q(p.split("?")[0].replace(me, "<somebody>").replace(jit, "<film>").replace(f[0], "<film>"), p, { cut: 5000 });
  q("home, as the TV", `/api/home?slim=1&profile=${me}`, { app: "tv" });
  for (const p of [`/API/home?profile=${me}`, `/Api/Library`, `/IMG/${f[0]}`, `/STREAM/video/${jit}`]) q(`${p.split("?")[0].replace(jit, "<film>").replace(f[0], "<film>")}, in capitals`, p);
  q("home, with a session that ended", `/api/home?profile=${me}`, { h: { "X-Session": "0".repeat(64) } });
  q("home, with a cookie that is none", `/api/home?profile=${me}`, { h: { Cookie: "aurora_session=%zz" } });
  post("save a place", `/api/profiles/${me}/progress`, { itemId: f[0], position: 1, duration: 100 });
  post("sign in, nothing said", "/api/auth/login", {});
  post("sign in, wrong", "/api/auth/login", { username: "nobody at all", password: "not the one" });
  post("sign in, not JSON", "/api/auth/login", "{no", { h: { "Content-Type": "application/json" } });
  post("a sign-in for a profile", "/api/auth/claim", { profileId: P(1), username: "somebody", password: "made up for this" });
  post("a new password", "/api/auth/password", { newPassword: "" });
  post("ask to be let in", "/api/auth/signup", { name: "", username: "" });
  post("forgot it, ask", "/api/auth/reset/request", { identifier: "nobody at all" }, { learn: (j, m) => { m.v.ticket = m.name(j && j.ticket, "ticket"); } });
  post("forgot it, any news?", "/api/auth/reset/status", (m) => ({ ticket: m.v.ticket }));
  post("forgot it, a code", "/api/auth/reset/code", { identifier: "nobody at all", code: "000000" });
  post("forgot it, an old link", "/api/auth/reset/check", { token: "old" });
  post("forgot it, an old link used", "/api/auth/reset/complete", { token: "old", newPassword: "made up for this" });
  post("forgot it, by mail", "/api/auth/reset/email", { identifier: "nobody at all" });
  for (const p of ["app-start", "web-start", "web-callback?code=x&state=y"]) q(`Google, ${p.split("?")[0]}`, `/api/auth/google/${p}`);
  for (const p of ["app-finish", "web-finish", "poll", "link"]) post(`Google, ${p}`, `/api/auth/google/${p}`, {});
  post("Google", "/api/auth/google/start", {});
  // a TV is let in by a phone
  const pair = (m) => ({ code: (m.v.pair || {}).code, secret: (m.v.pair || {}).secret });
  const paired = (m) => ({ "X-Session": m.v.tv || "none" });
  post("a TV asks", "/api/auth/device/start", {}, { app: "tv", learn: (j, m) => { m.v.pair = j || {}; m.name(m.v.pair.secret, "secret"); m.name(m.v.pair.code, "code"); } });
  post("the TV waits", "/api/auth/device/poll", pair, { app: "tv" });
  q("the phone looks", (m) => `/api/auth/device/describe/${pair(m).code}`, { who: 2, app: "phone" });
  post("the phone says yes", "/api/auth/device/approve", (m) => ({ code: pair(m).code }), { who: 2, app: "phone" });
  post("the TV is in", "/api/auth/device/poll", pair, { app: "tv", learn: (j, m) => { m.v.tv = m.name(j && j.session, "the TV's session"); m.name(j && j.profileToken, "token"); } });
  q("the TV reads", "/api/me", { app: "tv", h: paired });
  post("the TV signs out", "/api/auth/logout", {}, { app: "tv", h: paired });
  q("and is out", "/api/me", { app: "tv", h: paired });

  // ---------------------------------------------------------------- what the apps write, and what is read after it
  part("write", { who: 2, app: "tv" });
  const w = P(2), at = (rest) => `/api/profiles/${w}/${rest}`;
  post("a place in a film", at("progress"), { itemId: f[3], position: 640, duration: 6000 });
  post("the end of an episode", at("progress"), { itemId: e[0], position: 1490, duration: 1500, item: { title: "x", showId: show.id } });
  post("a place, saved late", at("progress"), () => ({ itemId: f[4], position: 100, duration: 6000, at: Date.now() - 86400000, sentAt: Date.now() }));
  post("a place without a number", at("progress"), { itemId: f[3], position: "640", duration: 6000 });
  post("a place, not JSON", at("progress"), "{no", { h: { "Content-Type": "application/json" } });
  post("a place, too much", at("progress"), { x: "y".repeat(200000) });
  post("a place, no body", at("progress"), "");
  q("state after watching", at("state"));
  q("home after watching", `/api/home?slim=1&profile=${w}`, { wait: 700 });
  post("seen", at("progress/mark"), { items: [{ itemId: f[5], watched: true, duration: 6000 }, { itemId: e[2], watched: true }] });
  post("not seen", at("progress/mark"), { itemId: f[5], watched: false });
  post("seen, nothing said", at("progress/mark"), { items: [] });
  q("taken off Continue Watching", at(`progress/${f[3]}`), { m: "DELETE" });
  post("no next episode", at("upnext-dismiss"), { showId: show.id, episodeId: e[1] });
  post("the next one again", at("upnext-dismiss"), { showId: show.id, episodeId: e[1], undo: true });
  post("on My List", at("watchlist"), { itemId: f[6], add: true });
  post("on My List, not here yet", at("watchlist"), { stream: { imdbId: "tt7654321", type: "movie", title: "Not Here", poster: null, year: 2020, genres: ["Drama"], rating: 7.1 }, add: true });
  post("off My List", at("watchlist"), { itemId: f[6], add: false });
  q("My List then", at("watchlist"));
  post("five stars", at("rating"), { itemId: f[7], stars: 5 });
  post("no stars", at("rating"), { itemId: f[7], stars: 0 });
  post("how was it?", at("verdict"), { itemId: f[8], ask: true });
  post("good", at("verdict"), { itemId: f[8], verdict: "good" });
  post("how was it, nonsense", at("verdict"), { itemId: f[8], verdict: "meh" });
  post("genres I like", at("preferences"), { likedGenres: ["Drama", "Comedy"] });
  post("titles I like", at("taste"), { liked: [{ imdbId: film.imdbId, title: film.title }] });
  post("one card", at("taste/answer"), { imdbId: cat[3].imdbId, title: cat[3].title, verdict: "love", n: 3 });
  post("the card back", at("taste/answer"), { imdbId: cat[3].imdbId, title: cat[3].title, verdict: null });
  post("searched", at("searches"), { q: "silent river" });
  q("searches gone", at("searches"), { m: "DELETE", b: {} });
  post("which copy", at("version"), { itemId: f[0] });
  post("which copy, none", at("version"), { itemId: "zzzzzzzzzzzz" });
  post("watched without a server", at("watched"), () => ({ reports: [{ reportId: "report-0001", label: "Silent River", played: 1200, position: 1200, duration: 6000, firstAt: Date.now() - 9e6, lastAt: Date.now() - 7e6 }, null], device: { build: "Aurora phone 2.0.1", model: "Pixel 9" } }), { app: "phone" });
  q("history then", at("watch-history"), { learn: (j, m) => { m.v.lines = j.items.map((x) => x.key); } });
  q("one line of it gone", (m) => at(`watch-history/${enc((m.v.lines || [])[0])}`), { m: "DELETE" });
  q("a new name", `/api/profiles/${w}`, { m: "PUT", b: { name: "Viewer Three" } });
  q("a name too long", `/api/profiles/${w}`, { m: "PUT", b: { name: "x".repeat(300) } });
  q("a face", `/api/profiles/${w}`, { m: "PUT", b: { avatar: "fox", color: "#3366ff", prefs: { subtitleLang: "he", autoplayNext: false } } });
  post("a face of my own, not a picture", at("avatar-image"), Buffer.from("not a picture"), { h: { "Content-Type": "image/png" } });
  post("follow a show", at("follow"), { imdbId: show.imdbId, title: "x" });
  post("send it to somebody", at("recommend"), { to: [P(1)], title: { imdbId: film.imdbId, type: "movie", title: film.title }, note: "you will like it" }, { app: "phone" });
  q("what they got", `/api/profiles/${P(1)}/household?slim=1`, { who: 1 });
  post("they do not want it", `/api/profiles/${P(1)}/household/dismiss`, { key: film.imdbId }, { who: 1 });
  post("they saw it", `/api/profiles/${P(1)}/household/seen`, {}, { who: 1 });
  post("household settings", at("household/settings"), { recommend: false });
  post("order of a series", "/api/franchises/none/order", { profile: w, order: "release" });
  post("a wish for the phone", at("offline-wishes"), { deviceId: "devicedevice1", deviceName: "Pixel 9", type: "movie", imdbId: "tt7654321", title: "Not Here", quality: "720" }, { app: "phone", learn: (j, m) => { m.v.wish = m.name(j && j.wish && j.wish.id, "wish"); } });
  q("the wish", at("offline-wishes?device=devicedevice1"), { app: "phone" });
  q("the wish, no more", (m) => at(`offline-wishes/${m.v.wish}`), { m: "DELETE", app: "phone" });
  post("a problem", "/api/reports", { text: "the sound is late", context: { itemId: f[0], build: "6.0.1" }, profile: w }, { learn: (j, m) => { m.v.report = m.name(j && j.id, "report"); } });
  post("a problem, nothing said", "/api/reports", { text: "" });
  post("used", "/api/usage", () => ({ profile: w, sid: "abcd1234", device: "tv", look: "glass", events: [{ n: "route", t: Date.now(), p: { r: "/movie/:id", ms: 40 } }] }));
  post("first picture", `/api/play-mark/${jit}`, { name: "start-up", ms: 900, steps: "open:12,frame:900" });
  post("ask for a film", "/api/downloads", { profile: w, type: "movie", title: "Not Here", year: 2020, imdbId: "tt7654321" });
  post("not any more", "/api/downloads/none/cancel", { profile: w });
  post("subtitles, wrong title", "/api/subtitles/fetch", { id: "zzzzzzzzzzzz", lang: "he" });
  post("subtitles on time?", "/api/subtitles/resync/status", { id: f[0] });
  post("goodbye", "/api/presence/bye", { clientId: "none" });
  post("a password too short", at("password"), { newPassword: "abc" });
  post("open a profile that has none", at("unlock"), {}, { learn: (j, m) => { m.name(j && j.token, "token"); m.name(j && j.session, "session after unlock"); } });
  post("everywhere out", `/api/profiles/${P(3)}/signout-everywhere`, {}, { who: 3, learn: (j, m) => { m.name(j && j.token, "token"); } });
  post("told of what was mended", at("reports/told"), {});
  post("the calendar's choice", at("calendar/save"), { imdbId: show.imdbId, on: true });
  post("where an intro is", `/api/intro/${enc(`show:${show.id}`)}`, { start: 10, end: 60, by: "Viewer 3" });
  post("where an intro is, turned round", `/api/intro/${enc(`show:${show.id}`)}`, { start: 60, end: 10 });
  post("a trailer that does not play", "/api/trailer/report", { imdbId: film.imdbId, id: "dQw4w9WgXcQ", code: 150 });
  post("another copy, please", `/api/replace/${f[0]}`, { profile: w, reason: "sound" });
  post("no other copy, please", `/api/replace/${f[0]}/cancel`, { profile: w });
  post("push to this browser", at("push"), { endpoint: "https://example.invalid/x" });
  post("an e-mail address that is none", at("email"), { email: "none" });
  post("subtitles moved", "/api/subtitles/resync", { id: f[0], sub: "none" });
  post("subtitles back", "/api/subtitles/resync/undo", { id: f[0], sub: "none" });
  q("other copies", `/api/replace/${f[0]}/sources?profile=${w}`, { types: true });
  post("a download put away", "/api/downloads/none/dismiss", { profile: w });
  post("a download seen", "/api/downloads/none/seen", { profile: w });
  post("a copy to keep, made", `/api/offline/prepare/${f[0]}?q=360`, {}, { app: "phone", types: true });
  post("a copy to keep, not made", `/api/offline/cancel/${f[0]}?q=360`, {}, { app: "phone", types: true });
  post("a wish that came true", at("offline-wishes/none/saved"), {}, { app: "phone" });
  post("the profile of this session", "/api/auth/profile-token", {}, { learn: (j, m) => { m.name(j && j.token, "token"); } });
  q("a device of mine that is none", "/api/auth/sessions/none", { m: "DELETE" });
  q("no face of my own", at("avatar-image"), { m: "DELETE" });
  q("state after all of it", at("state"));
  q("home after all of it", `/api/home?slim=1&profile=${w}`, { wait: 700 });
  // the forms a body can come in
  post("a body with a mark in front", at("rating"), `\ufeff{"itemId":"${f[9]}","stars":4}`, { h: { "Content-Type": "application/json" } });
  post("a body in another writing", at("rating"), Buffer.from(JSON.stringify({ itemId: f[9], stars: 3 }), "utf16le"), { h: { "Content-Type": "application/json; charset=utf-16le" } });
  post("a list for a body", at("rating"), [1, 2]);
  q("an unknown way to ask", at("state"), { m: "PATCH", b: {} });
  q("asked what is allowed", at("state"), { m: "OPTIONS" });

  // ---------------------------------------------------------------- children
  const K = P(kid);
  const seen = (id, who, tail = "") => {
    for (const [n, p] of [["me", "/api/me"], ["home", `/api/home?slim=1&profile=${id}`], ["films", "/api/library?slim=1&type=movie"], ["library", "/api/library"], ["state", `/api/profiles/${id}/state`], ["search", `/api/search?v=2&q=silent&profile=${id}`], ["suggest", `/api/search/suggest?v=2&q=si&profile=${id}`],
      ["trending", "/api/catalog?type=movie&category=trending&page=0"], ["popular", `/api/popular?profile=${id}`], ["film", `/api/item/${f[0]}?profile=${id}`], ["another film", `/api/item/${f[1]}?profile=${id}`], ["show", `/api/item/${show.id}?profile=${id}`], ["title page", `/api/discover/meta/movie/${film.imdbId}`],
      ["similar", `/api/discover/similar/movie/${film.imdbId}`], ["history", `/api/profiles/${id}/watch-history`], ["how it stands", `/api/profiles/${id}/child-mode`], ["status", `/api/kids/status?profile=${id}`], ["parties", `/api/party?profile=${id}`], ["the film itself", `/stream/video/${f[0]}`], ["another film itself", `/stream/video/${f[1]}`],
      ["calendar", `/api/profiles/${id}/calendar?grid=1&locale=en-GB&tz=UTC`], ["from the household", `/api/profiles/${id}/household?slim=1`]]) q(n + tail, p, { who, cut: p.startsWith("/stream") ? 1000 : 0 });
  };
  part("child", { who: kid, app: "tv" });
  seen(K, kid);
  q("home on the website", `/api/home?profile=${K}`, { app: "web" });
  q("home on the phone", `/api/home?slim=1&profile=${K}`, { app: "phone" });
  q("history, gone?", `/api/profiles/${K}/watch-history`, { m: "DELETE" });
  post("a new password?", "/api/auth/password", { newPassword: "longer than four" });
  post("leave, no passcode", "/api/kids/exit", { profile: K });
  part("turned child", { who: 1, app: "tv" });
  const c = `/api/profiles/${P(1)}/child-mode`;
  post("on, no age", c, {});
  post("on, no passcode", c, { maxAge: 12 });
  post("on, a passcode of letters", c, { maxAge: 12, newPasscode: "abcd" });
  post("on", c, { maxAge: 12, newPasscode: PASS });
  seen(P(1), 1);
  post("younger", c, { maxAge: 7 });
  q("home, younger", `/api/home?slim=1&profile=${P(1)}`);
  post("older, no passcode", c, { maxAge: 16 });
  post("older, a wrong one", c, { maxAge: 16, passcode: "0000" });
  post("older", c, { maxAge: 16, passcode: PASS });
  post("off, a wrong passcode", `${c}/off`, { passcode: "1111" });
  post("forgot it, no password here", `${c}/forgot`, { password: "x" });
  post("off", `${c}/off`, { passcode: PASS });
  q("how it stands then", c);
  q("home then", `/api/home?slim=1&profile=${P(1)}`);
  post("on again, one press", c, { maxAge: 12 });
  post("an app older than children mode leaves", "/api/kids/exit", { pin: PASS, profile: P(1) }, { app: "old" });
  post("off again", `${c}/off`, { passcode: PASS });

  // ---------------------------------------------------------------- what do we watch tonight
  // (the deck is dealt by lot, so which titles are in it, who said what to them and their pictures are too)
  part("tonight", { who: 0, app: "tv", luck: /\.session\.(deck|mine|result|chosen)\b|^\.body\._blur\b/ });
  const g = (who, rest = "") => (m) => `/api/profiles/${P(who)}/group/${m.v.group || "none"}${rest}`;
  const dev = (who) => `devicedevice${who}`;
  const two = { who: 2, app: "phone" };
  post("begin", `/api/profiles/${me}/group`, { settings: { kind: "movie", count: 5 }, role: "voter", device: dev(0), app: "tv" }, { learn: (j, m) => { m.v.group = m.name(j && j.session && j.session.code, "group"); } });
  q("as it is", g(0, `?device=${dev(0)}`));
  post("another joins", `/api/profiles/${P(2)}/group/join`, (m) => ({ code: m.v.group, role: "voter", device: dev(2), app: "phone" }), two);
  post("join what is not there", `/api/profiles/${P(2)}/group/join`, { code: "ZZZZ", device: dev(2) }, two);
  q("a title to add", g(0, `/search?q=silent&device=${dev(0)}`));
  post("deal, not the host", g(2, "/start"), { device: dev(2) }, two);
  post("deal", g(0, "/start"), { device: dev(0) }, { learn: (j, m) => { m.v.cards = ((j && j.session && j.session.deck) || []).map((x) => x.key); } });
  post("one yes", g(0, "/vote"), (m) => ({ device: dev(0), key: (m.v.cards || [])[0], verdict: "yes" }));
  post("another no", g(2, "/vote"), (m) => ({ device: dev(2), key: (m.v.cards || [])[1], verdict: "no" }), two);
  post("more time", g(0, "/extend"), { device: dev(0) });
  post("only looking on", g(0, "/role"), { device: dev(0), role: "screen" });
  post("a title of my own", g(2, "/add"), { device: dev(2), title: { id: f[2], type: "movie", title: "Golden River" } }, two);
  post("a vote on nothing", g(0, "/vote"), { device: dev(0), key: "none", verdict: "yes" });
  post("the end of it", g(0, "/finish"), { device: dev(0) });
  q("the result", g(2, `?device=${dev(2)}`), two);
  post("another one of them", g(0, "/pick"), { device: dev(0), index: 1 });
  post("this one", g(0, "/choose"), (m) => ({ device: dev(0), key: (m.v.cards || [])[0] }));
  post("again", g(0, "/again"), { device: dev(0) });
  post("other rules", g(0, "/settings"), { device: dev(0), settings: { kind: "show" } });
  post("one goes", g(2, "/leave"), { device: dev(2) }, two);
  post("I know how it goes", `/api/profiles/${me}/group/tutorial`, {});
  post("Aurora picks", g(0, "/ai"), { device: dev(0) });
  post("in the mood for", g(0, "/vibe"), { device: dev(0), moods: ["cosy"] });
  post("ask Aurora", g(0, "/ask"), { device: dev(0) });
  post("over", g(0, "/end"), { device: dev(0) });
  q("no more", g(0, `?device=${dev(0)}`));

  // ---------------------------------------------------------------- pictures
  part("picture", { who: 0, app: "tv" });
  q("covers known", "/api/library", { learn: (j, m) => { m.v.covers = ((j && j.movies) || []).map((x) => x.cover).filter((x) => /^\/img\//.test(x || "")); } });
  const cover = (i, rest = "") => (m) => { const u = (m.v.covers || [])[i] || "/img/none"; return u + (u.includes("?") ? rest.replace("?", "&") : rest); };
  q("cover", cover(0));
  for (const x of ["?w=256", "?w=480", "?w=1280", "?w=300", "?w=99999", "?w=abc", "?w=640&blur=20"]) q(`cover ${x}`, cover(1, x));
  q("cover, a browser that takes AVIF", cover(2, "?w=256"), { app: "web", h: { Accept: "image/avif,image/webp,*/*" } });
  q("cover, its tag", cover(3), { learn: (_, m, a) => { m.v["tag cover"] = m.header(a, "etag"); m.v["date cover"] = m.header(a, "last-modified"); } });
  q("cover, held already", cover(3), { h: (m) => ({ "If-None-Match": m.v["tag cover"] || '"none"' }) });
  q("cover, held since", cover(3), { h: (m) => ({ "If-Modified-Since": m.v["date cover"] || "Thu, 01 Jan 2026 00:00:00 GMT" }) });
  q("still", `/img/still/${jit}`);
  q("a frame", `/img/frame/${jit}?t=30`);
  q("a sheet of small ones", `/img/scrub/${jit}/0.jpg`);
  q("a logo that is none", "/img/meta/none.png");
  q("no such cover", "/img/zzzzzzzzzzzz");
  q("a poster from outside", "/img/poster/tt7654321?type=movie&w=256");
  q("any picture from outside", `/img/ext?u=${enc("https://example.invalid/a.jpg")}&w=256`);
  q("a picture from this very server", (m) => `/img/ext?u=${enc(`${m.url}/api/library`)}`);

  // ---------------------------------------------------------------- the film as it lies on the disk
  part("film", { who: 0, app: "tv" });
  const V = `/stream/video/${jit}`;
  q("whole", V, { learn: (_, m, a) => { m.v.size = a.body.length; m.v["tag film"] = m.header(a, "etag"); m.v["date film"] = m.header(a, "last-modified"); } });
  for (const [n, range] of Object.entries({
    "from 0": () => "bytes=0-", "one byte": () => "bytes=0-0", "two bytes": () => "bytes=0-1", "the middle": (n) => `bytes=${n >> 1}-${(n >> 1) + 1e6}`, "the last thousand": () => "bytes=-1000", "to the end": (n) => `bytes=${n - 5}-`, "past the end": (n) => `bytes=${n}-`, "further than the end": (n) => `bytes=${n - 10}-${n + 100}`,
    "turned round": () => "bytes=9-3", "two pieces": () => "bytes=0-9,20-29", nonsense: () => "bites=1", nothing: () => "bytes=-", "less than nothing": () => "bytes=-0",
  })) q(n, V, { h: (m) => ({ Range: range(m.v.size) }) });
  q("only asked about", V, { m: "HEAD" });
  q("only asked about, a piece", V, { m: "HEAD", h: { Range: "bytes=5-9" } });
  q("held already", V, { h: (m) => ({ "If-None-Match": m.v["tag film"] || '"none"' }) });
  q("held since", V, { h: (m) => ({ "If-Modified-Since": m.v["date film"] || "Thu, 01 Jan 2026 00:00:00 GMT" }) });
  q("a piece of the same", V, { h: (m) => ({ Range: "bytes=5-9", "If-Range": m.v["tag film"] || '"none"' }) });
  q("a piece of another", V, { h: { Range: "bytes=5-9", "If-Range": '"another"' }, cut: 1000 });
  q("packed", `${V}?pk=1`, { h: { Range: "bytes=0-99999" } });
  q("packed, whole", `${V}?pk=1`);
  q("a small one", `/stream/video/${f[0]}`);
  q("none", "/stream/video/zzzzzzzzzzzz");
  q("to keep", `/stream/download/${jit}`, { cut: 5000 });
  for (const i of [0, 1, 2]) q(`its own subtitles, ${i}`, `/stream/embedded/${f[0]}/${i}`);
  q("subtitles beside it", `/api/item/${f[0]}?profile=${me}`, { learn: (j, m) => { m.v.sub = (/\/stream\/subtitle\/(\w+)/.exec(JSON.stringify(j) || "") || [])[1]; } });
  q("subtitles for the living room", `/stream/airplay/${jit}/sub/0.vtt`);
  q("subtitles from nobody", "/stream/websub?p=xx&r=y");
  q("those subtitles", (m) => `/stream/subtitle/${m.v.sub || "none"}`);
  q("no such subtitles", "/stream/subtitle/zzzzzzzzzzzz");

  // ---------------------------------------------------------------- repackaged and converted (ffmpeg)
  part("piece", { who: 0, app: "web" });
  const T = `/stream/transcode/${jit}/jit/`;
  for (const [n, x] of [["as it is", "v=copy"], ["as it is, for an iPhone", "v=copy&seg=fmp4"], ["converted", "v=h264"], ["converted, for an iPhone", "v=h264&seg=fmp4"]]) {
    q(`list ${n}`, `${T}index.m3u8?${x}`, { learn: (_, m, a) => { m.v[n] = String(a.body).split(/\r?\n/).filter((l) => l && !l.startsWith("#")); m.v[`${n} head`] = (/URI="([^"]+)"/.exec(String(a.body)) || [])[1]; } });
    if (/seg=/.test(x)) q(`its head, ${n}`, (m) => `${T}${m.v[`${n} head`]}`);
    q(`first piece, ${n}`, (m) => `${T}${(m.v[n] || [])[0]}`);
    q(`a later piece, ${n}`, (m) => `${T}${(m.v[n] || []).slice(0, 5).pop()}`);
  }
  q("a size it does not have", `${T}index.m3u8?v=h264-720`);
  q("the list of lists", `${T}master.m3u8`);
  q("the list of lists for an iPhone", `${T}master.m3u8?seg=fmp4&top=h264`);
  q("a piece past the end", `${T}seg99999.ts?v=copy`);
  q("a piece that is no name", `${T}..%2f..%2fserver.js`);
  q("the first way to convert", `/stream/transcode/${jit}/20/index.m3u8?v=copy`, { types: true });
  post("goodbye to it", `${T}bye`, "", { app: "tv" });
  q("a film that is not there", "/stream/transcode/zzzzzzzzzzzz/jit/index.m3u8");
  q("the oldest way", `/stream/hls/${jit}/index.m3u8`, { types: true });
  q("a copy made ready", `/stream/prepared/${jit}`);
  q("subtitles of a download", `/stream/download/${f[0]}/sub/none`);
  q("the living room's list", `/stream/airplay/${jit}/master.m3u8?v=copy&seg=fmp4&sub=0`);
  post("a link for the living room", "/api/airplay/link", { path: `${T}index.m3u8?v=copy` }, { types: true });

  // ---------------------------------------------------------------- the open line
  part("line");
  const on = (name, who, app) => ({ on: name, open: { who, app } });
  const say = (name, what, learn) => ({ on: name, say: what, learn });
  const hello = (name, i, app, build) => say(name, { type: "hello", profile: `Viewer ${i + 1}`, profileId: P(i), app, build, model: "BRAVIA 4K", hb: 60, visible: true });
  const tvHello = hello("tv", 0, "tv", "Aurora TV 6.0.1"), phoneHello = hello("phone", 0, "phone", "Aurora phone 2.0.1");
  const talk = (name, steps) => q(name, null, { talk: steps });
  talk("a TV", [on("tv", 0, "tv"), tvHello, say("tv", { type: "party_avatar", avatar: "fox" }), say("tv", { type: "presence", visible: true }), say("tv", { type: "activity", action: "Browsing" }),
    say("tv", { type: "activity", action: "Watching", details: "Silent River", position: 10, duration: 6000, played: 5, state: "playing", rate: 1 }), say("tv", { type: "no_such_thing" }), say("tv", "{not JSON"), say("tv", { type: "party_leave" }), say("tv", { type: "party_state", playing: true, position: 1 })]);
  talk("a phone steers the TV", [on("tv", 0, "tv"), on("phone", 0, "phone"), tvHello, phoneHello,
    say("phone", { type: "remote_subscribe", profileId: me, label: "phone", remoteId: "remoteremote1" }),
    say("tv", { type: "device_announce", deviceId: "devicedevice1", name: "Living room", kind: "tv", model: "BRAVIA 4K", profileId: me, caps: { navigate: true, volume: true, playItem: true, tracks: true } }),
    say("phone", { type: "remote_subscribe", profileId: me, watch: "devicedevice1", label: "phone", remoteId: "remoteremote1" }),
    say("tv", { type: "device_state", state: { playing: true, title: "Silent River", itemId: f[0], position: 12, duration: 6000 } }),
    say("phone", { type: "remote_command", id: "press-1", deviceId: "devicedevice1", cmd: "pause", args: {} }, (msgs, m) => { const x = msgs.find((y) => y.type === "remote_command"); m.v.ref = m.name(x && x.ref, "ref"); }),
    say("tv", (m) => ({ type: "remote_ack", ref: m.v.ref, ok: true })),
    say("phone", { type: "remote_command", id: "press-2", deviceId: "devicedevice1", cmd: "explode", args: {} }), say("phone", { type: "remote_command", id: "press-3", deviceId: "nodevicehere", cmd: "pause", args: {} }), say("tv", { type: "device_leave" })]);
  talk("watching together", [on("a", 0, "tv"), on("b", 2, "phone"), hello("a", 0, "tv", "Aurora TV 6.0.1"), hello("b", 2, "phone", "Aurora phone 2.0.1"),
    say("a", { type: "party_create", item: { id: f[0], title: "Silent River", type: "movie" }, device: "devicedevice1" }, (msgs, m) => { const x = msgs.find((y) => y.type === "party_created"); m.v.party = m.name(x && x.party && x.party.code, "party"); }),
    say("b", { type: "party_join", code: "ZZZZ", device: "devicedevice2" }), say("b", (m) => ({ type: "party_join", code: m.v.party, device: "devicedevice2" })), say("a", { type: "party_state", kind: "play", playing: true, position: 5 }),
    say("b", { type: "party_react", emoji: "❤️" }), say("b", { type: "party_buffer", buffering: true, position: 5 }), say("b", { type: "party_buffer", buffering: false, position: 5 }), say("a", { type: "party_item", item: { id: f[1], title: "Broken River", type: "movie" } }),
    say("a", { type: "party_state", kind: "pause", playing: false, position: 6 }), { ask: { p: (m) => `/api/party/${m.v.party}`, who: 2, app: "phone" } }, say("a", { type: "party_leave", handover: true }), say("b", { type: "party_leave" })]);
  talk("signed out", [on("x", null, "web"), hello("x", 0, "web"), say("x", { type: "presence", visible: true }), say("x", { type: "party_create", item: { id: f[0], title: "x" } }), say("x", { type: "admin_subscribe", pw: WRONG })]);
  talk("the admin's page", [on("x", null, "web"), say("x", (m) => ({ type: "admin_subscribe", pw: m.adminPassword }))]);
  q("an upgrade to nowhere", null, { raw: "GET /nothere HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n" });
  q("no HTTP at all", null, { raw: "hello\r\n\r\n" });
  q("two questions on one line", null, { raw: "GET /api/ping HTTP/1.1\r\nHost: x\r\n\r\nGET /robots.txt HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n" });
  q("a header too long", null, { raw: `GET /api/ping HTTP/1.1\r\nHost: x\r\nX-Long: ${"y".repeat(40000)}\r\n\r\n` });

  // ---------------------------------------------------------------- the admin, and Clipwave
  part("admin", { who: "admin", app: "web" });
  const measured = /^(home|overview|activity|stores|tv-app|phone-app|backups|remote|alerts|usage|health|metrics|logs|server|encoding|healer|analytics|telemetry)$/;
  for (const n of ["home", "overview", "activity", "people", "titles", `titles/${f[0]}`, "backups", "reports", "uploads", "library/freeup", "aria2-limits", "stores", "tv-app", "phone-app", "alerts", "actions", "overnight", "remote", "sessions", "usage", "clipwave/tokens", "health", "metrics", "logs", "server", "encoding", "healer", "analytics", "telemetry"]) q(n, `/api/admin/${n}`, { types: measured.test(n), luck: /^\.body\.load\.startFirst\.stats\.why\./ }); // (that one counts by reason, and a reason is there once it has happened)
  q("a wrong password", "/api/admin/overview", { who: null, h: { "X-Admin-Password": WRONG } });
  post("a ban without an address", "/api/admin/ban", {});
  post("a ban taken back", "/api/admin/unban", { ip: "192.0.2.7" });
  const person = (rest) => `/api/admin/profiles/${P(4)}/${rest}`;
  post("a profile shut", person("lock"), { locked: true });
  q("a profile shut, its state", `/api/profiles/${P(4)}/state`, { who: 4 });
  post("a profile open", person("lock"), { locked: false });
  post("a child, by the admin", person("child-mode"), { maxAge: 7 });
  q("a child, by the admin, its home", `/api/home?slim=1&profile=${P(4)}`, { who: 4, app: "tv" });
  post("a child no more", person("child-mode"), { on: false });
  post("a code to come back", person("reset-code"), {}, { learn: (j, m) => { m.name(j && j.code, "reset code"); m.name(j && String(j.code).replace(/\W/g, ""), "reset code"); } });
  post("a password must be new", person("force-reset"), {});
  post("a password may stay", person("force-reset"), { on: false });
  post("a password by the admin", `/api/admin/signin/${P(4)}/password`, { newPassword: "made up for this" });
  post("a password too short, by the admin", `/api/admin/signin/${P(4)}/password`, { newPassword: "abc" });
  post("signed out by the admin", person("kick"), {});
  q("signed out by the admin, its state", `/api/profiles/${P(4)}/state`, { who: 4 });
  post("a request that is none, yes", "/api/admin/profile-requests/none/approve", {});
  post("a request that is none, no", "/api/admin/profile-requests/none/reject", {});
  post("a reset that is none", "/api/admin/reset-requests/none/approve", {});
  post("a PIN for the household", "/api/admin/kids-pin", { pin: PASS });
  post("no PIN", "/api/admin/kids-pin", { pin: null });
  post("a reset that is none, no", "/api/admin/reset-requests/none/decline", {});
  for (const n of ["approve", "decline", "cancel"]) post(`a download that is none, ${n}`, `/api/admin/downloads/none/${n}`, {});
  post("an error that is known", "/api/admin/telemetry/errors/none/state", { state: "known" });
  post("the stores that were mended, seen", "/api/admin/stores/ack", {});
  post("this film stays", "/api/admin/library/keep", { id: f[0], on: true });
  post("a report closed", (m) => `/api/admin/reports/${m.v.report || "none"}/status`, { status: "closed" }, { needs: "write: a problem" });
  q("a report gone", (m) => `/api/admin/reports/${m.v.report || "none"}`, { m: "DELETE" });
  post("the library again", "/api/admin/rescan", {});
  post("a message to all", "/api/admin/broadcast", { message: "Dinner" });
  post("Clipwave, a key", "/api/admin/clipwave/tokens", { name: "test" }, { learn: (j, m) => { m.v.key = m.name(j && j.token, "key"); m.v.keyId = m.name(j && j.entry && j.entry.id, "key id"); m.name(j && j.entry && j.entry.start, "head of the key"); if (j && j.token) for (const n of [4, 6, 8]) { m.name(j.token.slice(-n), "end of the key"); m.name(j.token.slice(0, n), "head of the key"); } } });
  const bearer = (more) => (m) => ({ Authorization: `Bearer ${m.v.key}`, ...more });
  part("clipwave", { who: null, app: "none", h: bearer() });
  for (const p of ["/ping", "/library?type=movie&limit=20", "/library?type=show&sort=title&order=desc", "/search?q=silent&limit=5", "/search?q=", `/shows/${show.id}/episodes?season=1`, `/items/${f[0]}`, `/items/${e[0]}`, "/items/zzzzzzzzzzzz", `/items/${jit}/poster?w=320`, `/items/${jit}/clip?start=0&end=9999`, "/nothing"]) q(p.replace(show.id, "<show>").replace(f[0], "<film>").replace(e[0], "<episode>").replace(jit, "<film>"), `/clipwave/v1${p}`, p === `/items/${f[0]}` ? { learn: (j, m) => { m.v.track = (((j && (j.item || j)).subtitles || [])[0] || {}).id; } } : {});
  q("subtitles of the film", (m) => `/clipwave/v1/items/${f[0]}/subtitles/${enc(m.v.track || "none")}`);
  q("the sound of the film", `/clipwave/v1/items/${jit}/audio`, { types: true }); // (an Ogg stream's number is drawn by lot)
  q("a piece of the file", `/clipwave/v1/items/${jit}/file`, { h: bearer({ Range: "bytes=100-199" }) });
  part("admin", { who: "admin", app: "web" });
  q("Clipwave, the key gone", (m) => `/api/admin/clipwave/tokens/${m.v.keyId}`, { m: "DELETE" });

  // ---------------------------------------------------------------- the same house with its door open
  post("the door open", "/api/admin/auth-mode", { mode: "open" });
  part("open house", { who: null, app: "tv", needs: "admin: the door open" });
  for (const [n, p] of [["me", "/api/me"], ["server-info", "/api/server-info"], ["profiles", "/api/profiles"], ["home", `/api/home?slim=1&profile=${me}`], ["library", "/api/library?slim=1&type=movie"], ["state", `/api/profiles/${me}/state`], ["a child's home", `/api/home?slim=1&profile=${K}`], ["a child's film", `/api/item/${f[0]}?profile=${K}`], ["film", `/api/item/${f[0]}?profile=${me}`],
    ["the film itself", `/stream/video/${f[0]}`], ["may it have a sign-in?", `/api/auth/claimable/${me}`], ["no such profile", "/api/profiles/nobody/state"], ["search", `/api/search?v=2&q=silent&profile=${me}`]]) q(n, p, { cut: p.startsWith("/stream") ? 1000 : 0 });
  post("open a profile, no PIN", `/api/profiles/${me}/unlock`, {});
  post("open a profile", `/api/profiles/${me}/unlock`, { pin: PASS }, { learn: (j, m) => { m.name(j && j.token, "token"); m.name(j && j.session, "session after unlock"); } });
  post("ask for a profile", "/api/profiles", { name: "New One", realName: "New One", password: "made up for this" }, { learn: (j, m) => { m.v.request = m.name(j && j.request && j.request.id, "request"); }, luck: /\.(color|avatar)$/ });
  post("into the child's", "/api/kids/enter", { profile: K }, { app: "web" });
  part("admin", { who: "admin", app: "web" });
  post("a new one, yes", (m) => `/api/admin/profile-requests/${m.v.request || "none"}/approve`, {}, { needs: "open house: ask for a profile", learn: (j, m) => { m.v.fresh = m.name(j && (j.id || (j.profile && j.profile.id)), "new profile"); }, luck: /\.(color|avatar)$/ });
  q("a new one, its home", (m) => `/api/home?slim=1&profile=${m.v.fresh}`, { who: null, app: "tv" });
  q("a profile that is none, gone", "/api/profiles/none", { m: "DELETE" });
  q("a new one, gone again", (m) => `/api/admin/profiles/${m.v.fresh || "none"}`, { m: "DELETE" });
  post("the door shut", "/api/admin/auth-mode", { mode: "closed" });
  return out;
};
