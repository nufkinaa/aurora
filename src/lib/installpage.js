// /install, "Get Aurora": names the device in the visitor's hand and has the one
// button for it; the other screens are a line each, then a few pictures and what is
// new. /install/changes is every release.
//
// Open to anyone, also behind a closed sign-in wall, so it says NOTHING about the
// household: only the apps' versions and sizes, and the release notes that name
// nobody (`scrub`).
//
// The pages are public/install.html and public/install-changes.html with {{x}} for
// text and {{{x}}} for HTML made here from escaped parts; the website's style
// (public/css/n) travels inside the page. Drawn at most once every two seconds per
// kind of device; a new build shows at once.
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const apps = require("./releases"); // the one list of releases
const { minify, nameScreens } = require("./cssbundle");

const ROOT = path.join(__dirname, "..", "..");
const PUBLIC = path.join(ROOT, "public");
const SHEETS = ["tokens", "base", "sky", "kit", "install"];

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const read = (...p) => { try { return fs.readFileSync(path.join(ROOT, ...p), "utf8"); } catch { return ""; } };

// ---------- which device is asking ----------
// (an iPad says it is a Mac; the page corrects that one itself)
const deviceOf = (ua = "") =>
  /Android/i.test(ua) ? (!/Mobile/.test(ua) && /TV|\bAFT|BRAVIA|Chromecast|MiBOX/i.test(ua) ? "tv" : "android")
    : /iPad/.test(ua) ? "ipad"
      : /iPhone|iPod/.test(ua) ? "iphone"
        : /SMART-?TV|Tizen|Web0S|webOS|HbbTV|AppleTV/i.test(ua) ? "smarttv" : "computer";

// ---------- the release notes ----------
// "## 1.15.55 — 2026-12-11 (TV 5.9.17, phone 1.1.14)" and "- " points under it.
const parseChangelog = (text) => {
  const releases = [];
  for (const raw of String(text || "").split(/\r?\n/)) {
    const h = /^##\s+(\d[^\s—–]*)(?:\s*[—–-]\s*(\d{4}-\d{2}-\d{2}))?(.*)$/.exec(raw);
    if (h) {
      const of = (re) => (re.exec(h[3]) || [])[1] || null;
      releases.push({ version: h[1], date: h[2] || null, tv: of(/\bTV (\d+\.\d+\.\d+)/), phone: of(/\bphone (\d+\.\d+\.\d+)/i), items: [] });
      continue;
    }
    const b = /^- (.+)$/.exec(raw);
    if (b && releases.length) releases[releases.length - 1].items.push(b[1]);
  }
  return releases;
};

