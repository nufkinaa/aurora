// The admin's map: five places, the pages in each, their icons, and the words one
// might type to find them. The side menu, a phone's tiles and the search read it.
import { h, icon } from "/admin/core.js";

export const PLACES = [
  { to: "", name: "Home", ic: "home", words: "overview start", pages: [
    ["reports", "Problem reports", "flag", "bug problem complaint report"],
    ["requests", "Asked-for titles", "wish", "request wish asked films shows"]] },
  { to: "people", name: "People", ic: "people", words: "profiles users accounts", pages: [
    ["people/signin", "Signing in", "key", "sign in login google closed open password mode"],
    ["people/blocked", "Blocked addresses", "block", "ban block ip address"]] },
  { to: "library", name: "Library", ic: "library", words: "films shows titles movies", pages: [
    ["library/downloads", "Downloads", "down", "download queue waiting failed torrents"],
    ["library/add", "Add a title", "add", "upload file add own link drive dropbox film episode"],
    ["library/room", "Make room", "bin", "free up space disk full delete storage clean"],
    ["library/drives", "Drives", "drive", "drive disk storage folder move"],
    ["library/rules", "Download rules", "rules", "limit speed night overnight at once bandwidth"]] },
  { to: "activity", name: "Activity", ic: "activity", words: "watching now live screens devices", pages: [
    ["activity/time", "Watch time", "clock", "hours watched statistics charts top titles"],
    ["activity/play", "Playback problems", "gauge", "start slow errors failures buffering devices"],
    ["activity/used", "Most used buttons", "press", "buttons features used never"]] },
  { to: "server", name: "Server", ic: "server", words: "restart reboot update version", pages: [
    ["server/checks", "Checks", "pulse", "health healer check alerts problems notifications wrong"],
    ["server/backups", "Backups", "past", "backup restore copy data lost"],
    ["server/repairs", "Repairs", "wrench", "scan rescan library cache pictures subtitles clear refresh ratings"],
    ["server/video", "Converting video", "chip", "encode transcode gpu graphics card cpu converting"],
    ["server/network", "Network", "globe", "bbr http network caddy loss"],
    ["server/apps", "TV and phone apps", "apps", "apk tv phone app version download"],
    ["server/clipwave", "Clipwave keys", "link", "clipwave key token"],
    ["server/log", "Server log", "lines", "log errors output wrote"]] },
];
// what waits for you, by address (fill() writes it into the menus)
const count = (to) => h`<em data-count="${to}"></em>`;

export const sideMenu = () => PLACES.map((p, i) => h`<div class="place t${i}"><a href="#/${p.to}" data-place="${p.to}">${icon(p.ic)}<span>${p.name}</span>${count(p.to)}</a>
  <div class="pages">${p.pages.map(([to, name, ic]) => h`<a href="#/${to}" data-page="${to}">${icon(ic)}<span>${name}</span>${count(to)}</a>`)}</div></div>`);
export const dock = () => PLACES.map((p, i) => h`<a class="t${i}" href="#/${p.to}" data-place="${p.to}">${icon(p.ic)}<span>${p.name}</span>${count(`${p.to}/*`)}</a>`);

// The pages of a place as tiles, where there is no side menu to show them.
// `notes`: a word of how each is, by address.
export const tiles = (place, notes = {}) => {
  const { name, pages } = PLACES.find((p) => p.to === place);
  return h`<nav class="tiles" data-k="tiles" aria-label="In ${name}">${pages.map(([to, title, ic]) => h`<a class="glass" href="#/${to}">${icon(ic)}<span>${title}${notes[to] ? h`<small>${notes[to]}</small>` : ""}</span>${waiting[to] ? h`<em>${waiting[to]}</em>` : ""}</a>`)}</nav>`;
};

let waiting = {};
export const fill = (home) => {
  const w = home.summary.waiting;
  waiting = {
    "": 0, reports: home.reports.length, requests: home.requests.length,
    people: w.people.length + w.resets.length, "library/downloads": w.downloads.length,
    "server/checks": home.summary.needs.length, server: w.update ? 1 : 0,
  };
  for (const el of document.querySelectorAll("[data-count]")) {
    const to = el.dataset.count;
    const p = to.endsWith("/*") && PLACES.find((x) => `${x.to}/*` === to);
    const v = p ? [p.to, ...p.pages.map((x) => x[0])].reduce((t, x) => t + (x === "server" ? 0 : waiting[x] || 0), 0) : waiting[to] || 0;
    // (a new version is no question: a dot is enough)
    const dot = !!w.update && (to === "server" || (to === "server/*" && !v));
    el.classList.toggle("spot", dot);
    const say = v && !dot ? String(v) : "";
    if (el.textContent !== say) el.textContent = say;
  }
  const on = document.querySelector(".side [data-count=activity]");
  if (on) { on.classList.add("hot"); const v = home.counts.watching ? String(home.counts.watching) : ""; if (on.textContent !== v) on.textContent = v; }
};
