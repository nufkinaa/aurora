// Home: is everything all right, what waits for you, who is watching.
import { h, nm, call, post, shared, forget, useClock, row, btn, buttons, section, arc, track, sheet, later, toast, copy, n, bytes, dur, ago, when, list, line } from "/admin/core.js";

// ---------- answering what waits ----------
// (People shows the same rows; both screens drop a row the moment it is answered)
const answered = new Set();
export const open = (rows) => rows.filter((r) => !answered.has(r.id));
const drop = (id, s) => { answered.add(id); s.draw(); };
const back = (id) => (s) => { answered.delete(id); if (s.live) s.draw(); };

const label = (j) => (j.label || j.title || "A download");
const small = (cls = "") => `small ${cls}`;

export const joinRow = (p) => row({
  k: `join-${p.id}`, name: h`${nm(p.name)} wants to join`, note: h`${p.realName && p.realName !== p.name ? h`${nm(p.realName)}, ` : ""}asked ${ago(p.requestedAt)}`,
  act: h`${btn("join", "Look", { id: p.id, cls: small("quiet") })}${btn("letin", "Let in", { id: p.id, cls: small("glass") })}`,
});
export const resetRow = (r) => row({
  k: `reset-${r.id}`, name: h`${nm(r.name)} forgot the password`, note: `Asked ${ago(r.requestedAt)}`,
  act: h`${btn("noreset", "No", { id: r.id, cls: small("quiet"), name: r.name })}${btn("givecode", "Give a code", { id: r.id, cls: small("glass"), name: r.name })}`,
});
export const downloadRow = (j) => row({
  k: `dl-${j.id}`, name: h`${j.by ? h`${nm(j.by)} wants ` : ""}${nm(label(j))}`, note: h`${j.sizeBytes ? `${bytes(j.sizeBytes)}. ` : ""}${j.holdReason || ""}`,
  act: h`${btn("nodownload", "No", { id: j.id, cls: small("quiet"), name: label(j) })}${btn("download", "Allow", { id: j.id, cls: small("glass"), name: label(j) })}`,
});

// The code a person types to choose a new password.
export const codeSheet = (name, r) => sheet(() => h`<h2>A code for ${nm(name)}</h2>
  <p class="code">${r.code}</p>
  <p>Send it to ${nm(name)}. They press "Forgot password" on the sign-in screen, type it and choose a new password. It works once, until ${when(r.expiresAt)}.</p>
  ${buttons(btn("copy", "Copy the code", { cls: "glass" }), btn("close", "Done", { cls: "white" }))}`, { copy: () => copy(r.code, "Code copied") });

const joinSheet = (p, s) => sheet(() => h`<h2>${nm(p.name)} wants to join</h2>
  <dl>${[["Real name", p.realName], ["Username", p.username && `@${p.username}`], ["Email", p.email && `${p.email}${p.viaGoogle ? ", from Google" : ""}`], ["Wrote", p.note], ["Asked", ago(p.requestedAt)], ["From", [p.device && [p.device.browser, p.device.os].filter(Boolean).join(" on "), p.ip].filter(Boolean).join(", ")]]
    .filter(([, v]) => v).map(([k, v]) => h`<div><dt>${k}</dt><dd>${nm(v)}</dd></div>`)}</dl>
  ${buttons(btn("no", "Say no", { cls: "quiet red" }), btn("yes", "Let in", { cls: "white" }))}`, {
  yes: async ({ sheet: x }) => { await letIn(p.id, p.name, s); x.close(); },
  no: ({ sheet: x }) => {
    x.close();
    drop(p.id, s);
    later(`${p.name} was turned away`, (keepalive) => call(`/api/admin/profile-requests/${p.id}/reject`, { method: "POST", body: {}, keepalive }), () => back(p.id)(s));
  },
});
const letIn = async (id, name, s) => {
  await post(`/api/admin/profile-requests/${id}/approve`);
  forget("people");
  drop(id, s);
  toast(`${name} can sign in now`);
};

