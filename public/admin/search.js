// One field that finds a person, a title or a page.
import { h, nm, raw, shared, sheet, icon, cover, face, waiting, bytes } from "/admin/core.js";
import { PLACES } from "/admin/places.js";

// every page of the admin, and the buttons worth finding by themselves
const GO = [
  ["Restart Aurora", "server", "again", "restart reboot stuck slow crash הפעלה מחדש אתחול"], ["Update Aurora", "server", "again", "update version new pull install git עדכון גרסה"],
  ["Send everyone a message", "server", "tell", "message broadcast tell everyone announce הודעה"], ["Copy a report for Claude", "server", "copy", "claude copy report diagnose help"],
  ["Give somebody a new password", "people", "key", "reset forgot password code locked out איפוס סיסמה שכחתי"],
  ["Sign somebody out, pause or delete them", "people", "person", "sign out logout kick remove user pause lock stop account ניתוק השהיה מחיקת משתמש"],
  ["Let somebody in", "people", "person", "add new person user account create join invite approve accept allow הוספת משתמש אישור"],
  ["Delete a movie or a show", "library", "bin", "delete remove movie film series show מחיקת סרט סדרה"],
  ...PLACES.flatMap((p) => [[p.name, p.to, p.ic, p.words], ...p.pages.map(([to, name, ic, words]) => [name, to, ic, words])]),
];
const placeOf = (to) => PLACES.findIndex((p) => p.to === to || p.pages.some((x) => x[0] === to));
export const open = () => {
  const touch = matchMedia("(pointer: coarse)").matches; // (its keyboard would cover the map: it comes when the field is pressed)
  let q = "";
  let people = null;
  let titles = null;
  let at = 0;
  const found = () => {
    const w = q.trim().toLowerCase();
    // (nothing typed: the whole map)
    if (!w) return PLACES.map((p) => [p.name, [[p.to, p.name, p.ic], ...p.pages].map(([to, name, ic]) => ({ to, name, ic }))]);
    const has = (s) => s && s.toLowerCase().includes(w);
    const best = (a) => a.sort((x, y) => y.name.toLowerCase().startsWith(w) - x.name.toLowerCase().startsWith(w)).slice(0, 5);
    return [
      ["People", best((people || []).filter((p) => [p.name, p.realName, p.username, p.email].some(has)).map((p) => ({ name: p.name, note: p.realName || (p.username ? `@${p.username}` : ""), to: `people/${p.id}`, lead: face(p) })))],
      ["Titles", best((titles || []).filter((t) => has(t.title)).map((t) => ({ name: t.title, note: [t.year || (t.kind === "show" ? "Show" : ""), bytes(t.sizeBytes)].filter(Boolean).join(", "), to: `library/title/${t.id}`, lead: cover(t.cover) })))],
      ["Pages", GO.filter(([name, , , more]) => has(name) || w.split(/\s+/).every((x) => `${name} ${more}`.toLowerCase().includes(x))).slice(0, 6).map(([name, to, ic]) => ({ name, to, ic }))],
    ].filter(([, a]) => a.length);
  };
  const s = sheet(() => {
    let i = 0;
    const groups = found();
    return h`<form class="look" tabindex="-1"${raw(touch ? " autofocus" : "")}><label class="seek"><span class="sr">Find anything</span>${icon("find")}<input type="search" placeholder="A person, a title, a page" autocomplete="off" enterkeyhint="go"><button type="button" class="x" data-do="close" aria-label="Close">${icon("close")}</button></label>
      <div class="hits ${q.trim() ? "" : "map"}">${groups.length ? groups.map(([name, a]) => h`<h3 data-k="${name}"${raw(q.trim() ? "" : ' class="sr"')}>${name}</h3><div data-k="in-${name}">${a.map((x) => { const k = i++; return h`<a data-k="${name}-${x.to}-${x.name}" class="hit" href="#/${x.to}"${raw(k === at ? ' aria-selected="true"' : "")}>${x.lead || h`<span class="ic t${placeOf(x.to)}">${icon(x.ic)}</span>`}<b>${nm(x.name)}</b>${x.note ? h`<small>${nm(x.note)}</small>` : ""}</a>`; })}</div>`) : ""}${q.trim() && !(people && titles) ? waiting(2) : groups.length ? "" : h`<p>Nothing by that name.</p>`}</div></form>`;
  });
  s.el.classList.add("finder");
  const input = s.el.querySelector("input");
  if (touch) s.el.scrollTop = 0; else input.focus();
  const draw = () => { if (s.el.isConnected) s.paint(); };
  shared("/api/admin/people?list=1").then((d) => { people = d.people; }).catch(() => { people = []; }).then(draw);
  shared("/api/admin/titles", 120000).then((d) => { titles = d.titles; }).catch(() => { titles = []; }).then(draw);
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
