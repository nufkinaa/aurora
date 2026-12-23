#!/usr/bin/env node
// Every picture of Aurora that the public sees (the /install page, README.md),
// made in one go on a private, throwaway server (scripts/ui-test-server.js: its
// own folder, a free port, no network) with invented films (catalogue.js),
// pictures painted for them (paint.py) and made-up people. Never the live
// server, never anyone's data.
//
//   node tools/install-page/make.js                      home, title, player
//   node tools/install-page/make.js --tv 192.168.1.20:5555 --phone emulator-5556
//                                                        and the two apps
//   --only home,title   just these       --keep   leave the server up to look around
//
// It writes public/install/<name>-wide.webp, <name>-wide-<width>.avif and, for a
// phone, <name>-tall-<width>.avif: the page shows a picture once its file is
// there (PICTURES in src/lib/installpage.js). And docs/readme/aurora.webp, all
// the pictures there are on one sheet, for README.md.
//
// --tv / --phone: the device's adb name, with a QA build of the app on it (one
// that talks to 127.0.0.1:4000: this points that at the private server while it
// takes the picture), or a screenshot you have, as a .png.
//
// Needs Python 3 with Pillow, numpy and scipy, ffmpeg and Chrome. The first run
// paints for about ten minutes; everything is kept in .cache.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");
const { chromium } = require("playwright-core");

const REPO = path.join(__dirname, "..", "..");
const server = require(path.join(REPO, "scripts", "ui-test-server.js"));
const cat = require("./catalogue");

const CACHE = path.join(__dirname, ".cache");
const RAW = path.join(CACHE, "raw");
const OUT = path.join(REPO, "public", "install");
const TITLES = JSON.stringify(cat.artList());
// (a change to the painter or to a picture's description is a new folder)
const KEY = crypto.createHash("md5").update(TITLES).update(fs.readFileSync(path.join(__dirname, "paint.py"), "utf8").replace(/\r/g, "")).digest("hex").slice(0, 8);
const ART = path.join(CACHE, `art-${KEY}`);
const MEDIA = path.join(CACHE, `media-${KEY}`);
const arg = (n, d = null) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const ONLY = arg("only") ? new Set(arg("only").split(",")) : new Set(["home", "title", "player", arg("tv") && "tv", arg("phone") && "phone"]);
const want = (name) => ONLY.has(name);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log("[pictures]", ...a);

// ---------- artwork ----------
const ensureArt = () => {
  if (fs.existsSync(path.join(ART, ".ready"))) return;
  fs.mkdirSync(CACHE, { recursive: true });
  for (const old of fs.readdirSync(CACHE)) if (/^(art|media)-/.test(old)) fs.rmSync(path.join(CACHE, old), { recursive: true, force: true });
  const list = path.join(CACHE, "titles.json");
  fs.writeFileSync(list, TITLES);
  log("painting the films…");
  const r = spawnSync(process.platform === "win32" ? "python" : "python3", [path.join(__dirname, "paint.py"), ART, list], { stdio: "inherit" });
  if (r.status !== 0) throw new Error("paint.py failed (needs Python 3 with Pillow, numpy and scipy)");
};

