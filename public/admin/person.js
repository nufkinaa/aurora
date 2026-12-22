// One person: help them in, what they watch, where they are signed in.
import { h, nm, call, post, del, forget, row, btn, section, toggle, icon, face, sheet, ask, buttons, cancel, toast, later, n, bytes, dur, ago, when, ms, Fail } from "/admin/core.js";
import { everyone, news, stateOf } from "/admin/people.js";
import { codeSheet } from "/admin/waits.js";
import { deviceName, deviceKind, screenButtons, nowList, hearLive, liveNews, stamp } from "/admin/live.js";

const EVENT = {
  "reset-asked": "Asked for a new password", "reset-approved": "You gave a code", "reset-declined": "You said no to a code",
  "reset-code-given": "You gave a code", "reset-code-wrong": "Typed a wrong code", "reset-verified": "Proved who they are", "reset-email-sent": "Got a link by email",
  "password-reset": "Chose a new password", "password-changed": "Changed the password", "password-set": "Chose a first password", "password-set-by-admin": "You set the password", "password-setup-asked": "Has to choose a first password",
  "google-signup": "Asked to join with Google", "child-mode-on": "Turned children's mode on", "child-mode-off": "Turned children's mode off", "child-mode-age": "Changed the age in children's mode",
  "child-passcode-reset": "Cleared the children's mode passcode", "child-passcode-google": "Used Google instead of the passcode",
};
const upTo = (age) => (age === 0 ? "films for all ages" : `films up to age ${age}`);

const view = (p, s) => {
  const cm = p.childMode || {};
  const about = [p.realName, p.username && `@${p.username}`, p.email, p.hasGoogle && "signs in with Google"].filter(Boolean);
  const here = new Set(p.live.map((l) => l.ip));
  const recent = p.recent;
  return h`
    <div class="who" data-k="who">${face(p)}<div class="grow"><h1>${nm(p.name)}</h1><p>${stateOf(p)}</p></div></div>
    ${about.length ? h`<p class="still" data-k="about">${about.map((x, i) => h`${i ? ", " : ""}${nm(x)}`)}</p>` : ""}
    <div class="ends start" data-k="help">${p.locked ? btn("lock", "Let them back in", { cls: "white" }) : ""}${btn("help", "Help them sign in", { ic: "key", cls: p.locked ? "glass" : "white" })}</div>
    ${p.mustReset ? h`<p class="still" data-k="must">They have to choose a new password before they can watch. ${btn("reset", "Take that back", { cls: "link" })}</p>` : ""}
    <div class="two">
    <div data-k="left">
      ${p.now.length ? section("Watching now", nowList(p)) : ""}
      ${section("Watched lately", recent.length ? h`<div class="rows">${recent.slice(0, s.ui.all ? 60 : 5).map((x) => row({ k: x.id, ic: deviceKind(x.device), cls: x.live ? "here" : "", name: nm(x.content), note: `${x.live ? "now" : when(x.startedAt)}${deviceName(x.device) ? `, ${deviceName(x.device)}` : ""}`, value: dur(x.watchedSec) }))}</div>${recent.length > 5 && !s.ui.all ? btn("all", "Show more", { cls: "more" }) : ""}`
        : h`<p class="still">Nothing yet.</p>`)}
      ${p.downloads.length ? section("Downloads", h`<div class="rows">${p.downloads.slice(0, 5).map((j) => row({ k: j.id, name: nm(j.label || j.title), note: `${ago(j.at)}${j.sizeBytes ? `, ${bytes(j.sizeBytes)}` : ""}`, value: { done: "in the library", downloading: `${Math.round((j.progress || 0) * 100)}%`, pending: "waits for you", error: "failed", declined: "turned down", canceled: "stopped", approved: "in line" }[j.status] || j.status }))}</div>`) : ""}
    </div>
    <div data-k="right">
      ${section("Signed in on", p.access.length ? h`<div class="rows">${p.access.map((a) => row({
        k: a.ip, ic: deviceKind(a.device), cls: here.has(a.ip) ? "here" : "", name: deviceName(a.device) || "A device", note: h`${a.ip}, ${here.has(a.ip) ? "here now" : ago(a.last)}${a.fails ? `, ${n(a.fails, "wrong password")}` : ""}`,
        act: a.banned ? btn("free", "Unblock", { id: a.ip, cls: "small glass" }) : btn("ban", "Block", { id: a.ip, cls: "small quiet" }),
      }))}</div>${btn("kick", "Sign out everywhere", { cls: "more" })}` : h`<p class="still">Nowhere yet.</p>`)}
      ${section("This profile", h`<div class="rows">
        ${cm.on ? row({ ic: "person", name: "Children's mode", note: `Shows ${upTo(cm.maxAge)}. Turned on ${cm.since ? ago(cm.since) : "in their settings"}.`, act: toggle("child", true, "Children's mode") }) : ""}
        ${cm.passcodeSet ? row({ ic: "key", name: "Children's mode passcode", note: "Forgotten? Clear it: the mode goes off and they choose a new one.", act: btn("passcode", "Clear", { cls: "small glass" }) }) : ""}
        ${p.locked ? "" : row({ ic: "pause", name: "Pause this profile", note: "Nobody can use it until you let them back in.", act: btn("lock", "Pause", { cls: "small glass" }) })}
        ${row({ ic: "bin", name: "Delete this profile", note: "Their list, ratings and places in films go with it.", act: btn("remove", "Delete", { cls: "small quiet red" }) })}</div>`)}
      ${p.authLog.length ? h`<section data-k="log"><details><summary>Sign-in history</summary><div class="rows">${p.authLog.map((e, i) => row({ k: `${e.at}-${i}`, name: EVENT[e.type] || e.type, note: `${when(e.at)}${e.device ? `, ${e.device}` : ""}${e.ip ? `, ${e.ip}` : ""}` }))}</div></details></section>` : ""}
    </div></div>`;
};

