// People: everyone who may watch, who is here now, and who can come in.
import { h, nm, call, soft, fillIn, post, shared, forget, row, btn, section, toggle, face, sheet, ask, buttons, cancel, toast, empty, seek, n, ago, ms } from "/admin/core.js";
import { answers, open, joinRow, resetRow } from "/admin/waits.js";
import { tiles } from "/admin/places.js";

const PATH = "/api/admin/people?list=1";
const everyone = (s) => { if (s.data) forget("people"); return shared(PATH); };
const news = ["client_connected", "client_disconnected", "client_update", "profile_request_new", "password_reset_request"];
// (by who they are: two people may have one name)
export const isTheirs = (p, c) => (c.profileId ? c.profileId === p.id : !!c.profile && (c.profile === p.name || c.profile === p.id));
// A screen's own word of what it does moves its person's line without asking about all of
// them. -> did anything move
export const follow = (people, m) => {
  const c = m.type === "client_update" ? m.client : null;
  const id = c ? c.id : m.clientId;
  let moved = false;
  for (const p of people) {
    const old = p.live.find((l) => l.id === id);
    const now = c && isTheirs(p, c);
    if (now && old && old.activity === c.activity && old.details === c.details) continue;
    if (!now && !old) continue;
    const others = p.live.filter((l) => l !== old);
    p.live = now ? [...others, { ...old, id, ip: c.ip, device: c.device, activity: c.activity, details: c.details, connectedAt: c.connectedAt }] : others;
    if (!now) p.lastSeen = Date.now();
    moved = true;
  }
  return moved;
};
const hear = (m, s) => {
  if (m.type === "client_connected") return true; // (who it is comes with its first word)
  if (m.type !== "client_update" && m.type !== "client_disconnected") return false;
  if (follow(s.data.people, m)) s.draw();
  return !m.client || !(m.client.profileId || m.client.profile) || s.data.people.some((p) => isTheirs(p, m.client));
};

const doing = (p) => p.live.find((l) => l.activity === "Watching" && l.details);
export const stateOf = (p) => {
  if (p.locked) return "Paused, cannot sign in";
  const w = doing(p);
  if (w) return h`Watching ${nm(w.details)}`;
  if (p.live.length) return "Here now";
  if (p.mustReset) return "Has to choose a new password";
  return p.lastSeen ? `Last here ${ago(p.lastSeen)}` : p.claimed ? "Never been here" : "Has never signed in";
};
const personRow = (p) => row({ to: `people/${p.id}`, lead: h`<span class="face-spot ${p.live.length ? "on" : ""}">${face(p)}</span>`, name: nm(p.name), note: h`${stateOf(p)}${p.childMode && p.childMode.on ? ". Children mode" : ""}` });

const D = 86400e3;
const groups = (all) => {
  const last = (p) => ms(p.lastSeen) || 0;
  const sorted = [...all].sort((a, b) => last(b) - last(a) || a.name.localeCompare(b.name));
  const out = [["Here now", []], ["This week", []], ["This month", []], ["Longer ago", []], ["Never came", []]];
  for (const p of sorted) out[p.live.length ? 0 : !last(p) ? 4 : Date.now() - last(p) < 7 * D ? 1 : Date.now() - last(p) < 30 * D ? 2 : 3][1].push(p);
  return out.filter(([, g]) => g.length);
};
// (a big house: who is here and who came last, the rest when asked)
const everybody = (all, s) => {
  const g = groups(all);
  const most = s.ui.all || all.length <= 24 ? Infinity : 8;
  const shown = most === Infinity ? g : g.slice(0, 2);
  return h`${shown.map(([name, who], i) => section(name, h`<div class="rows cols">${who.slice(0, i || name !== "Here now" ? most : 40).map(personRow)}</div>`, h`<span class="val">${who.length}</span>`))}${most === Infinity ? "" : btn("all", `Show all ${all.length}`, { cls: "more" })}`;
};
export const matches = (p, q) => [p.name, p.realName, p.username, p.email].some((x) => x && x.toLowerCase().includes(q));

const view = (d, s) => {
  const q = (s.ui.q || "").trim().toLowerCase();
  const asks = [...open(d.requests).map(joinRow), ...open(d.resetRequests).map(resetRow)];
  const found = q ? d.people.filter((p) => matches(p, q)) : null;
  return h`${tiles("people")}
    ${asks.length ? section("Waiting for you", h`<div class="rows">${asks}</div>`) : ""}
    ${d.people.length > 8 ? seek(s, `Find one of ${d.people.length} people`) : ""}
    ${found ? (found.length ? h`<div class="rows" data-k="found">${found.map(personRow)}</div>` : h`<div data-k="found">${empty("Nobody by that name.")}</div>`)
      : d.people.length ? everybody(d.people, s)
        : empty("Nobody has a profile yet. They make one the first time they open Aurora.")}`;
};