// ---------- the library: four films and a show, made from the artwork ----------
const film = (name) => cat.CATALOGUE.movie.find((m) => m.name === name);
const show = (name) => cat.CATALOGUE.series.find((m) => m.name === name);
// (lengths that read like films: the pictures are a still frame, so a film of
// an hour and a half is a few megabytes)
const LIB_FILMS = [["Northbound", 104], ["Copper Sky", 97], ["Salt & Ember", 112], ["The Long Signal", 121]].map(([n, min]) => ({ ...film(n), seconds: min * 60 }));
const EPISODE_S = 48 * 60;
const LIB_SHOW = show("Glass Harbour");
const year = (m) => parseInt(m.releaseInfo, 10);
const LINES = [
  "You kept the light burning every night.", "Even when no ships came?", "Especially then.",
  "The logbook doesn't lie, Elin.", "Then who wrote tomorrow's date in it?", "Look — the tide's turning early.",
  "Ten years on this rock and I've never seen the sea this still.", "Something's out there.", "Ring the bell. Now.",
  "If the storm comes from the north, we lose the boats.", "Then we don't lose the light.", "Come up to the gallery. You'll want to see this.",
  "That's not a ship.", "No. It's waiting.", "Keep the lamp turning. Whatever happens.",
  "I read the last page.", "And?", "It's in your handwriting.",
  "We could leave on the morning ferry.", "And who would keep the light?",
  "You hear that?", "The fog horn from the mainland. Two short, one long.", "That's the signal for us.",
  "Hold the rope!", "I've got you.", "Don't let go.", "Never.", "Morning, keeper.", "Morning.", "The sea is quiet now.",
];
const srt = (seconds) => {
  const two = (n) => String(Math.floor(n)).padStart(2, "0");
  const t = (s) => `${two(s / 3600)}:${two((s % 3600) / 60)}:${two(s % 60)},${s % 1 ? "500" : "000"}`;
  let out = "";
  let n = 1;
  for (let s = 1; s + 2.2 <= seconds; s += 3, n++) out += `${n}\n${t(s)} --> ${t(s + 2.5)}\n${LINES[(n - 1) % LINES.length]}\n\n`;
  return out;
};
const ff = (args) => {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { encoding: "utf-8", windowsHide: true });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr}`);
};
// the title's backdrop as a 1080p film: H.264 + AAC. A still picture, so one
// minute is made and repeated (stream copy) to a feature's length — a few
// seconds of work and ~7 MB per ten minutes instead of an hour of encoding.
const video = (backdrop, out, seconds) => {
  const unit = `${out}.unit.mp4`;
  ff([
    "-loop", "1", "-framerate", "5", "-i", backdrop,
    "-f", "lavfi", "-i", "anoisesrc=color=brown:amplitude=0.02:sample_rate=24000:duration=60",
    "-map", "0:v", "-map", "1:a", "-t", "60", "-vf", "scale=1920:1080,gblur=sigma=0.8,format=yuv420p",
    "-c:v", "libx264", "-preset", "ultrafast", "-tune", "stillimage", "-crf", "30", "-g", "150", "-keyint_min", "150", "-sc_threshold", "0",
    "-c:a", "aac", "-b:a", "24k", "-ac", "1", unit,
  ]);
  const list = `${out}.txt`;
  const name = path.basename(unit); // (the list sits beside it: a plain name, no quoting)
  fs.writeFileSync(list, Array.from({ length: Math.ceil(seconds / 60) }, () => `file '${name.replace(/'/g, "")}'`).join("\n"));
  ff(["-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-t", String(seconds), "-metadata:s:a:0", "language=eng", "-movflags", "+faststart", out]);
  fs.rmSync(unit);
  fs.rmSync(list);
};
const ensureMedia = () => {
  if (fs.existsSync(path.join(MEDIA, ".ready"))) return;
  fs.rmSync(MEDIA, { recursive: true, force: true });
  log("making the library…");
  for (const [i, m] of LIB_FILMS.entries()) {
    const dir = path.join(MEDIA, "movies", `${m.name} (${year(m)})`);
    fs.mkdirSync(dir, { recursive: true });
    const base = path.join(dir, `${m.name} (${year(m)})`);
    video(path.join(ART, `backdrop-${m.id}.jpg`), `${base}.mp4`, m.seconds);
    fs.writeFileSync(`${base}.English.srt`, srt(m.seconds));
    fs.copyFileSync(path.join(ART, `poster-${m.id}.jpg`), path.join(dir, "cover.jpg"));
  }
  const sdir = path.join(MEDIA, "shows", LIB_SHOW.name, "Season 1");
  fs.mkdirSync(sdir, { recursive: true });
  for (let e = 1; e <= 3; e++) {
    const base = path.join(sdir, `${LIB_SHOW.name} S01E0${e}`);
    // each episode its own picture (another title's world), the show's poster on the show
    const world = [LIB_SHOW, show("After the Tide"), show("Brightwater")][e - 1];
    video(path.join(ART, `backdrop-${world.id}.jpg`), `${base}.mp4`, EPISODE_S);
    fs.writeFileSync(`${base}.English.srt`, srt(EPISODE_S));
  }
  fs.copyFileSync(path.join(ART, `poster-${LIB_SHOW.id}.jpg`), path.join(MEDIA, "shows", LIB_SHOW.name, "cover.jpg"));
  fs.writeFileSync(path.join(MEDIA, ".ready"), "ok");
};

