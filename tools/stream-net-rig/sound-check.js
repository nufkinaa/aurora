#!/usr/bin/env node
// What sound reaches the viewer (streaming round 3, docs/qa/streaming-round-3/web.md):
// a private instance of this tree (or --tree), the rig's films, real Chrome
// playing a title through the website's player — and then
//   • ffprobe of the first media segments the PLAYER fetched (their codec,
//     channels, layout and rate, read from the bytes the browser received);
//   • in the page, the decoded sound itself: the element's sound split into
//     its channels (Web Audio), and how many of them carry signal — proof
//     that the browser decoded what it was sent, not only that it was sent;
//   • the stream URLs the player asked for (did they carry &snd=mc?).
//
//   node tools/stream-net-rig/sound-check.js --titles hevc,mp4,jit [--flavour web|android|iphone]
//        [--set aurora-surround=0] [--tree E:/frozen/master] [--path ladder|single|offset] [--watch 25]
//   --path: which stream to make the player use (default: whatever it chooses)
//     ladder  localStorage aurora-ladder-first=1 (the master playlist)
//     offset  the old offset copy (remux.js): the player's jit is refused
//
// Prints one JSON line per title. Needs Chrome, ffmpeg/ffprobe on PATH.
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const { launch, sleep } = require("../ttff/lib");

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 && argv[i + 1] != null && !argv[i + 1].startsWith("--") ? argv[i + 1] : d; };
const many = (n) => argv.map((a, i) => (a === `--${n}` ? argv[i + 1] : null)).filter(Boolean);
const MEDIA = String(arg("media", "E:/aurora-agents/research-stream-efficiency/media"));
const TREE = arg("tree", "");
const FLAVOUR = arg("flavour", "web");
const WATCH = Number(arg("watch", 25));
const PATHMODE = arg("path", "");
const SETS = many("set").map((kv) => { const i = kv.indexOf("="); return [kv.slice(0, i), kv.slice(i + 1)]; });
const TITLES = { mp4: "Rig Mp4", jit: "Rig Jit", hevc: "Rig Hevc", uhd: "Rig Uhd" };
const UA = {
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  android: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
};

const probe = (file) => {
  try {
    const j = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,codec_name,channels,channel_layout,bit_rate,sample_rate:format=duration,bit_rate", "-of", "json", file], { encoding: "utf8" }));
    const a = (j.streams || []).find((s) => s.codec_type === "audio");
    return a ? { codec: a.codec_name, channels: a.channels, layout: a.channel_layout || null, rate: a.sample_rate } : { codec: null };
  } catch (e) { return { error: String(e.message).split("\n")[0] }; }
};
// a segment's audio bitrate: its audio bytes over its audio duration (ffprobe counts the packets)
const audioKbps = (file) => {
  try {
    const j = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-select_streams", "a:0", "-show_entries", "packet=size,duration_time", "-of", "json", file], { encoding: "utf8", maxBuffer: 1 << 26 }));
    let bytes = 0, dur = 0;
    for (const pk of j.packets || []) { if (+pk.size > 0) { bytes += +pk.size; dur += +pk.duration_time || 0; } }
    return dur > 0 ? Math.round((bytes * 8) / dur / 1000) : null;
  } catch { return null; }
};

// In the page: the element's decoded sound, split into its channels.
const CHANNELS_IN_PAGE = async () => {
  const v = [...document.querySelectorAll(".player video")].find((x) => x.currentSrc && !x.paused) || document.querySelector(".player video");
  if (!v) return { error: "no video" };
  v.muted = false;
  v.volume = 1;
  const ctx = new AudioContext();
  await ctx.resume();
  const src = ctx.createMediaElementSource(v);
  const split = ctx.createChannelSplitter(8);
  src.channelCountMode = "max";
  src.connect(split);
  const an = [];
  for (let i = 0; i < 8; i++) { const a = ctx.createAnalyser(); a.fftSize = 2048; split.connect(a, i); an.push(a); }
  const silent = ctx.createGain(); silent.gain.value = 0; src.connect(silent); silent.connect(ctx.destination);
  const peak = new Array(8).fill(0);
  const buf = new Float32Array(2048);
  const t0 = performance.now();
  while (performance.now() - t0 < 6000) {
    for (let i = 0; i < 8; i++) { an[i].getFloatTimeDomainData(buf); for (const x of buf) peak[i] = Math.max(peak[i], Math.abs(x)); }
    await new Promise((r) => setTimeout(r, 50));
  }
  return { peaks: peak.map((p) => +p.toFixed(3)), withSignal: peak.filter((p) => p > 0.001).length, decodedBytes: v.webkitAudioDecodedByteCount || null, ct: v.currentTime };
};

