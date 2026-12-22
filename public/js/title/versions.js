// Versions: the one door to every copy of a film or an episode. What is here
// comes first, with a tick at the one Play uses; pressing another makes that
// the one, on every device, until something else is chosen. Below it a few
// plain choices to get, and every file for who wants to look.
import { api, forgetWarm } from "../api.js";
import { land } from "../land.js";
import { state } from "../state.js";
import { el, icons, openDialog, toast, fmtBytes, formatBadges, resBadge } from "../ui.js";
import { isEarly, sourceBadge, earlyOk } from "../releaseWords.js";
import { nameOf, readLib } from "./data.js";
import { look, isGood, fetchCopy, jobOf } from "./get.js";
import { playFile } from "./stream.js";

const tierOf = (c) => { const r = resBadge(c); return r === "HD" ? "1080p" : r || "This copy"; };
const FULL = { DD: "Dolby Digital", "DD+": "Dolby Digital+" };
const wordsOf = (c) => [...formatBadges(c, { max: 4, codec: false, subs: false }).filter((f) => !/^(4K|1080p|720p|SD)$/.test(f)).map((f) => FULL[f] || f), c.sizeBytes ? fmtBytes(c.sizeBytes) : null].filter(Boolean).join(", ");

// The copies that are here of the film, or of this episode.
export const copiesOf = (t, ep = null) => (ep ? ep.files : t.lib ? (t.lib.versions || [t.lib]) : []);
export const choose = async (t, ep, id) => {
  if (!state.profile) return;
  await api.chooseVersion(state.profile.id, id);
  forgetWarm("/api/item/");
  if (ep) t.lib.chosenVersions = [...(t.lib.chosenVersions || []).filter((x) => !ep.files.some((f) => f.id === x)), id];
  await readLib(t, ep ? t.lib.id : id);
};

// At most five to get, each clearly another thing than the one before it.
const SMALL = 0.62;
const plainChoices = (streams, have) => {
  const good = streams.filter((s) => isGood(s) && !s.hardsub && s.sizeBytes > 0);
  const at = (q) => good.filter((s) => s.quality === q);
  const biggest = (l) => l.reduce((a, b) => (!a || b.sizeBytes > a.sizeBytes ? b : a), null);
  const smallest = (l) => l.reduce((a, b) => (!a || b.sizeBytes < a.sizeBytes ? b : a), null);
  const alive = (l) => (l.some((s) => s.seeders >= 5) ? l.filter((s) => s.seeders >= 5) : l);
  const [uhd, hd, sd] = [alive(at("2160p")), alive(at("1080p")), alive(at("720p"))];
  const usual = hd.find((s) => s.recommended) || hd[0];
  const out = [];
  const add = (s, label) => {
    if (!s || out.some((o) => o.s === s) || have.some((c) => c.sizeBytes && Math.abs(c.sizeBytes - s.sizeBytes) < s.sizeBytes * 0.01)) return;
    out.push({ s, label });
  };
  add(uhd[0], "4K");
  const top = biggest(hd);
  if (top && usual && top.sizeBytes > usual.sizeBytes * 1.6) add(top, "1080p, the finest");
  add(usual, "1080p");
  const low = smallest(hd);
  if (low && usual && low.sizeBytes < usual.sizeBytes * SMALL) add(low, "1080p, a small file");
  add(sd[0], "720p");
  return out.slice(0, 5);
};

const LANG = { EN: "English", HE: "Hebrew", HI: "Hindi", FR: "French", DE: "German", ES: "Spanish", IT: "Italian", RU: "Russian", JA: "Japanese", KO: "Korean", PT: "Portuguese", PL: "Polish", TR: "Turkish", ZH: "Chinese" };
const langWords = (s) => {
  const l = (s.languages || []).map((c) => LANG[c] || c);
  return l.length > 3 ? `${l.length} languages` : l.length ? l.join(" and ") : null;
};