// A point's headline: its **bold lead**, else its first sentence. No brackets
// (names and measurements live there), at most about 170 characters.
const headline = (item) => {
  const bold = /^\*\*(.+?)\*\*/.exec(item);
  let t = (bold ? bold[1] : item).replace(/[`*]/g, "").replace(/\s*\([^()]*\)/g, "").replace(/\s*\([^()]*\)/g, "").replace(/\s+([,.;:!?])/g, "$1").replace(/\s+/g, " ").trim();
  if (!bold) t = t.split(/(?<=[.!?])\s|\s[—–]\s/)[0];
  t = t.replace(/^[\s,;:.—–-]+|[\s,;:—–-]+$/g, "");
  if (t.length > 170) {
    const whole = t.slice(0, 170).lastIndexOf(";"); // (a list of small things: as many as fit)
    t = whole > 40 ? t.slice(0, whole) : `${t.slice(0, 167).replace(/\s+\S*$/, "").replace(/[,;:—–-]+$/, "")}…`;
  }
  if (t && !/[.!?…]$/.test(t)) t += ".";
  return t && t[0].toUpperCase() + t.slice(1);
};

// What must never reach this page: a headline that names a profile (name, real name,
// username) or a title in the library is dropped whole, and so is a "<Name>'s
// report". So is what only a developer could use.
const wordRe = (w, flags) => new RegExp(`(^|[^\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}\\p{N}])`, flags);
// Of them all only those that stand in `text` at all: sixty people and a thousand titles
// against every point of the history is a second of matching.
const householdWords = (text = null) => {
  const names = new Set();
  const titles = new Set();
  let ready = false;
  try {
    for (const p of require("../profiles").list()) {
      for (const v of [p.name, p.realName, p.username]) {
        const s = String(v || "").trim();
        if (s.length >= 2) names.add(s);
        for (const part of s.split(/\s+/)) if (part.length >= 3) names.add(part);
      }
    }
    const { index } = require("../media/scanner");
    for (const t of [...(index.movies || []), ...(index.shows || [])]) {
      const s = String((t && t.title) || "").trim();
      if (s.length >= 3) titles.add(s);
    }
    ready = !!index.scannedAt;
  } catch {}
  const small = text == null ? null : text.toLowerCase();
  return {
    ready,
    names: [...names].filter((n) => small == null || small.includes(n.toLowerCase())).map((n) => wordRe(n, "iu")),
    titles: [...titles].filter((t) => text == null || text.includes(t)).map((t) => wordRe(t, "u")),
  };
};
const NOT_NEWS = /\b\p{Lu}\p{Ll}+['’]s (report|phone|TV|server|request)\b|\b(admin|nufurora|tests?|CI|API|LAN|encod\w+|codec|keyframe|buffer|bitrate|ladder|rung|package-lock|GitHub|npm|pm2|\d+ [GT]B)\b|\.js\b|\btools\/|S\d+E\d+/iu;
const scrub = (lines, words) => lines.filter((t) => /\s\S/.test(t || "") && !NOT_NEWS.test(t) && ![...words.names, ...words.titles].some((re) => re.test(t)));

// The cards of the app's own What's new page: this round's three, then the earlier
// ones, a title and one sentence each.
const cards = (text = read("public", "js", "screens", "whatsnew.js")) => {
  try {
    const of = (name) => vm.runInNewContext(new RegExp(`const ${name} = (\\[[\\s\\S]*?\\n\\]);`).exec(text)[1]);
    const list = [...of("NOW"), ...of("EARLIER")];
    // (its first sentence; a question comes with its answer)
    return list.map((f) => ({ title: String(f.title), what: /^(?:[^.!?]*\?\s)*[^.!?]*[.!?]?/.exec(String(f.what))[0].trim() }));
  } catch { return []; }
};

// ---------- the facts ----------
// The news and the history as this page may show them: the same for everybody who asks.
const SAID_MS = 10 * 60 * 1000;
let saidLast = null; // { at, releases, notes, news, ready }
const said = () => {
  if (saidLast && saidLast.ready && Date.now() - saidLast.at < SAID_MS) return saidLast;
  const releases = parseChangelog(read("CHANGELOG.md"));
  const lines = releases.map((r) => r.items.map(headline));
  const news = cards();
  const words = householdWords([...lines.flat(), ...news.map((c) => `${c.title}. ${c.what}`)].join("\n"));
  // Before the library has been read once its titles are not known and cannot
  // be kept out: nothing is said until then, and the page is not kept.
  saidLast = {
    at: Date.now(), ready: words.ready, releases,
    notes: words.ready ? releases.map((r, i) => ({ ...r, items: scrub(lines[i], words) })) : [],
    news: words.ready ? news.filter((c) => scrub([`${c.title}. ${c.what}`], words).length).slice(0, 3) : [],
  };
  return saidLast;
};
const facts = () => {
  const { releases, notes, news, ready } = said();
  const downloads = apps.list({ dateFor: (entry, version) => (releases.find((r) => (entry.kind === "file" ? r.tv : r.version) === version) || {}).date });
  const have = (id) => downloads.find((r) => r.id === id && r.state === "available") || null;
  const hashed = downloads.every((r) => r.kind !== "file" || r.state !== "available" || r.sha256);
  return { web: have("web"), tv: have("tv"), phone: have("phone"), downloads, notes, news, complete: ready && hashed };
};

// ---------- the pieces ----------
const line = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  tv: line('<rect x="3" y="4.5" width="18" height="12.5" rx="2.5"/><path d="M8.5 20.5h7"/>'),
  phone: line('<rect x="6.5" y="2.8" width="11" height="18.4" rx="2.6"/><path d="M10.5 17.8h3"/>'),
  computer: line('<rect x="4" y="5" width="16" height="11" rx="2"/><path d="M2.5 19.5h19"/>'),
  download: line('<path d="M12 4v10.5m0 0 4.2-4.2M12 14.5l-4.2-4.2M5 19.5h14"/>'),
  down: line('<path d="m5.5 9.5 6.5 6.5 6.5-6.5"/>'),
  back: line('<path d="M19 12H5.5M11 5.5 4.5 12l6.5 6.5"/>'),
  share: line('<path d="M12 15V3.5M8 7.2l4-3.9 4 3.9M8.5 10.5H7A1.8 1.8 0 0 0 5.2 12.3v6.4A1.8 1.8 0 0 0 7 20.5h10a1.8 1.8 0 0 0 1.8-1.8v-6.4a1.8 1.8 0 0 0-1.8-1.8h-1.5"/>'),
  add: line('<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8.5v7M8.5 12h7"/>'),
  done: line('<path d="m5 12.5 4.6 4.6L19 7.5"/>'),
};
const IOS_STEPS = `<ol class="taps">
  <li>${ICON.share}<div><b>Tap Share</b><small>Not there? Tap ••• first.</small></div></li>
  <li>${ICON.add}<div><b>Add to Home Screen</b><small>Scroll down a little to find it.</small></div></li>
  <li>${ICON.done}<div><b>Tap Add</b><small>Aurora is on your Home Screen.</small></div></li>
</ol>`;

// (a no-break space: "46" and "MB" never land on two lines)
const mb = (n) => (n ? `${Math.max(1, Math.round(n / 1048576))}\u00a0MB` : "");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const fmtDate = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  return m ? `${+m[3]} ${MONTHS[+m[2] - 1]} ${m[1]}` : String(iso || "");
};
const and = (list) => (list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`);

// A platform that gets a file of its own later: a line with its download, until the page says more.
const moreHtml = (downloads) => downloads
  .filter((r) => r.kind === "file" && r.state === "available" && r.id !== "tv" && r.id !== "phone")
  .map((r) => `<a class="way" id="${esc(r.id)}" href="${esc(r.href)}" download="${esc(r.filename)}">${ICON[r.family] || ICON.computer}<b>${esc(r.name)}</b><span>${mb(r.sizeBytes)}</span>${ICON.download}</a>`).join("");
const laterHtml = (downloads) => {
  const later = downloads.filter((r) => r.state === "planned").map((r) => r.name);
  return later.length ? `<p class="later">Later: ${esc(and(later))}.</p>` : "";
};
const sumsHtml = (downloads) => {
  const files = downloads.filter((r) => r.sha256);
  return files.length ? `<details class="sums"><summary>Check a download</summary><dl>${files.map((r) => `<dt>${esc(r.filename)}, SHA-256</dt><dd id="sha-${esc(r.id)}">${esc(r.sha256)}</dd>`).join("")}</dl></details>` : "";
};
const newsHtml = (news) => news.map((n) => `<p class="line"><span><b>${esc(n.title)}</b><small>${esc(n.what)}</small></span></p>`).join("");
const releasesHtml = (notes) => notes.map((r) => {
  const with_ = [r.tv && `TV ${r.tv}`, r.phone && `phone ${r.phone}`].filter(Boolean);
  return `<section><h2><time datetime="${esc(r.date)}">${esc(fmtDate(r.date))}</time></h2><p class="hint">${esc([r.version, ...with_].join(" · "))}</p>` +
    `<ul>${(r.items.length ? r.items : ["Small fixes."]).map((t) => `<li>${esc(t)}</li>`).join("")}</ul></section>`;
}).join("");

// The pictures of the app, three rows at most, each shown once its file is there
// (public/install, made by tools/install-page). `tall`: a phone gets its own upright
// picture.
const PICTURES = [
  [{ id: "home", tall: true, ratio: 1.6, title: "It opens where you stopped", text: "The movie from last night or the next episode, one press away.", alt: "Aurora's Home: a movie with 31 minutes left, a Resume button, and a line of light along the horizon that shows how far you are." }],
  [
    { id: "title", tall: true, ratio: 1.6, title: "One button plays it", text: "Seasons, the story, who is in it and more like it are there when you want them.", alt: "A show's page: its picture, a line about it, one white Resume button, and its episodes." },
    { id: "player", ratio: 16 / 9, title: "Then it gets out of the way", text: "Skip the intro, subtitles in your language, and the next episode when this one ends.", alt: "A movie playing, with a thin line of light for the time and a few quiet buttons." },
  ],
  [
    { id: "tv", ratio: 16 / 9, title: "The same on your TV", text: "Your list, your place, your remote. Your phone can be the remote too.", alt: "Aurora on a TV: the show you are watching fills the screen above the lit horizon." },
    { id: "phone", ratio: 0.6, wideOnly: true, title: "And in your pocket", text: "Save a few for the trip.", alt: "Aurora on an Android phone." },
  ],
];
const made = (file) => fs.existsSync(path.join(PUBLIC, "install", file));
const pictureHtml = (p) => {
  const set = (kind, widths) => widths.filter((w) => made(`${p.id}-${kind}-${w}.avif`)).map((w) => `/install/${p.id}-${kind}-${w}.avif ${w}w`).join(", ");
  const tall = p.tall && set("tall", [420, 840]);
  return `<figure class="shot${p.wideOnly ? " wide-only" : ""}" style="--r:${p.ratio.toFixed(3)}"><picture>` +
    (tall ? `<source media="(max-width: 760px)" type="image/avif" srcset="${tall}" sizes="calc(100vw - 36px)" width="780" height="1280" />` : "") +
    `<source type="image/avif" srcset="${set("wide", [480, 800, 1280, 1920])}" sizes="(max-width: 760px) calc(100vw - 36px), min(${Math.round(p.share * 100)}vw, ${Math.round(p.share * 1312)}px)" />` +
    `<img src="/install/${p.id}-wide.webp" width="1280" height="${Math.round(1280 / p.ratio)}" alt="${esc(p.alt)}" loading="lazy" decoding="async" /></picture>` +
    `<figcaption><h2>${esc(p.title)}</h2><p>${esc(p.text)}</p></figcaption></figure>`;
};
const picturesHtml = () => {
  const rows = PICTURES.map((row) => row.filter((p) => made(`${p.id}-wide.webp`))).filter((row) => row.some((p) => !p.wideOnly));
  return rows.length ? `<section class="wrap shots" aria-label="What it looks like">${rows.map((row) => {
    const all = row.reduce((n, p) => n + p.ratio, 0);
    return `<div>${row.map((p) => pictureHtml({ ...p, share: p.ratio / all })).join("")}</div>`;
  }).join("")}</section>` : "";
};

// ---------- the page ----------
// (nameScreens: a phone's rules stand under a name in these sheets that no browser knows)
const styles = () => nameScreens(SHEETS.map((s) => minify(read("public", "css", "n", `${s}.css`))).join("\n"));
const hostOf = (req) => String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim().replace(/[^A-Za-z0-9.:\-[\]]/g, "") || "this-server";
const app = (name, r) => ({
  [`${name}.state`]: r ? "ready" : "none",
  [`${name}.href`]: r ? r.href : "",
  [`${name}.file`]: r ? r.filename : "",
  [`${name}.size`]: r ? mb(r.sizeBytes) : "",
});
// (the address the visitor typed is put in as the page is sent: it is his own word, and must not
// make the server draw the page again)
const HOST = "\u0001host\u0001";
const render = (file, { device, android }) => {
  const f = facts();
  const text = { device, host: HOST, android, ...app("tv", f.tv), ...app("phone", f.phone), versions: [f.web && `Aurora ${f.web.version}`, f.tv && `TV ${f.tv.version}`, f.phone && `phone ${f.phone.version}`].filter(Boolean).join(" · ") };
  const html = {
    css: styles(),
    "ios.steps": IOS_STEPS, more: moreHtml(f.downloads), later: laterHtml(f.downloads), sums: sumsHtml(f.downloads),
    news: newsHtml(f.news), releases: releasesHtml(f.notes), pictures: picturesHtml(),
    ...Object.fromEntries(Object.entries(ICON).map(([k, v]) => [`icon.${k}`, v])),
  };
  const page = fs.readFileSync(path.join(PUBLIC, file), "utf8")
    .replace(/<!--[\s\S]*?-->\n?/g, "")
    .replace(/\{\{\{([\w.]+)\}\}\}/g, (m, k) => html[k] || "")
    .replace(/\{\{([\w.]+)\}\}/g, (m, k) => esc(text[k]));
  return { html: page, complete: f.complete };
};

const kept = new Map(); // file|device -> { at, html, files }
// Each published file's size and time: a page drawn for other files is drawn again,
// so a build put there or taken away shows at once.
const filesNow = () => apps.RELEASES.filter((e) => e.file).map((e) => {
  try { const st = fs.statSync(path.join(ROOT, e.file)); return `${st.size}:${Math.floor(st.mtimeMs)}`; } catch { return "-"; }
}).join("|");
const send = (file) => (req, res) => {
  const { SHELL_RECHECK_MS } = require("./assetver");
  const from = { device: deviceOf(req.headers["user-agent"]), android: /Mobile/.test(req.headers["user-agent"]) ? "phone" : "tablet" };
  const key = `${file}|${from.device}|${from.android}`;
  const files = filesNow();
  let hit = kept.get(key);
  if (!hit || Date.now() - hit.at > SHELL_RECHECK_MS || hit.files !== files) {
    try {
      const r = render(file, from);
      hit = { at: r.complete ? Date.now() : 0, html: r.html, files };
    } catch {
      kept.delete(key);
      return res.status(404).type("text/plain").send("Not found");
    }
    kept.set(key, hit);
  }
  res.setHeader("Cache-Control", "no-cache");
  res.vary("User-Agent");
  res.type("html").send(hit.html.replaceAll(HOST, hostOf(req)));
};

module.exports = { send, _internals: { deviceOf, parseChangelog, headline, scrub, wordRe, householdWords, cards, fmtDate, moreHtml, laterHtml, sumsHtml, newsHtml, styles } };
