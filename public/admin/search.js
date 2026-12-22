// One field that finds a person, a title or a setting.
import { h, nm, raw, shared, sheet, icon, bytes } from "/admin/core.js";

// Every screen and every button worth finding, with the words one might type.
const PLACES = [
  ["Restart Aurora", "server", "restart reboot stuck slow"], ["Update Aurora", "server", "update version new pull install git"],
  ["Make room", "library/room", "free up space disk full delete storage clean"], ["Downloads", "library/downloads", "download queue waiting failed torrents"],
  ["Add a film or an episode", "library/add", "upload file add own link drive dropbox"], ["Drives", "library/drives", "drive disk storage folder move"],
  ["Download speed and hours", "library/rules", "limit speed night overnight at once bandwidth"],
  ["Signing in", "people/signin", "sign in login google closed open password mode"], ["Blocked addresses", "people/blocked", "ban block ip address"],
  ["Problem reports", "reports", "bug problem complaint report"], ["Asked-for films and shows", "requests", "request wish asked"],
  ["What is wrong", "server/checks", "health healer check alerts problems notifications"], ["Backups", "server/backups", "backup restore copy data lost"],
  ["Repairs", "server/repairs", "scan rescan library cache pictures subtitles clear refresh ratings"], ["Converting video", "server/video", "encode transcode gpu graphics card cpu converting"],
  ["Network", "server/network", "bbr http network caddy loss"], ["What the server wrote", "server/log", "log errors output"],
  ["Apps for TV and phone", "server/apps", "apk tv phone app version"], ["Clipwave keys", "server/clipwave", "clipwave key token"],
  ["Send everyone a message", "server", "message broadcast tell everyone announce"], ["Copy a report for Claude", "server", "claude copy report diagnose"],
  ["What people watch", "activity", "activity hours watched statistics"], ["How well films play", "activity/play", "start slow errors failures buffering devices"], ["What people use", "activity/used", "buttons features used never"],
];

export const open = () => {
  let q = "";
  let people = [];
  let titles = [];
  let at = 0;
  const found = () => {
    const w = q.trim().toLowerCase();
    if (!w) return [["Go to", PLACES.slice(0, 6).map(([name, to]) => ({ name, to }))]];
    const has = (s) => s && s.toLowerCase().includes(w);
    const best = (a) => a.sort((x, y) => y.name.toLowerCase().startsWith(w) - x.name.toLowerCase().startsWith(w)).slice(0, 5);
    return [
      ["People", best(people.filter((p) => [p.name, p.realName, p.username, p.email].some(has)).map((p) => ({ name: p.name, note: p.realName || (p.username ? `@${p.username}` : ""), to: `people/${p.id}` })))],
      ["Titles", best(titles.filter((t) => has(t.title)).map((t) => ({ name: t.title, note: [t.year || (t.kind === "show" ? "Show" : ""), bytes(t.sizeBytes)].filter(Boolean).join(", "), to: `library/title/${t.id}` })))],
      ["Settings", PLACES.filter(([name, , more]) => has(name) || w.split(/\s+/).every((x) => `${name} ${more}`.toLowerCase().includes(x))).slice(0, 5).map(([name, to]) => ({ name, to }))],
    ].filter(([, a]) => a.length);
  };
  const s = sheet(() => {
    let i = 0;
    const groups = found();
    return h`<form class="look"><label class="seek"><span class="sr">Find anything</span>${icon("find")}<input type="search" placeholder="A person, a title, a setting" autocomplete="off" enterkeyhint="go"><button type="button" class="x" data-do="close" aria-label="Close">${icon("close")}</button></label>
      <div class="hits">${groups.length ? groups.map(([name, a]) => h`<h3 data-k="${name}">${name}</h3>${a.map((x) => { const k = i++; return h`<a data-k="${name}-${x.to}-${x.name}" class="hit" href="#/${x.to}"${raw(k === at ? ' aria-selected="true"' : "")}><b>${nm(x.name)}</b>${x.note ? h`<small>${nm(x.note)}</small>` : ""}</a>`; })}`) : h`<p>Nothing by that name.</p>`}</div></form>`;
  });
  s.el.classList.add("finder");
  const input = s.el.querySelector("input");
  input.focus();
  const draw = () => { if (s.el.isConnected) s.paint(); };
  shared("/api/admin/people").then((d) => { people = d.people; draw(); }).catch(() => {});
  shared("/api/admin/titles", 120000).then((d) => { titles = d.titles; draw(); }).catch(() => {});
  input.addEventListener("input", () => { q = input.value; at = 0; draw(); });
  s.el.addEventListener("click", (e) => { if (e.target.closest("a.hit")) s.close(); });
  s.el.addEventListener("submit", () => { const a = s.el.querySelector(".hit[aria-selected]"); if (a) a.click(); });
  input.addEventListener("keydown", (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    at = Math.max(0, Math.min(s.el.querySelectorAll(".hit").length - 1, at + step));
    draw();
    s.el.querySelector(".hit[aria-selected]").scrollIntoView({ block: "nearest" });
  });
};