// What the buttons of those rows do, for any screen that shows them.
export const answers = {
  join: async (id, s) => {
    const all = (await shared("/api/admin/people", 5000)).requests;
    const p = all.find((x) => x.id === id);
    if (!p) return toast("That was already answered");
    joinSheet(p, s);
  },
  letin: async (id, s) => letIn(id, find(s, id).name, s),
  givecode: async (id, s, el) => {
    const r = await post(`/api/admin/reset-requests/${id}/approve`);
    drop(id, s);
    codeSheet(el.dataset.name, r);
  },
  noreset: (id, s, el) => {
    drop(id, s);
    later(`No code for ${el.dataset.name}`, (keepalive) => call(`/api/admin/reset-requests/${id}/decline`, { method: "POST", body: {}, keepalive }), () => back(id)(s));
  },
  download: async (id, s, el) => {
    await post(`/api/admin/downloads/${id}/approve`);
    drop(id, s);
    toast(`${el.dataset.name} is on its way`);
  },
  nodownload: (id, s, el) => {
    drop(id, s);
    later(`${el.dataset.name} was turned down`, (keepalive) => call(`/api/admin/downloads/${id}/decline`, { method: "POST", body: {}, keepalive }), () => back(id)(s));
  },
};
const find = (s, id) => {
  const d = s.data;
  return [...((d.summary && d.summary.waiting.people) || []), ...(d.requests || [])].find((x) => x.id === id) || { name: "They" };
};

// ---------- what a problem's button does ----------
const PLACE = {
  "d-disk": "library/room", "ac-data": "server/backups", "ac-backups": "server/backups", "sv-env": "server/checks", "sv-healer": "server/checks",
};
const fixTo = (f) => PLACE[f.more] || (f.tab === "downloads" ? "library/downloads" : "server/checks");
const FIX = { "library/room": "Make room", "server/backups": "Open backups", "server/checks": "See what", "library/downloads": "See downloads" };
const fixButton = (f) => (!f ? "" : f.kind === "restart" ? btn("restart", "Restart", { cls: small("glass") })
  : f.kind === "action" ? btn("run", f.label || "Fix", { id: f.action, cls: small("glass") })
    : h`<a class="btn glass small" href="#/${fixTo(f)}">${FIX[fixTo(f)]}</a>`);
const problemRow = (p) => row({ k: p.id, cls: "wrong", lead: h`<i class="dot"></i>`, name: p.title, note: p.why, act: p.id.startsWith("drive-down") ? h`<a class="btn glass small" href="#/library/drives">See the drives</a>` : fixButton(p.fix) });

export const problems = (list) => h`<div class="rows">${list.map(problemRow)}</div>`;
export const fixing = {
  restart: async (_, s) => (await import("/admin/actions.js")).restart(s),
  run: async (id, s) => (await import("/admin/actions.js")).run(id, s),
};

// ---------- who is watching ----------
const at = (r) => {
  if (r.position == null) return 0;
  const moved = r.state === "playing" ? ((Date.now() - (r.posAt || Date.now())) / 1000) * (r.rate || 1) : 0;
  return Math.min(r.duration || Infinity, r.position + Math.max(0, moved));
};
export const deviceName = (d, app) => {
  if (!d) return app || "";
  if (/^tv$/i.test(d.device || "") || /tv/i.test(app || "")) return "TV";
  const what = { phone: "Phone", mobile: "Phone", tablet: "Tablet", desktop: "Computer" }[String(d.device || "").toLowerCase()] || d.device || "";
  return [what, d.browser && d.browser !== "Unknown" ? d.browser : ""].filter(Boolean).join(", ");
};
export const nowRow = (r) => {
  const pos = at(r);
  const left = r.duration ? Math.max(0, r.duration - pos) : null;
  return h`<div class="row now" data-k="${r.key}"><span class="grow"><b>${nm(r.title)}${r.episode ? h` <span class="dim">${r.episode}</span>` : ""}</b>
    <small>${nm(r.profile || "Nobody signed in")}${deviceName(r.device, r.app) ? `, ${deviceName(r.device, r.app)}` : ""}</small></span>
    <span class="val">${r.state === "playing" ? (left != null ? `${dur(left)} left` : "playing") : "paused"}</span>${r.duration ? track(pos / r.duration, r.state !== "playing") : ""}</div>`;
};

