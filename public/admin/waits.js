// What waits for an answer (people, passwords, downloads) and what is wrong: the
// rows, and what their buttons do on any screen that shows them.
import { h, nm, call, post, shared, forget, row, btn, buttons, sheet, later, toast, copy, bytes, ago, when } from "/admin/core.js";
import { fill } from "/admin/places.js";

// (several screens show the same rows; each drops a row the moment it is answered)
const answered = new Set();
export const open = (rows) => rows.filter((r) => !answered.has(r.id));
export const gone = new Set(); // reports that were removed, until the server has forgotten them too
const drop = (id, s) => { answered.add(id); s.draw(); };
const back = (id) => (s) => { answered.delete(id); if (s.live) s.draw(); };

// (the numbers in the menus follow at once)
const told = () => { forget("/api/admin/home"); shared("/api/admin/home", 20000).then(fill).catch(() => {}); };
const label = (j) => (j.label || j.title || "A download");
const small = (cls = "") => `small ${cls}`;

export const joinRow = (p) => row({
  k: `join-${p.id}`, ic: "person", cls: "asks", name: h`${nm(p.name)} wants to join`, note: h`${p.realName && p.realName !== p.name ? h`${nm(p.realName)}, ` : ""}asked ${ago(p.requestedAt)}`,
  act: h`${btn("join", "Look", { id: p.id, cls: small("quiet") })}${btn("letin", "Let in", { id: p.id, cls: small("glass") })}`,
});
// (who gets a yes chooses the new password on the device that asked: which one, and from where)
const PLACE = { home: "on the home network", known: "from a place they have used before", new: "from a place that is new for them" };
const askedFrom = (r) => [r.with, PLACE[r.place] || "Aurora can't tell from where"].filter(Boolean).join(", ");
export const resetRow = (r) => row({
  k: `reset-${r.id}`, ic: "key", cls: "asks", name: h`${nm(r.name)} forgot the password`, note: `asked ${ago(r.requestedAt)}. ${askedFrom(r)}`,
  act: h`${btn("noreset", "No", { id: r.id, cls: small("quiet"), name: r.name })}${btn("givecode", "Give a code", { id: r.id, cls: small("glass"), name: r.name })}`,
});
export const downloadRow = (j) => row({
  k: `dl-${j.id}`, ic: "down", cls: "asks", name: h`${j.by ? h`${nm(j.by)} wants ` : ""}${nm(label(j))}`, note: h`${j.sizeBytes ? `${bytes(j.sizeBytes)}. ` : ""}${j.holdReason || ""}`,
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
    later(`${p.name} was turned away`, (keepalive) => call(`/api/admin/profile-requests/${p.id}/reject`, { method: "POST", body: {}, keepalive }).then(told), () => back(p.id)(s));
  },
});
const letIn = async (id, name, s) => {
  await post(`/api/admin/profile-requests/${id}/approve`);
  forget("people");
  drop(id, s);
  told();
  toast(`${name} can sign in now`);
};

export const answers = {
  join: async (id, s) => {
    joinSheet(find(s, id), s);
  },
  letin: async (id, s) => letIn(id, find(s, id).name, s),
  givecode: async (id, s, el) => {
    const r = await post(`/api/admin/reset-requests/${id}/approve`);
    drop(id, s);
    told();
    codeSheet(el.dataset.name, r);
  },
  noreset: (id, s, el) => {
    drop(id, s);
    later(`No code for ${el.dataset.name}`, (keepalive) => call(`/api/admin/reset-requests/${id}/decline`, { method: "POST", body: {}, keepalive }).then(told), () => back(id)(s));
  },
  download: async (id, s, el) => {
    await post(`/api/admin/downloads/${id}/approve`);
    drop(id, s);
    told();
    toast(`${el.dataset.name} is on its way`);
  },
  nodownload: (id, s, el) => {
    drop(id, s);
    later(`${el.dataset.name} was turned down`, (keepalive) => call(`/api/admin/downloads/${id}/decline`, { method: "POST", body: {}, keepalive }).then(told), () => back(id)(s));
  },
};
const find = (s, id) => {
  const d = s.data;
  return [...((d.summary && d.summary.waiting.people) || []), ...(d.requests || [])].find((x) => x.id === id) || { name: "They" };
};

// ---------- what is wrong ----------
const fixButton = (f) => (!f ? "" : f.to ? h`<a class="btn glass small" href="#/${f.to}">${f.label}</a>` : btn(f.kind === "restart" ? "restart" : "run", f.label || "Fix", { id: f.action, cls: small("glass") }));

export const problems = (list, here) => h`<div class="rows">${list.map((p) => row({ k: p.id, cls: "wrong", ic: "warn", name: p.title, note: p.why, act: p.fix && here && p.fix.to === here ? "" : fixButton(p.fix) }))}</div>`;
export const fixing = {
  restart: async (_, s) => (await import("/admin/actions.js")).restart(s),
  run: async (id, s) => (await import("/admin/actions.js")).run(id, s),
};
