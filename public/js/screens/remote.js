// The remote (#/remote, #/remote/<deviceId>): what your TV plays, and a pad that walks its
// screen. A phone held upright shows one of the two; a wide screen both. Everything here is a
// command over the devices channel (js/remote.js); the device answers, and its state comes back
// every second while this page is open.
import { state } from "../state.js";
import { api } from "../api.js";
import { el, icons, toast, fmtClock, emptyState, openDialog, artUrl } from "../ui.js";
import { navigate, untilLeave, cameFrom } from "../router.js";
import { openMenu } from "../menu.js";
import { pushScope, popScope } from "../focus.js";
import { pickOne } from "../pickOne.js";
import {
  getDevices, onDevices, onDeviceState, findDevice, watchDevice, command, devicesHeard, initRemote,
  chooseDevice, playOn, continueHere, formOf, householdOn, listProblem,
} from "../remote.js";
import { PLAY_ON } from "../playOnWords.js";
import { ls } from "../store.js";
import { land as focusOn } from "../land.js";

const LAST_KEY = "aurora-remote-last";
const buzz = (ms = 8) => { try { navigator.vibrate?.(ms); } catch {} };
const seOf = (n) => (n.season != null && n.episode != null ? `S${n.season} E${n.episode}` : "");

export const renderRemote = async (root, params = {}) => {
  initRemote(); // (opened straight from a link: the channel starts here)
  let deviceId = params.id ? decodeURIComponent(params.id) : null;
  let gone = false;
  const view = { paused: true, muted: false, position: 0, duration: 0, at: performance.now(), dragging: false, holdUntil: 0, nowId: null };
  const dev = () => (deviceId ? findDevice(deviceId) : null);
  const nowOf = () => dev()?.state?.now || null;
  const button = (cls, label, html, ui, onclick) => el("button", { type: "button", class: `${cls} focusable`, "aria-label": label, "data-ui": ui, html, onclick });

  // ---------- the top: away, which device, more ----------
  const name = el("b", { dir: "auto" }, "Your TVs");
  const where = el("button", { type: "button", class: "rm-where focusable", "data-ui": "remote.device.open", onclick: () => pickDevice() }, name, el("i", { "aria-hidden": "true", html: icons.chevronDown }));
  const more = button("icon-btn", "More", icons.more, "remote.more", () => openMenu(more, [ // data-ui
    { icon: icons.phone, label: PLAY_ON.continueHere(formOf()), sub: "The TV pauses", do: () => continueHere(dev()), ui: "remote.continuehere" },
    { icon: icons.close, label: "Stop", do: () => cmd("stop"), ui: "remote.stop" },
  ].filter(() => nowOf()).concat({ icon: icons.tv, label: "Rename", do: rename, ui: "remote.rename" }), { label: "More" }));
  const news = el("p", { class: "rm-news", role: "status", hidden: true });

  // ---------- what plays ----------
  const pic = el("img", { class: "rm-pic", alt: "", decoding: "async", onload: () => pic.classList.add("in") });
  const title = el("h1", { dir: "auto" });
  const sub = el("p", { dir: "auto" });
  const seek = el("input", { class: "focusable", type: "range", min: "0", max: "1000", step: "1", value: "0", "aria-label": "Position", "data-ui": "remote.seek" });
  const track = el("span", { class: "track", "aria-hidden": "true" }, el("i"));
  const thumb = el("span", { class: "rm-thumb", "aria-hidden": "true" }, el("i"));
  const [tNow, tLeft] = [el("span"), el("span")];
  const playBtn = button("rm-play", "Play", icons.play, "remote.playpause", () => { buzz(); toggle(); }); // data-ui
  const tool = (label, html, ui, onclick) => el("button", { type: "button", class: "tool focusable", "data-ui": ui, onclick: () => { buzz(); onclick(); } }, el("span", { "aria-hidden": "true", html }), label);
  const subsTool = tool("Subtitles", icons.cc, "remote.subtitles", () => pickSubs()); // data-ui
  const soundTool = tool("Sound", icons.volume, "remote.audio", () => pickSound()); // data-ui
  const nextTool = tool("Next episode", icons.next, "remote.next", () => cmd("next")); // data-ui
  const playing = el("section", { class: "rm-playing" },
    el("div", { class: "rm-stage" }, pic),
    el("div", { class: "rm-words" }, title, sub),
    el("div", { class: "rm-seek" }, track, thumb, seek, el("div", { class: "rm-times" }, tNow, tLeft)),
    el("div", { class: "rm-keys" },
      button("icon-btn", "Back 10 seconds", icons.back10, "remote.skip", () => skip(-10)), playBtn, // data-ui
      button("icon-btn", "Forward 10 seconds", icons.forward10, "remote.skip", () => skip(10))), // data-ui
    el("div", { class: "tools" }, subsTool, soundTool, nextTool));

  // ---------- nothing plays: what you were watching, there with one press ----------
  const idleList = el("div", {});
  const idle = el("section", { class: "rm-idle" }, el("h1", {}, "Nothing is playing"), el("p", { class: "rm-hint" }), idleList);
  const none = el("section", { class: "rm-none" });

  // ---------- the pad: swipe or press an edge for an arrow, tap the middle for OK ----------
  const arrow = (key, label) => button(`rm-${key}`, label, icons.chevronDown, "remote.dpad", () => press(key)); // data-ui
  const pad = el("div", { class: "rm-pad", role: "group", "aria-label": "Pad: swipe to move, tap the middle to choose" },
    arrow("up", "Up"), arrow("left", "Left"),
    el("button", { type: "button", class: "rm-ok focusable", "data-ui": "remote.dpad", onclick: () => press("ok") }, "OK"),
    arrow("right", "Right"), arrow("down", "Down"));
  const keys = el("div", { class: "rm-row" },
    el("button", { type: "button", class: "btn focusable", "data-ui": "remote.back", onclick: () => press("back") }, el("span", { class: "line-icon", "aria-hidden": "true", html: icons.back }), "Back"),
    el("button", { type: "button", class: "btn focusable", "data-ui": "remote.home", onclick: () => press("home") }, el("span", { class: "line-icon", "aria-hidden": "true", html: icons.home }), "Home"));
  const steer = el("section", { class: "rm-steer" }, pad, keys);

  // ---------- the foot: the volume, and which of the two a phone shows ----------
  const mute = button("icon-btn", "Mute", icons.volume, "remote.mute", () => { buzz(); setMute(); }); // data-ui
  const level = el("span", { class: "track", "aria-hidden": "true" }, el("i"));
  const volume = el("div", { class: "rm-vol", role: "group", "aria-label": "Volume" }, mute,
    button("icon-btn", "Volume down", icons.minus, "remote.volume", () => { buzz(); cmd("volume", { step: -1 }); }), level, // data-ui
    button("icon-btn", "Volume up", icons.plus, "remote.volume", () => { buzz(); cmd("volume", { step: 1 }); })); // data-ui
  const tab = (v, label) => el("button", { type: "button", class: "focusable", role: "tab", "data-view": v, "data-ui": "remote.view", onclick: () => setView(v) }, label);
  const tabs = el("div", { class: "words", role: "tablist", "aria-label": "Remote" }, tab("now", "Playing"), tab("pad", "Pad"));

  const screen = el("div", { class: "screen rm" },
    el("header", { class: "rm-top" }, button("icon-btn", "Close the remote", icons.chevronDown, "remote.close", () => leave()), where, more), news, // data-ui
    el("div", { class: "rm-body" }, el("div", { class: "rm-now" }, playing, idle, none), steer),
    el("footer", { class: "rm-foot" }, volume, tabs));
  root.replaceChildren(screen);
  document.documentElement.classList.add("remote-open");
  pushScope(screen);

  // ---------- drawing ----------
  const setView = (v) => { screen.dataset.view = v; for (const b of tabs.children) b.setAttribute("aria-selected", String(b.dataset.view === v)); };
  const paintPlay = () => { playBtn.innerHTML = view.paused ? icons.play : icons.pause; playBtn.setAttribute("aria-label", view.paused ? "Play" : "Pause"); };
  // where it is NOW: the last word from the device, moved on by the time since
  const at = () => {
    if (view.dragging || view.paused || view.buffering) return view.position;
    const p = view.position + (performance.now() - view.at) / 1000;
    return view.duration ? Math.min(view.duration, p) : p;
  };
  const paintClock = () => {
    const d = view.duration;
    const p = view.dragging ? (seek.value / 1000) * d : at();
    const share = d ? Math.max(0, Math.min(1, p / d)) : 0;
    track.style.setProperty("--p", share);
    thumb.style.setProperty("--p", share);
    if (!view.dragging) seek.value = String(Math.round(share * 1000));
    tNow.textContent = fmtClock(p);
    tLeft.textContent = d ? `-${fmtClock(Math.max(0, d - p))}` : "";
    seek.setAttribute("aria-valuetext", d ? `${fmtClock(p)} of ${fmtClock(d)}` : fmtClock(p));
  };
  const paintVolume = () => {
    const v = dev()?.state?.volume;
    volume.hidden = !(v && v.supported && dev().caps?.volume);
    if (volume.hidden) return;
    mute.innerHTML = view.muted ? icons.volumeOff : icons.volume;
    mute.setAttribute("aria-label", view.muted ? "Unmute" : "Mute");
    level.hidden = typeof v.level !== "number";
    level.style.setProperty("--p", view.muted ? 0 : v.level || 0);
  };
  const paint = () => {
    if (gone) return;
    const list = getDevices();
    const d = dev();
    const n = nowOf();
    const online = state.ws?.readyState === WebSocket.OPEN;
    screen.dataset.state = !list.length ? "empty" : n ? "playing" : "idle";
    name.textContent = d ? d.name : "Your TVs";
    const other = list.some((x) => x !== d); // (one to change to)
    where.disabled = !other;
    where.classList.toggle("one", !other);
    more.classList.toggle("off", !d);
    const say = !online ? "Reconnecting" : d && d.state?.appState === "background" ? `Aurora is not in front on ${d.name}. Open it there.` : deviceId && !d && list.length ? "That one isn't on any more. Choose another above." : "";
    news.hidden = !say;
    news.textContent = say;
    if (!list.length) {
      const looking = online && !devicesHeard();
      if (none.dataset.is !== String(looking)) {
        none.dataset.is = String(looking);
        none.replaceChildren(looking ? el("p", { class: "rm-hint" }, "Looking for your TVs") : emptyState({
          title: "No TV is on",
          text: `Open Aurora on your TV, signed in as ${state.profile ? state.profile.name : "you"}, and it shows up here.${householdOn() ? " So do the other TVs of the house." : ""}`,
          hint: listProblem() === "not-signed-in" ? "This device could not show it is signed in. Open Aurora again." : null,
        }));
      }
    }
    steer.classList.toggle("off", !!d && !d.caps?.navigate);
    if (n) {
      title.textContent = n.showTitle || n.title || "";
      const own = n.epTitle || (n.showTitle && n.title !== n.showTitle ? n.title : "");
      sub.textContent = [seOf(n), own].filter(Boolean).join(" · ");
      const src = n.backdrop || n.poster || "";
      if (pic.dataset.src !== src) {
        pic.dataset.src = src;
        pic.classList.remove("in");
        pic.classList.toggle("tall", !n.backdrop);
        pic.parentNode.hidden = !src; // (nothing to show: the words take its place)
        if (src) pic.src = src; else pic.removeAttribute("src");
      }
      // (a seek of ours that has not landed yet is not undone by an older word from the device)
      if (view.nowId !== n.id || (performance.now() > view.holdUntil && !view.dragging)) { view.position = n.position || 0; view.at = d.heardAt || performance.now(); }
      view.nowId = n.id;
      view.duration = n.duration || 0;
      view.buffering = !!n.buffering;
      if (!view.toggling) { view.paused = !!n.paused; paintPlay(); }
      seek.disabled = !n.canSeek || !view.duration;
      subsTool.hidden = !n.subs?.length;
      subsTool.classList.toggle("on", !!n.sub);
      soundTool.hidden = !(n.audios?.length > 1);
      nextTool.hidden = !n.hasNext;
      paintClock();
    } else {
      view.nowId = null;
      if (d) idle.querySelector(".rm-hint").textContent = d.wall ? `${d.name} asks who is watching. Pick something and it opens as you.` : `Pick something and it plays on ${d.name}.`;
      if (d) fillIdle();
    }
    if (!view.muting) view.muted = !!d?.state?.volume?.muted;
    paintVolume();
  };

  let filled = false;
  const fillIdle = async () => {
    if (filled || !state.profile) return;
    filled = true;
    const rows = (await api.home(state.profile.id).catch(() => ({}))).rows || [];
    if (gone) return;
    const items = (rows.find((r) => r.id === "continue")?.items || []).filter((it) => it?.id && !String(it.id).startsWith("torrent|")).slice(0, 8);
    idleList.replaceChildren(...items.map((it) => {
      const p = state.progress[it.id];
      const going = p && !p.finished && p.duration ? p : null;
      const src = it.backdrop || it.cover;
      const line = el("button", {
        type: "button", class: "line focusable", "data-ui": "remote.play",
        onclick: async () => {
          const d = dev();
          if (!d) return;
          buzz(12);
          line.setAttribute("aria-busy", "true");
          await playOn(d, it, { position: going ? going.position : 0, open: false });
          line.removeAttribute("aria-busy");
        },
      },
      el("span", { class: "rm-thumbnail" }, src ? el("img", { src: artUrl(src, 260), alt: "", loading: "lazy", decoding: "async", onerror: (e) => e.target.remove() }) : null, going ? el("span", { class: "track", style: { "--p": going.position / going.duration } }, el("i")) : null),
      el("span", { class: "line-words" }, el("b", { dir: "auto" }, it.showTitle || it.title), it.showId ? el("small", {}, seOf(it)) : null));
      return line;
    }));
  };

  // ---------- telling the device ----------
  const cmd = async (what, args = {}) => {
    const d = dev();
    if (!d) return { ok: false };
    const r = await command(d.deviceId, what, args);
    if (!r.ok && r.error !== "slow-down") toast(r.message || "That didn't work");
    if (!r.ok) paint();
    return r;
  };
  // (shown at once; the device's older word does not undo it while ours is on its way)
  const toggle = async () => {
    view.position = at();
    view.at = performance.now();
    view.paused = !view.paused;
    paintPlay();
    view.toggling = true;
    await cmd("toggle");
    view.toggling = false;
  };
  const setMute = async () => {
    view.muted = !view.muted;
    paintVolume();
    view.muting = true;
    await cmd("mute", { on: view.muted });
    view.muting = false;
  };
  const press = (key) => { buzz(key === "ok" ? 14 : 8); return cmd("key", { key }); };
  const land = (to, ms) => { view.position = to; view.at = performance.now(); view.holdUntil = performance.now() + ms; paintClock(); };
  const skip = (by) => { buzz(); land(Math.max(0, Math.min(view.duration || Infinity, at() + by)), 2500); cmd("skip", { by }); };
  // the bar follows the finger, and the TV hears about it once, when it is let go
  const drag = () => { view.dragging = true; paintClock(); };
  const drop = () => {
    if (!view.dragging) return;
    view.dragging = false;
    const to = (seek.value / 1000) * view.duration;
    land(to, 3000);
    buzz(10);
    cmd("seek", { to: Math.round(to * 10) / 10 });
  };
  seek.addEventListener("pointerdown", drag);
  seek.addEventListener("input", drag);
  seek.addEventListener("change", drop);
  seek.addEventListener("pointerup", () => setTimeout(drop, 0));
  seek.addEventListener("keydown", (e) => e.stopPropagation());

  // a swipe is an arrow, and a long one keeps stepping
  let from = null;
  let swiped = false;
  pad.addEventListener("pointerdown", (e) => { from = { x: e.clientX, y: e.clientY, id: e.pointerId, dir: null }; swiped = false; });
  pad.addEventListener("pointermove", (e) => {
    if (!from || e.pointerId !== from.id) return;
    const [dx, dy] = [e.clientX - from.x, e.clientY - from.y];
    if (Math.hypot(dx, dy) < (from.dir ? 70 : 28)) return;
    from = { x: e.clientX, y: e.clientY, id: from.id, dir: Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up" };
    swiped = true;
    press(from.dir);
  });
  for (const t of ["pointerup", "pointercancel", "pointerleave"]) pad.addEventListener(t, () => { from = null; });
  pad.addEventListener("click", (e) => { if (swiped) { swiped = false; e.stopPropagation(); e.preventDefault(); } }, true);
  pad.addEventListener("contextmenu", (e) => e.preventDefault());
  // (on the pad the keyboard's arrows are the TV's, not this page's)
  pad.addEventListener("keydown", (e) => {
    const key = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", Enter: "ok", " ": "ok", Backspace: "back" }[e.key];
    if (!key) return;
    e.preventDefault();
    e.stopPropagation();
    press(key);
  });
  const onMove = (e) => { if (pad.contains(document.activeElement)) e.preventDefault(); };
  document.addEventListener("nav-move", onMove);

  // ---------- the lists ----------
  const pickSubs = async () => {
    const n = nowOf();
    if (!n) return;
    const val = el("b", {});
    const show = (v) => { val.textContent = v ? `${v > 0 ? "+" : ""}${v.toFixed(1)} s` : "In time"; };
    show(n.subDelay || 0);
    const nudge = async (by) => { buzz(); const was = nowOf()?.subDelay || 0; show(Math.round((was + by) * 10) / 10); if (!(await cmd("sub_delay", { by })).ok) show(was); };
    const foot = n.sub ? el("div", { class: "rm-late", role: "group", "aria-label": "Subtitle timing" }, el("span", {}, "Timing"),
      button("icon-btn", "Subtitles earlier", icons.minus, "remote.subdelay", () => nudge(-0.5)), val, // data-ui
      button("icon-btn", "Subtitles later", icons.plus, "remote.subdelay", () => nudge(0.5))) : null; // data-ui
    const pick = await pickOne({ title: "Subtitles", rows: [{ label: "Off", value: { id: null }, on: !n.sub, ui: "remote.sheet.pick" }, ...n.subs.map((t) => ({ label: t.label || t.id, value: { id: t.id }, on: n.sub === t.id, ui: "remote.sheet.pick" }))], foot });
    if (pick) cmd("sub", pick);
  };
  const pickSound = async () => {
    const n = nowOf();
    if (!n) return;
    const pick = await pickOne({ title: "Sound", rows: n.audios.map((t) => ({ label: t.label || t.id, value: { id: t.id }, on: n.audio === t.id, ui: "remote.sheet.pick" })) });
    if (pick && pick.id !== n.audio) cmd("audio", pick);
  };
  const pickDevice = async () => { if (getDevices().length > 1) { const d = await chooseDevice("Your TVs", { always: true }); if (d) select(d.deviceId); } };
  const rename = () => {
    const d = dev();
    if (!d) return;
    const input = el("input", { class: "in focusable", type: "text", maxlength: "40", value: d.name, "aria-label": "Name", autocomplete: "off", dir: "auto" });
    const save = async () => { const to = input.value.trim(); dlg.close("ok"); if (to && to !== d.name) await cmd("rename", { name: to }); };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") save(); });
    const dlg = openDialog({ title: "Name it", size: "s", body: [input], focus: input, actions: [el("button", { type: "button", class: "btn btn-primary focusable", onclick: save }, "Save")] });
  };

  // ---------- which device ----------
  const select = (id) => {
    deviceId = id;
    ls.set(LAST_KEY, id);
    view.nowId = null;
    watchDevice(id);
    const want = `#/remote/${encodeURIComponent(id)}`;
    if (location.hash !== want) history.replaceState(history.state, "", want);
    paint();
  };
  const settle = () => {
    const list = getDevices();
    if (dev() || !list.length) return; // (none on: the one asked for may come back, a restart)
    if (deviceId && params.id) return; // asked for by name, and gone: the page says so
    const last = ls.get(LAST_KEY);
    select((list.find((x) => x.state?.now) || (last && findDevice(last)) || list[0]).deviceId);
  };

  const off = [onDevices(() => { settle(); paint(); }), onDeviceState((id) => { if (id === deviceId) paint(); })];
  const clock = setInterval(() => { if (!view.paused && !view.dragging && screen.dataset.state === "playing") paintClock(); }, 500);
  const line = setInterval(paint, 2000); // (the line to the server: here again, or gone)
  if (deviceId) watchDevice(deviceId);
  settle();
  setView("now");
  paint();
  if (!matchMedia("(pointer: coarse)").matches) setTimeout(() => focusOn(screen.dataset.state === "playing" ? playBtn : where.disabled ? more : where), 60);

  const onBack = (e) => { e.preventDefault(); leave(); };
  document.addEventListener("ui-back", onBack);
  const leave = () => (cameFrom() ? history.back() : navigate("#/")); // (opened from a link: what lies behind is not Aurora's)

  untilLeave(() => {
    gone = true;
    for (const f of off) f();
    clearInterval(clock);
    clearInterval(line);
    watchDevice(null);
    document.removeEventListener("ui-back", onBack);
    document.removeEventListener("nav-move", onMove);
    document.documentElement.classList.remove("remote-open");
    popScope(screen);
  });
};