// ---------- the screen ----------
const waits = (sum) => [
  ...open(sum.waiting.people).map(joinRow),
  ...open(sum.waiting.resets).map(resetRow),
  ...open(sum.waiting.downloads).map(downloadRow),
];
const verdict = (d) => {
  const s = d.summary;
  if (line.down) return { cls: "bad", head: "Aurora is not answering", say: `Nobody can watch. Since ${ago(line.down)}.` };
  const bad = s.needs;
  if (bad.length) return { cls: "bad", head: bad.length === 1 ? bad[0].title : `${bad.length} things are wrong`, say: d.counts.watching ? `${n(d.counts.watching, "person is", "people are")} watching.` : "Nobody is watching right now." };
  const w = d.counts.watching;
  return { cls: "good", head: "Everything works", say: w ? `${n(w, "person is", "people are")} watching.` : "Nobody is watching right now." };
};

const view = (d) => {
  const s = d.summary;
  const v = verdict(d);
  const rows = waits(s);
  const reports = d.reports.length;
  const asked = d.requests.length;
  const upd = s.waiting.update;
  const more = [];
  if (reports) more.push(row({ to: reports === 1 ? `reports/${d.reports[0].id}` : "reports", name: reports === 1 ? "Somebody reported a problem" : `${reports} problems were reported`, note: h`${nm(d.reports[0].text || "")}` }));
  if (asked) more.push(row({ to: "requests", name: asked === 1 ? h`${nm(d.requests[0].profile || "Somebody")} asks for ${nm(d.requests[0].title)}` : `${asked} films and shows are asked for`, note: asked > 1 ? h`${nm(list(d.requests.map((r) => r.title), 2))}` : `Asked ${ago(d.requests[0].at)}` }));
  if (upd) more.push(row({ k: "update", to: "server", name: upd.available ? "A new version is ready" : "Restart to finish the update", note: `You have ${s.version}` }));
  const all = [...rows, ...more];
  const today = d.today;
  return h`
    <div class="verdict ${v.cls}" data-k="verdict"><h1>${v.head}</h1><p>${v.say}${!s.needs.length && !all.length && !line.down ? " Nothing waits for you." : ""}</p>${arc(v.cls)}</div>
    <div class="two">
      <div data-k="left">
        ${s.needs.length ? section("Fix now", problems(s.needs)) : ""}
        ${all.length ? section("Waiting for you", h`<div class="rows">${all}</div>`) : ""}
        ${s.needs.length || all.length ? "" : h`<p class="still" data-k="still">People, reports and downloads that need an answer show up here.</p>`}
      </div>
      <div data-k="right">
        ${section("Watching now", d.now.length ? h`<div class="rows">${d.now.map(nowRow)}</div>` : h`<p class="still">Nobody.</p>`)}
        ${section("Today", h`<div class="rows">
          ${row({ to: "activity", name: today.watchSec ? `${dur(today.watchSec)} watched` : "Nothing watched yet", note: today.people ? `by ${n(today.people, "person", "people")}` : "" })}
          ${s.minor.length ? row({ to: "server/checks", name: `${n(s.minor.length, "small thing")} to know`, note: s.minor[0].title }) : ""}
          ${reports ? "" : row({ to: "reports", name: "Problem reports", value: "none open" })}
          ${asked ? "" : row({ to: "requests", name: "Asked-for films and shows", value: "none" })}
        </div>`)}
      </div>
    </div>`;
};

export default {
  home: {
    title: "Home", bare: true, view,
    load: async (s) => {
      const d = await (s.data ? call("/api/admin/home") : shared("/api/admin/home", 5000));
      useClock(d.summary.clock);
      return d;
    },
    on: { ...answers, ...fixing },
    every: 15,
    tick: (s) => { if (s.data.now.length) s.draw(); },
    news: ["client_connected", "client_disconnected", "client_update", "watch_history_update", "request_new", "request_update", "profile_request_new", "password_reset_request", "report_new", "download_new", "download_update", "healer_update"],
  },
};