const at = (s) => `/api/admin/profiles/${encodeURIComponent(s.data.id)}`;
const again = (s) => { forget("people"); return s.load({ quiet: true }); };
const on = {
  ...screenButtons,
  all: (_, s) => { s.ui.all = true; s.draw(); },
  help: (_, s) => {
    const p = s.data;
    const way = (act, ic, name, note) => h`<button type="button" class="row way" data-do="${act}"><span class="ic">${icon(ic)}</span><span class="grow"><b>${name}</b><small>${note}</small></span><span class="chev">${icon("next")}</span></button>`;
    const go = (act) => ({ sheet: x }) => { x.close(); return on[act](null, s); };
    sheet(() => h`<h2>Help ${nm(p.name)} sign in</h2><div class="rows">
      ${p.kids || (p.childMode && p.childMode.on) ? "" : way("code", "key", "Give a code", "They type it on the sign-in screen and choose a new password.")}
      ${way("setpw", "pen", "Set a password", "You choose it and tell them.")}
      ${p.hasPassword && !p.mustReset ? way("reset", "again", "Ask for a new one", "They are signed out and have to choose another.") : ""}</div>${buttons(cancel())}`, { code: go("code"), setpw: go("setpw"), reset: go("reset") });
  },
  code: async (_, s) => codeSheet(s.data.name, await post(`${at(s)}/reset-code`)),
  setpw: (_, s) => {
    const { name, id } = s.data;
    sheet(() => h`<form><h2>A password for ${nm(name)}</h2><p>Every device of theirs is signed out. Tell them the new one yourself.</p><label class="field"><span>New password, 4 letters or more</span><input name="pw" type="text" autocomplete="off" autocapitalize="off" spellcheck="false"></label>${buttons(cancel(), btn("yes", "Set it", { cls: "white" }))}</form>`, {
      yes: async ({ sheet: x }) => {
        const newPassword = x.el.querySelector("input").value;
        if (newPassword.length < 4) return toast("At least 4 letters");
        await post(`/api/admin/signin/${encodeURIComponent(id)}/password`, { newPassword });
        x.close();
        toast(`${name} has a new password`);
        again(s);
      },
    });
  },
  reset: async (_, s) => {
    const on = !s.data.mustReset;
    if (on && !await ask({ title: `Ask ${s.data.name} for a new password?`, text: "They are signed out everywhere. The old password lets them in once more, only to choose a new one.", yes: "Ask for one" })) return;
    await post(`${at(s)}/force-reset`, { on });
    toast(on ? `${s.data.name} has to choose a new password` : "They can go on with the password they have");
    return again(s);
  },
  kick: async (_, s) => {
    if (!await ask({ title: `Sign ${s.data.name} out everywhere?`, text: "They can come back with their password.", yes: "Sign out" })) return;
    await post(`${at(s)}/kick`);
    toast(`${s.data.name} is signed out everywhere`);
    return again(s);
  },
  lock: async (_, s) => {
    const { name } = s.data;
    const locked = !s.data.locked;
    await post(`${at(s)}/lock`, { locked });
    toast(locked ? `${name} is paused` : `${name} can come back`, locked ? async () => { await post(`${at(s)}/lock`, { locked: false }); again(s); } : null);
    return again(s);
  },
  child: async (_, s) => {
    s.data.childMode.on = false;
    s.draw();
    await post(`${at(s)}/child-mode`, { on: false });
    toast(`Children's mode is off for ${s.data.name}`);
    return again(s);
  },
  passcode: async (_, s) => {
    if (!await ask({ title: "Clear the passcode?", text: "Children's mode goes off on every device. Turning it on again asks for a new passcode.", yes: "Clear it" })) return;
    await post(`${at(s)}/child-mode`, { clearPasscode: true });
    toast("The passcode is cleared");
    return again(s);
  },
  ban: async (ip, s) => {
    if (!await ask({ title: `Block ${ip}?`, text: "Everybody at that address is shut out, not only this person.", yes: "Block", danger: true })) return;
    await post("/api/admin/ban", { ip, reason: `Blocked on ${s.data.name}'s page` });
    toast(`${ip} is blocked`, async () => { await post("/api/admin/unban", { ip }); again(s); });
    return again(s);
  },
  free: async (ip, s) => { await post("/api/admin/unban", { ip }); toast(`${ip} can come in again`); return again(s); },
  remove: async (_, s) => {
    const { name } = s.data;
    if (!await ask({ title: `Delete ${name}?`, text: "Their list, their ratings and their place in every film are gone for good.", yes: "Delete", danger: true, word: "DELETE" })) return;
    await del(at(s));
    forget("people");
    toast(`${name} is deleted`);
    s.back();
  },
};

export default {
  person: {
    title: (s) => (s.data ? s.data.name : ""), quiet: true, up: "people", view, on, news: [...news, ...liveNews, "download_update"], heard: hearLive,
    tick: (s) => { if (s.data.now.length) s.draw(); },
    load: async (s) => {
      const p = (await everyone(s)).people.find((x) => x.id === s.args[0]);
      if (!p) throw new Fail("That person is not here any more.", 404);
      const [sessions, live] = await Promise.all([
        call(`/api/admin/sessions?limit=60&profile=${encodeURIComponent(p.name)}`).catch(() => []),
        call("/api/admin/activity").catch(() => ({ at: Date.now(), now: [] })),
      ]);
      return stamp({ ...p, recent: sessions.filter((x) => x.live || x.watchedSec >= 5), at: live.at, screens: live.screens || [], now: live.now.filter((x) => x.person && x.person.id === p.id) });
    },
  },
};