// ---------- signing in ----------
const MODE = {
  open: { name: "Nobody has to sign in", note: "Anyone who can open Aurora picks a profile and watches." },
  transition: { name: "People can sign in, but need not", note: "For the days everybody is choosing a password." },
  closed: { name: "Everybody signs in", note: "Without a profile and a password nothing opens." },
};
const signinView = (d) => {
  const g = d.google || {};
  const google = !d.google ? "…" : g.status === "ok" ? "works" : g.status === "missing" || g.status === "not_configured" ? "not set up" : "has a problem";
  const free = d.people.filter((p) => !p.hasPassword && !p.hasGoogle && !p.kids);
  return h`<div class="rows">${Object.entries(MODE).map(([id, m]) => h`<label class="row" data-k="${id}"><input class="spot" type="radio" name="mode" value="${id}" data-change="mode"${id === d.authMode ? " checked" : ""}><span class="grow"><b>${m.name}</b><small>${m.note}</small></span></label>`)}</div>
    ${section("Also", h`<div class="rows">
      ${row({ ic: "globe", name: "Sign in with Google", note: google === "has a problem" ? g.detail : "", value: google })}
      ${row({ ic: "phone", name: "A phone can control every TV in the house", note: "Off: only TVs of the same person.", act: d.remote && toggle("remote", d.remote.household, "A phone can control every TV in the house") })}
      ${d.kidsPinSet || d.kidsPinNeeded ? row({ ic: "key", name: "House PIN", note: "Older children's profiles ask for it.", value: d.kidsPinSet ? "set" : "not set", act: btn("pin", "Change", { cls: "small glass" }) }) : ""}</div>`)}
    ${free.length && d.authMode === "closed" ? section("Without a password", h`<p class="still">They cannot come in until they have one. Open the person and give a code.</p><div class="rows">${free.map(personRow)}</div>`, h`<span class="val">${free.length}</span>`) : ""}`;
};

// ---------- blocked ----------
const ADDRESS = /^[0-9a-f.:]{3,45}$/i;
const blockSheet = (s) => sheet(() => h`<form><h2>Block an address</h2><p>Nothing at that address can open Aurora, whoever it is.</p>
  <label class="field"><span>Address</span><input name="ip" placeholder="84.110.5.2" autocomplete="off" inputmode="decimal"></label>
  <label class="field"><span>Why (for you)</span><input name="reason" autocomplete="off"></label>${buttons(cancel(), btn("yes", "Block", { cls: "white" }))}</form>`, {
  yes: async ({ sheet: x }) => {
    const [ip, reason] = ["ip", "reason"].map((k) => x.el.querySelector(`[name=${k}]`).value.trim());
    if (!ADDRESS.test(ip)) return toast("Type an address like 84.110.5.2");
    await post("/api/admin/ban", { ip, reason });
    x.close();
    toast(`${ip} is blocked`);
    s.load({ quiet: true });
  },
});
const blockedView = (d) => h`<p class="lead">Nothing at these addresses can open Aurora.</p>
  ${d.bans.length ? h`<div class="rows">${d.bans.map((b) => row({ k: b.ip, ic: "block", name: b.ip, note: `${b.reason ? `${b.reason}, ` : ""}${ago(b.at)}`, act: btn("free", "Let it in again", { id: b.ip, cls: "small glass" }) }))}</div>` : empty("No address is blocked.")}
  <div class="ends start">${btn("block", "Block an address", { cls: "glass" })}</div>`;

const base = { load: everyone, news: news.filter((x) => !/^client/.test(x)) };
export default {
  people: { title: "People", load: everyone, news, view, every: 60, rows: 8, heard: hear, on: { ...answers, q: (v, s) => { s.ui.q = v; s.draw(); } } },
  signin: {
    title: "Signing in", up: "people", view: signinView, news: base.news,
    load: async (s) => {
      // (Google is asked whether it works: that may take seconds, and the page does not wait for it)
      const late = { google: call("/api/admin/google-check").catch((e) => ({ status: "error", detail: e.message })), remote: soft("/api/admin/remote") };
      return fillIn(s, await everyone(s), late);
    },
    on: {
      mode: async (mode, s) => {
        const was = s.data.authMode;
        const text = mode === "closed" ? "Everyone who is not signed in has to sign in before the next movie." : mode === "open" ? "Anyone who can reach the address can then watch, and see everybody's lists." : MODE.transition.note;
        s.data.authMode = mode;
        if (!await ask({ title: `${MODE[mode].name}?`, text, yes: "Change it", danger: mode === "open" })) { s.data.authMode = was; s.el.querySelector(`[value=${was}]`).checked = true; return s.draw(); }
        try { await post("/api/admin/auth-mode", { mode }); toast(MODE[mode].name); } catch (e) { s.data.authMode = was; s.el.querySelector(`[value=${was}]`).checked = true; throw e; } finally { forget("people"); s.draw(); }
      },
      remote: async (_, s) => {
        s.data.remote.household = !s.data.remote.household;
        s.draw();
        try { await post("/api/admin/remote", { household: s.data.remote.household }); } catch (e) { s.data.remote.household = !s.data.remote.household; s.draw(); throw e; }
      },
      pin: (_, s) => sheet(() => h`<form><h2>House PIN</h2><p>A grown-up's profile without a password opens with it while Children mode is on somewhere.</p><label class="field"><span>4 to 6 digits</span><input name="pin" inputmode="numeric" maxlength="6" autocomplete="off"></label>${buttons(s.data.kidsPinNeeded ? cancel() : btn("none", "Remove it", { cls: "quiet red" }), btn("yes", "Save", { cls: "white" }))}</form>`, {
        none: async ({ sheet: x }) => { await post("/api/admin/kids-pin", { pin: "" }); x.close(); toast("The house PIN is gone"); s.load({ quiet: true }); },
        yes: async ({ sheet: x }) => { await post("/api/admin/kids-pin", { pin: x.el.querySelector("input").value.trim() }); x.close(); toast("Saved"); s.load({ quiet: true }); },
      }),
    },
  },
  blocked: {
    title: "Blocked addresses", up: "people", ...base, view: blockedView,
    on: { block: (_, s) => { blockSheet(s); }, free: async (ip, s) => {
      const b = s.data.bans.find((x) => x.ip === ip);
      await post("/api/admin/unban", { ip });
      s.data.bans = s.data.bans.filter((x) => x !== b);
      s.draw();
      toast(`${ip} can come in again`, async () => { await post("/api/admin/ban", { ip, reason: b.reason }); s.load({ quiet: true }); });
    } },
  },
};
