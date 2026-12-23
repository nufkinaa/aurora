// The people of the rig's household alone (dataset.js makes the same rows with a library beside them):
// 60 people, up to 1,500 progress rows each, made up. -> the text of a profiles.json
"use strict";
const { rng } = require("../lib");
const crypto = require("crypto");
module.exports = ({ people = 60, rows = 1500, films = 2500, episodes = 7500, cat = 398 } = {}) => {
  const R = rng(20261011);
  const now = 1782000000000;
  const DAY = 86400000;
  const hex = (n) => crypto.createHash("sha256").update(String(R())).digest("hex").slice(0, n);
  const lf = Array.from({ length: films }, (_, i) => ({ id: hex(12), tt: `tt1${String(i).padStart(6, "0")}` }));
  const eps = Array.from({ length: episodes }, (_, i) => ({ id: hex(12), key: `tt2${String(Math.floor(i / 30)).padStart(6, "0")}:${1 + (i % 2)}:${1 + (i % 15)}` }));
  const profiles = [], state = {}, access = {};
  for (let pi = 0; pi < people; pi++) {
    const id = `eff${String(pi).padStart(9, "0")}`;
    const s = { progress: {}, watchlist: [], ratings: {}, likedGenres: ["Drama", "Comedy"], streamItems: {}, upNextDismissed: {}, titles: {}, versions: {}, likedTitles: [], searches: [] };
    const n = pi === 0 ? rows : Math.round(rows * (0.4 + 0.6 * R()));
    for (let k = 0; k < n; k++) {
      const dur = 5400 + Math.floor(R() * 3000);
      const fin = R() < 0.8;
      const row = { position: fin ? dur - 30 : Math.floor(R() * dur * 0.9) + 20, duration: dur, finished: fin, updatedAt: now - Math.floor(R() * 600 * DAY) - 3600e3 };
      const r = R();
      if (r < 0.35) { const f = lf[Math.floor(R() * films)]; s.progress[f.id] = row; s.titles[f.tt] = { ...row, itemId: f.id }; } else if (r < 0.6) { const e = eps[Math.floor(R() * episodes)]; s.progress[e.id] = row; s.titles[e.key] = { ...row, itemId: e.id }; } else {
        const c = Math.floor(R() * cat), tt = `tt91${String(c).padStart(5, "0")}`, show = c % 2, se = 1 + Math.floor(R() * 3), ep = 1 + Math.floor(R() * 10), tid = `torrent|${hex(40)}|0`;
        s.progress[tid] = row;
        s.streamItems[tid] = { id: tid, type: show ? "episode" : "movie", stream: true, title: show ? `Episode ${ep}` : `Silent River ${c}`, ...(show ? { showTitle: `Golden Harbor ${c}`, season: se, episode: ep } : {}), imdbId: tt, year: 2000 + (c % 26),
          cover: `https://images.metahub.space/poster/small/${tt}/img`, backdrop: `https://images.metahub.space/background/medium/${tt}/img`, infoHash: tid.slice(8, 48), fileIdx: 0, filename: `Silent.River.${c}.1080p.WEB-DL.mkv`, quality: "1080p", duration: dur };
        s.titles[show ? `${tt}:${se}:${ep}` : tt] = { ...row, itemId: tid };
      }
    }
    for (let k = 0; k < 40; k++) s.watchlist.push(k % 2 ? lf[Math.floor(R() * films)].id : { stream: true, imdbId: `tt91${String(k).padStart(5, "0")}`, type: "movie", title: `Silent River ${k}`, poster: `https://images.metahub.space/poster/small/tt91${k}/img`, year: 2011 });
    for (let k = 0; k < 80; k++) s.ratings[lf[Math.floor(R() * films)].id] = 1 + Math.floor(R() * 5);
    profiles.push({ id, name: `Viewer ${pi + 1}`, color: "#e05f2c", avatar: "x", theme: "aurora", follows: Array.from({ length: 12 }, (_, k) => ({ imdbId: `tt2${String(k).padStart(6, "0")}`, at: now - k * DAY })) });
    state[id] = s;
    access[id] = Array.from({ length: 6 }, (_, k) => ({ key: `192.168.1.${20 + k}|Chrome/Windows`, ip: `192.168.1.${20 + k}`, device: { browser: "Chrome", os: "Windows" }, first: now - 200 * DAY, last: now - k * DAY, count: 40, fails: 0 }));
  }
  return { data: { profiles, state, pending: [], access }, films: lf, eps, now };
};