// onChange(): the page draws itself again. onGet(job): something is on its way. onPick(ep):
// they came from the film for another one, so it goes on in the one they press.
export const openVersions = (t, ep, { onChange, onGet, onPick, all = false }) => {
  const name = nameOf(t, ep);
  let page = all ? "all" : "main";
  let found = null;
  let filter = null;
  const sources = t.canGet && !(state.profile && state.profile.kids);
  const d = openDialog({ title: "Versions", sub: name, size: "m", cls: "versions", back: () => (page === "all" && !all ? main() : d.close("esc")) });
  const bar = el("div", { class: "file-bar hidden" }); // between the head and the list: it stays while the files scroll
  d.body.before(bar);
  const open = () => d.wrap.isConnected && !d.wrap.classList.contains("leaving");
  const cur = () => (ep ? t.seasons.flatMap((s) => s.episodes).find((e) => e.season === ep.season && e.episode === ep.episode) || ep : null);
  const usedId = () => (ep ? cur().local && cur().local.id : t.lib && t.lib.id);

  const get = async (s, row) => {
    if (!(await earlyOk(s, "download"))) return;
    row.classList.add("busy");
    const job = await fetchCopy(t, ep, s, { another: copiesOf(t, cur()).length > 0 });
    row.classList.remove("busy");
    if (!job) return;
    d.close("got");
    onGet(job);
  };

  const hereRow = (c) => {
    const on = c.id === usedId();
    return el("button", { type: "button", class: "line version focusable", role: "radio", "aria-checked": String(on), "data-ui": "detail.source.play", onclick: async (e) => {
      if (c.id === usedId()) return;
      const row = e.currentTarget;
      row.classList.add("busy");
      try { await choose(t, ep, c.id); onChange(); if (onPick && open()) { d.close("picked"); return onPick(cur()); } if (open()) main(); land(d.body.querySelector("[aria-checked=true]")); } catch { row.classList.remove("busy"); toast("That didn't work. Try again."); }
    } }, el("span", {}, el("b", {}, tierOf(c)), el("small", { dir: "auto" }, wordsOf(c) || c.fileName || "")), el("span", { class: "version-tick", "aria-hidden": "true", html: on ? icons.check : "" }));
  };
  const getRow = ({ s, label }) => el("button", { type: "button", class: "line version focusable", "data-ui": "detail.source.download", onclick: (e) => get(s, e.currentTarget) },
    el("span", {}, el("b", {}, label), el("small", {}, [...(s.formats || []).slice(0, 3), langWords(s), fmtBytes(s.sizeBytes)].filter(Boolean).join(", "))),
    el("span", { class: "version-get", "aria-hidden": "true", html: icons.plus }));

  const main = () => {
    page = "main";
    bar.classList.add("hidden");
    const here = copiesOf(t, cur());
    const more = el("div", { class: "version-more" });
    d.set({ title: "Versions", sub: name, body: [
      here.length ? el("div", { role: "radiogroup", "aria-label": "Here" }, here.map(hereRow)) : null,
      sources ? el("h3", { class: "version-head" }, here.length ? "Get another" : "Get one") : null,
      sources ? more : null,
    ], focus: () => d.body.querySelector("[aria-checked=true]") || d.head.querySelector(".modal-x") });
    if (!sources) return;
    const fillIn = () => {
      const going = jobOf(t, ep);
      const list = plainChoices(found.streams, here);
      more.replaceChildren(...[
        going ? el("p", { class: "modal-text" }, "One is on its way already.") : null,
        ...list.map(getRow),
        !list.length ? el("p", { class: "modal-text" }, found.failed ? "The search didn't answer. Try again in a moment." : (found.release && found.release.line) || "Nothing else fits right now.") : null,
        found.streams.length ? el("button", { type: "button", class: "line version focusable", "data-ui": "detail.sources.more", onclick: everything }, el("b", {}, "All files"), el("span", { class: "val", html: `<span>${found.streams.length}</span>${icons.chevronRight}` })) : null,
      ].filter(Boolean));
    };
    if (found) return fillIn();
    more.append(...[0, 1, 2].map(() => el("div", { class: "line version", "aria-hidden": "true" }, el("span", {}, el("i", { class: "skeleton", style: "width:86px;height:17px" }), el("i", { class: "skeleton", style: "width:190px;height:13px" })))));
    look(t, ep).then((r) => { found = r; if (open() && page === "main") fillIn(); });
  };

  const everything = () => {
    page = "all";
    const qs = ["2160p", "1080p", "720p", "SD"].filter((q) => found.streams.some((s) => s.quality === q));
    const list = el("div", {});
    const paint = () => {
      const shown = found.streams.filter((s) => !filter || s.quality === filter);
      list.replaceChildren(...shown.map((s) => {
        const warn = [sourceBadge(s), s.dubbed && "Dubbed", s.badHere && `Reported here: ${s.badHere.label}`].filter(Boolean).join(", ");
        return el("div", { class: "file" },
          el("button", { type: "button", class: "line version focusable", "data-ui": "detail.source.download", title: s.release || s.filename || "", onclick: (e) => get(s, e.currentTarget) },
            el("span", {}, el("b", { dir: "auto" }, s.release || s.filename || "A file without a name"),
              el("small", {}, [s.quality === "2160p" ? "4K" : s.quality, ...(s.formats || []).slice(0, 2), langWords(s), s.sizeBytes ? fmtBytes(s.sizeBytes) : null, `${s.seeders || 0} sharing`].filter(Boolean).join(", ")),
              warn ? el("small", { class: isEarly(s) || s.badHere ? "bad" : "" }, warn) : null)),
          el("button", { type: "button", class: "icon-btn focusable", "aria-label": `Play it now, without keeping it: ${s.release || ""}`, title: "Play it now, without keeping it", "data-ui": "detail.sources", html: icons.play, onclick: async () => {
            if (!(await earlyOk(s, "play"))) return;
            d.close("got");
            playFile(t, ep, s, found.streams);
          } }));
      }));
    };
    paint();
    const words = qs.length > 1 ? el("div", { class: "words", role: "tablist", "aria-label": "Sharpness" }, [null, ...qs].map((q) => el("button", { type: "button", class: "focusable", role: "tab", "aria-selected": String(q === filter), "data-ui": "detail.sources.fold", onclick: (e) => {
      filter = q;
      for (const b of words.children) b.setAttribute("aria-selected", String(b === e.currentTarget));
      paint();
    } }, q === null ? "All" : q === "2160p" ? "4K" : q))) : null;
    const back = all ? null : el("button", { type: "button", class: "icon-btn focusable", "aria-label": "Back to the choices", html: icons.chevronLeft, onclick: main });
    bar.replaceChildren(...[back, words].filter(Boolean));
    bar.classList.toggle("hidden", !bar.children.length);
    d.set({ title: "All files", sub: name, body: list, focus: () => list.querySelector("button") });
  };

  if (all) look(t, ep).then((r) => { found = r; if (open()) everything(); });
  else main();
};