const main = async () => {
  const keys = String(arg("titles", "hevc")).split(",").filter(Boolean);
  const server = require(TREE ? path.join(TREE, "scripts", "ui-test-server.js") : "../../scripts/ui-test-server");
  const browser = await launch({});
  for (const key of keys) {
    const srv = await server.start({ config: { libraries: { movies: [path.join(MEDIA, "movies")], shows: [path.join(MEDIA, "shows")] }, hwEncode: "off" } });
    let context = null;
    const out = { title: key, flavour: FLAVOUR, tree: TREE || "this", sets: SETS, path: PATHMODE || "auto" };
    try {
      const call = async (method, url, body, headers = {}) => {
        const res = await fetch(srv.url + url, { method, headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
        let json = null; try { json = await res.json(); } catch {}
        if (res.status >= 300) throw new Error(`${method} ${url} -> ${res.status}`);
        return json;
      };
      const admin = { "X-Admin-Password": srv.adminPassword };
      const name = `S${Date.now().toString(36).slice(-6)}`;
      const password = "pass-" + name.toLowerCase();
      const { request } = await call("POST", "/api/profiles", { name, password, realName: `${name} Tester`, avatar: "🦊", color: "#2c9fe0" });
      const p = await call("POST", `/api/admin/profile-requests/${request.id}/approve`, {}, admin);
      const token = (await call("POST", `/api/profiles/${p.id}/unlock`, { password })).token;
      const h = token ? { "X-Profile-Token": token } : {};
      await call("PUT", `/api/profiles/${p.id}`, { lookNoticeSeen: true }, h);
      await call("POST", `/api/profiles/${p.id}/password`, { newPassword: "", currentPassword: password }, h);
      const lib = await call("GET", "/api/library");
      const m = lib.movies.find((x) => x.title === TITLES[key]);
      if (!m) throw new Error(`${key} not in the library`);
      context = await browser.newContext({ viewport: FLAVOUR === "web" ? { width: 1280, height: 720 } : { width: 390, height: 844 }, serviceWorkers: "block", ...(UA[FLAVOUR] ? { userAgent: UA[FLAVOUR], isMobile: true, hasTouch: true } : {}) });
      const page = await context.newPage();
      const sets = [...SETS, ...(PATHMODE === "ladder" ? [["aurora-ladder-first", "1"]] : [])];
      await page.addInitScript(({ id, sets }) => {
        try {
          if (sessionStorage.getItem("snd-seeded")) return;
          sessionStorage.setItem("snd-seeded", "1");
          localStorage.setItem("aurora-profile", id);
          localStorage.setItem("aurora-kbd-hint", "1");
          localStorage.setItem("aurora-nav-hinted", "1");
          for (const [k, v] of sets) localStorage.setItem(k, v);
        } catch {}
      }, { id: p.id, sets });
      if (PATHMODE === "offset") await page.route(/\/jit\/(master|index)\.m3u8/, (r) => r.fulfill({ status: 404, body: "No usable index in this file" }));
      const segs = [];
      const urls = [];
      page.on("response", async (res) => {
        const u = res.url();
        if (/\.m3u8/.test(u) || /\/stream\/video\//.test(u)) urls.push(u.replace(/^https?:\/\/[^/]+/, ""));
        if (!/seg\d{5}\.(ts|m4s)|init\.mp4/.test(u) || res.status() !== 200) return;
        try { const b = await res.body(); segs.push({ url: u.replace(/^https?:\/\/[^/]+/, ""), bytes: b }); } catch {}
      });
      await page.goto(`${srv.url}/#/movie/${m.id}`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector(".detail-actions > .btn-primary", { timeout: 60000 });
      await sleep(1500);
      await page.click(".detail-actions > .btn-primary");
      await sleep(WATCH * 1000);
      out.urls = [...new Set(urls)].slice(0, 8);
      out.inPage = await page.evaluate(CHANNELS_IN_PAGE).catch((e) => ({ error: String(e.message).split("\n")[0] }));
      // the first two media segments the player received (with the init, for fMP4)
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sndchk-"));
      const init = segs.find((s) => /init\.mp4/.test(s.url));
      out.segments = segs.filter((s) => !/init\.mp4/.test(s.url)).slice(0, 2).map((s, i) => {
        const f = path.join(dir, `s${i}${/\.m4s/.test(s.url) ? ".mp4" : ".ts"}`);
        fs.writeFileSync(f, init ? Buffer.concat([init.bytes, s.bytes]) : s.bytes);
        return { url: s.url.slice(0, 140), ...probe(f), kbps: audioKbps(f) };
      });
      fs.rmSync(dir, { recursive: true, force: true });
      if (!out.segments.length) out.note = "no segments (the file played as itself?)";
    } catch (e) {
      out.error = String(e.message).split("\n")[0];
    } finally {
      try { if (context) await context.close(); } catch {}
      await srv.stop();
    }
    console.log(JSON.stringify(out));
  }
  await browser.close();
};
main().catch((e) => { console.error(e); process.exit(1); });