// ---------- the instance ----------
const PEOPLE = [
  { name: "Dana", avatar: "🦊", color: "#8b7bff" },
  { name: "Avi", avatar: "🧸", color: "#38b26c" },
  { name: "Noa", avatar: "🦉", color: "#7a5cd6" },
  { name: "Ben", avatar: "🐧", color: "#2c9fe0" },
];

const boot = async () => {
  ensureArt();
  ensureMedia();
  const at = Date.now();
  const imdbMap = {};
  for (const m of LIB_FILMS) imdbMap[`movie|${m.name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}|${year(m)}`] = { imdbId: m.id, at };
  imdbMap[`show|${LIB_SHOW.name.toLowerCase()}|`] = { imdbId: LIB_SHOW.id, at };
  const srv = await server.start({
    preload: [path.join(__dirname, "fixture-preload.js")],
    env: { IP_ART_DIR: ART, IP_CATALOGUE: path.join(__dirname, "catalogue.js") },
    // (profiles.json empty: no default profile — only the made-up people below)
    seed: { "cache/discover.json": cat.discoverSeed(), "imdb-map.json": imdbMap, "settings.json": {}, "profiles.json": { profiles: [], state: {} } },
    config: { onlineMetadata: true },
  });
  const call = async (method, url, body, headers = {}) => {
    const res = await fetch(srv.url + url, {
      method,
      headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    let json = null;
    try { json = await res.json(); } catch {}
    if (res.status >= 300) throw new Error(`${method} ${url} -> ${res.status} ${JSON.stringify(json)}`);
    return json;
  };
  const admin = { "X-Admin-Password": srv.adminPassword };

  // the test library out, ours in
  for (const kind of ["movies", "shows"]) {
    // (the server may still be reading a file it just found: Windows refuses
    // to delete an open one, so ask again for a while)
    for (const e of fs.readdirSync(srv.library[kind])) {
      for (let i = 0; ; i++) {
        try { fs.rmSync(path.join(srv.library[kind], e), { recursive: true, force: true }); break; } catch (err) {
          if (i > 60) throw err;
          await sleep(500);
        }
      }
    }
    fs.cpSync(path.join(MEDIA, kind), srv.library[kind], { recursive: true });
  }
  await call("POST", "/api/admin/rescan", {}, admin);
  for (let i = 0; ; i++) {
    const lib = await call("GET", "/api/library");
    if (lib.movies.length === LIB_FILMS.length && lib.movies.every((m) => m.duration > 0) && lib.shows.length === 1 && lib.shows[0].title === LIB_SHOW.name) break;
    if (i > 200) throw new Error("the library did not settle: " + JSON.stringify(lib.movies.map((m) => m.title)));
    await sleep(250);
  }
  const library = await call("GET", "/api/library");
  const libFilm = (name) => library.movies.find((m) => m.title === name);
  const showItem = await call("GET", `/api/item/${library.shows[0].id}`);
  const eps = showItem.seasons[0].episodes;

  // the people
  const people = {};
  for (const p of PEOPLE) {
    const { request } = await call("POST", "/api/profiles", { name: p.name, password: `pass-${p.name}`, realName: p.name, avatar: p.avatar, color: p.color });
    const made = await call("POST", `/api/admin/profile-requests/${request.id}/approve`, {}, admin);
    const { token } = await call("POST", `/api/profiles/${made.id}/unlock`, { password: `pass-${p.name}` });
    const h = { "X-Profile-Token": token };
    await call("PUT", `/api/profiles/${made.id}`, { lookNoticeSeen: true, look: "glass", avatar: p.avatar, color: p.color }, h);
    await call("POST", `/api/profiles/${made.id}/password`, { newPassword: "", currentPassword: `pass-${p.name}` }, h);
    people[p.name] = { id: made.id, name: p.name };
  }
  const dana = people.Dana;
  // a lived-in Dana: half-watched, a list, ratings, liked genres
  await call("POST", `/api/profiles/${dana.id}/progress`, { itemId: libFilm("Salt & Ember").id, position: 1500, duration: 112 * 60 });
  await call("POST", `/api/profiles/${dana.id}/progress`, { itemId: libFilm("The Long Signal").id, position: 3720, duration: 121 * 60 });
  await call("POST", `/api/profiles/${dana.id}/progress`, { itemId: eps[1].id, position: 1260, duration: EPISODE_S });
  await call("POST", `/api/profiles/${dana.id}/progress`, { itemId: libFilm("Copper Sky").id, position: 3960, duration: 97 * 60 });
  for (const m of [...cat.CATALOGUE.movie.slice(4, 12), ...cat.CATALOGUE.series.slice(2, 8)]) {
    await call("POST", `/api/profiles/${dana.id}/watchlist`, { add: true, stream: { imdbId: m.id, type: m.type === "series" ? "show" : "movie", title: m.name, poster: m.poster, year: year(m) } });
  }
  for (const [i, m] of cat.CATALOGUE.movie.slice(26, 32).entries()) await call("POST", `/api/profiles/${dana.id}/rating`, { itemId: m.id, stars: i % 2 ? 5 : 4 });
  await call("POST", `/api/profiles/${dana.id}/preferences`, { likedGenres: ["Drama", "Sci-Fi", "Mystery"] });
  // the household recommends
  const rec = async (from, m, note) => {
    const r = await call("POST", `/api/profiles/${people[from].id}/recommend`, {
      to: [dana.id], note,
      title: m.libId ? { id: m.libId } : { imdbId: m.id, type: m.type === "series" ? "show" : "movie", title: m.name, year: year(m), poster: m.poster },
    });
    if (!r.sent || !r.sent.length) log(`recommend ${m.name} from ${from}: ${r.line}`);
  };
  await rec("Avi", { ...film("Copper Sky"), libId: libFilm("Copper Sky").id }, "That ending. You'll want to talk about it.");
  await rec("Noa", { ...film("Copper Sky"), libId: libFilm("Copper Sky").id }, "");
  await rec("Noa", film("Velvet Hour"), "The piano scene!");
  await rec("Ben", show("Halcyon Drift"), "");
  await rec("Avi", film("The Summit Hotel"), "");
  await rec("Ben", film("Little Comet"), "For movie night with the kids");
  await rec("Noa", show("The Night Kitchen"), "");

  // warm Home the way a server that has been up a while has it
  for (let i = 0; i < 3; i++) { await call("GET", `/api/home?profile=${dana.id}`); await sleep(600); }
  return {
    srv, call, admin, people,
    lib: { films: Object.fromEntries(LIB_FILMS.map((m) => [m.name, libFilm(m.name)])), show: showItem, eps },
  };
};

// ---------- the browser ----------
const UA_PHONE = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const DESKTOP = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };
const PHONE = { viewport: { width: 390, height: 640 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: UA_PHONE };

const newPage = async (browser, env, device, profile) => {
  const context = await browser.newContext({ ...device, serviceWorkers: "block" });
  await context.route((url) => url.origin !== env.srv.url && /^https?:$/.test(url.protocol), (route) => route.fulfill({ status: 404, body: "" }).catch(() => {}));
  await context.addInitScript(({ id, version }) => {
    try {
      if (sessionStorage.getItem("ip-seeded")) return;
      sessionStorage.setItem("ip-seeded", "1");
      localStorage.setItem("aurora-profile", id);
      localStorage.setItem("aurora-look", "glass");
      localStorage.setItem("aurora-kbd-hint", "1");
      localStorage.setItem("aurora-nav-hinted", "1");
      localStorage.setItem("aurora-seen-version", version);
      localStorage.setItem(`aurora.wrappedPromo.hidden.${id}`, "1");
    } catch {}
    // the clock: a calm evening (the greeting, the NEW tags)
    const RealDate = Date;
    const t0 = RealDate.now();
    const fixed = new RealDate("2026-10-24T20:40:00").getTime();
    class FakeDate extends RealDate {
      constructor(...a) { if (a.length) super(...a); else super(fixed + (RealDate.now() - t0)); }
      static now() { return fixed + (RealDate.now() - t0); }
    }
    window.Date = FakeDate;
  }, { id: profile.id, version: require(path.join(REPO, "package.json")).version });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on("pageerror", (e) => log("pageerror:", String(e).slice(0, 200)));
  return { context, page };
};

const settle = async (page, ms = 900) => {
  await page.waitForLoadState("networkidle").catch(() => {});
  // every picture in view has arrived
  await page.waitForFunction(() => [...document.images].filter((i) => { const r = i.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.width > 0; }).every((i) => i.complete), null, { timeout: 15000 }).catch(() => {});
  await sleep(ms);
};
const open = async (page, env, hash, selector = "#app .screen, #app .player") => {
  if (!page.url().startsWith(env.srv.url)) await page.goto(`${env.srv.url}/${hash}`, { waitUntil: "domcontentloaded" });
  else await page.evaluate((h) => { location.hash = h; }, hash);
  await page.waitForSelector(selector, { timeout: 30000 });
};
const shot = async (page, name, opts = {}) => {
  fs.mkdirSync(RAW, { recursive: true });
  await page.screenshot({ path: path.join(RAW, `${name}.png`), ...opts });
  log("wrote", name);
};
const playing = (page, min = 0.5) => page.waitForFunction((min) => {
  const v = document.querySelector(".player video");
  return v && !v.paused && v.readyState >= 2 && v.currentTime > min;
}, min, { timeout: 30000 });
const seekTo = (page, t) => page.evaluate((t) => { const v = document.querySelector(".player video"); v.currentTime = t; }, t);
const pauseAt = async (page, t) => {
  await seekTo(page, t);
  await page.waitForFunction((t) => { const v = document.querySelector(".player video"); return v && Math.abs(v.currentTime - t) < 1.5 && v.readyState >= 2; }, t);
  await page.evaluate(() => document.querySelector(".player video").pause());
};

// ---------- the apps, on a real device ----------
const adb = (serial, ...args) => {
  const r = spawnSync("adb", ["-s", serial, ...args], { maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  if (r.status !== 0) throw new Error(`adb ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
};
const fromDevice = async (name, target, port) => {
  const file = path.join(RAW, `${name}-wide.png`);
  if (/\.png$/i.test(target)) return fs.copyFileSync(target, file);
  const app = name === "tv" ? "com.auroratv" : "com.aurora.phone";
  adb(target, "reverse", "tcp:4000", `tcp:${port}`);
  try {
    adb(target, "shell", "am", "force-stop", app);
    adb(target, "shell", "monkey", "-p", app, "-c", `android.intent.category.${name === "tv" ? "LEANBACK_" : ""}LAUNCHER`, "1");
    await sleep(15000);
    // "Who's watching?": Dana. A TV has no taps: hers is the face below the one the remote starts on.
    let at = null;
    if (name === "tv") for (const key of ["20", "23"]) { adb(target, "shell", "input", "keyevent", key); await sleep(700); }
    else try { at = /text="Dana"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(String(adb(target, "exec-out", "uiautomator", "dump", "/dev/tty"))); } catch {}
    if (at) adb(target, "shell", "input", "tap", String((+at[1] + +at[3]) / 2), String((+at[2] + +at[4]) / 2));
    await sleep(8000); // (after ten seconds Home goes on to another title)
    fs.writeFileSync(file, adb(target, "exec-out", "screencap", "-p"));
    log("wrote", `${name}-wide`);
  } finally {
    adb(target, "shell", "am", "force-stop", app);
    adb(target, "reverse", "--remove", "tcp:4000");
  }
};

// ---------- for the web ----------
const WIDE = [480, 800, 1280, 1920];
const TALL = [420, 840];
const publish = (name) => {
  fs.mkdirSync(OUT, { recursive: true });
  const crop = name === "phone" ? "crop=iw:min(ih\\,iw/0.6):0:0," : ""; // (a phone's screen from the top, as tall as its neighbour)
  const avif = (raw, w, out) => ff(["-i", raw, "-vf", `${crop}scale=${w}:-2:flags=lanczos,format=yuv420p`, "-c:v", "libaom-av1", "-still-picture", "1", "-crf", w >= 1000 ? "24" : "22", "-b:v", "0", "-cpu-used", "4", out]);
  const wide = path.join(RAW, `${name}-wide.png`);
  for (const w of name === "phone" ? [480, 800] : WIDE) avif(wide, w, path.join(OUT, `${name}-wide-${w}.avif`));
  ff(["-i", wide, "-vf", `${crop}scale=${name === "phone" ? 800 : 1280}:-2:flags=lanczos`, "-c:v", "libwebp", "-quality", "82", "-compression_level", "6", path.join(OUT, `${name}-wide.webp`)]);
  const tall = path.join(RAW, `${name}-tall.png`);
  if (fs.existsSync(tall)) for (const w of TALL) avif(tall, w, path.join(OUT, `${name}-tall-${w}.avif`));
  log(name, fs.readdirSync(OUT).filter((f) => f.startsWith(`${name}-`)).map((f) => `${f} ${Math.round(fs.statSync(path.join(OUT, f)).size / 1024)} KB`).join(", "));
};

// README.md's one picture: the screens on a sheet, each row as wide as the next.
const sheet = async (browser) => {
  const rows = [["home-wide", "home-tall"], ["title-wide", "player-wide"], ["tv-wide", "phone-wide"]].map((row) => row.filter((n) => fs.existsSync(path.join(RAW, `${n}.png`)))).filter((row) => row.length);
  const ratio = { wide: 1.6, tall: PHONE.viewport.width / PHONE.viewport.height, player: 16 / 9, tv: 16 / 9, phone: 0.6 };
  const html = `<style>body{margin:0;width:1600px}div{display:flex;gap:24px;margin-bottom:24px}div:last-child{margin:0}i{min-width:0;border-radius:16px;background:0 0/cover}</style>${rows.map((row) => `<div>${row.map((n) => {
    const r = ratio[n.split("-")[0]] || ratio[n.split("-")[1]];
    return `<i style="flex:${r};aspect-ratio:${r};background-image:url(data:image/png;base64,${fs.readFileSync(path.join(RAW, `${n}.png`)).toString("base64")})"></i>`;
  }).join("")}</div>`).join("")}`;
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  await page.setContent(html, { waitUntil: "load" });
  const png = path.join(RAW, "sheet.png");
  await page.screenshot({ path: png, fullPage: true, omitBackground: true });
  await page.close();
  ff(["-i", png, "-c:v", "libwebp", "-quality", "86", "-compression_level", "6", path.join(REPO, "docs", "readme", "aurora.webp")]);
  log("wrote docs/readme/aurora.webp");
};

const main = async () => {
  const env = await boot();
  log("instance up at", env.srv.url);
  const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio", "--force-color-profile=srgb", "--disable-features=Translate,MediaRouter"] });
  const dana = env.people.Dana;
  const { films, show } = env.lib;
  try {
    // the same screen twice: on a computer, and on a phone
    for (const [name, hash] of [["home", "#/"], ["title", `#/show/${show.id}`]]) {
      if (!want(name)) continue;
      for (const [kind, device] of [["wide", DESKTOP], ["tall", PHONE]]) {
        const { context, page } = await newPage(browser, env, device, dana);
        await open(page, env, hash);
        await settle(page, 2600);
        await shot(page, `${name}-${kind}`);
        await context.close();
      }
    }
    if (want("player")) {
      const { context, page } = await newPage(browser, env, { ...DESKTOP, viewport: { width: 1440, height: 810 } }, dana);
      await open(page, env, "#/movies");
      await open(page, env, `#/play/${films["Salt & Ember"].id}`, "#app .player video");
      await playing(page);
      await pauseAt(page, 4184.2);
      await sleep(700);
      await page.evaluate(() => document.activeElement.blur());
      await page.mouse.move(700, 420);
      await page.mouse.move(720, 430);
      await sleep(900);
      await shot(page, "player-wide");
      await context.close();
    }
    for (const name of ["tv", "phone"]) if (want(name) && arg(name)) await fromDevice(name, arg(name), env.srv.port);
    for (const name of ONLY) if (name) publish(name);
    await sheet(browser);
  } finally {
    await browser.close();
    if (process.argv.includes("--keep")) {
      log(`keeping the instance: ${env.srv.url} (Dana ${dana.id}) — CTRL-C ends it`);
      await new Promise(() => {});
    }
    await env.srv.stop();
  }
};

main().catch((e) => { console.error(e.stack || e); process.exit(1); });
