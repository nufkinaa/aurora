// "Save the file to this computer" (also offered on a phone whose browser cannot keep films inside
// Aurora: over plain http): the video and the subtitles that come with it, each handed
// to the browser as a file of its own. Not a zip: the video keeps a download that can go on
// after a break, and every .srt lands beside it under a matching name, where a desktop player
// looks for it.
import { el, icons, fmtBytes, toast, openDialog } from "./ui.js";
import { byLanguage } from "./lang.js";
import { ls } from "./store.js";

export const hereWord = () => (matchMedia("(pointer: coarse)").matches ? "device" : "computer");

// The languages they took last time: a season is saved episode by episode.
const PREF_KEY = "aurora-download-subs";
const readPref = () => { const kept = ls.json(PREF_KEY); return Array.isArray(kept) ? kept : []; };

const saveFiles = async (files, wanted, withVideo) => {
  // subtitles first: a few KB each, done before the video takes the line
  const subs = files.flatMap((f) => f.subtitles.filter((t) => wanted.has(t.name)).map((t) => t.downloadUrl));
  const urls = [...subs, ...(withVideo ? files.map((f) => f.videoUrl) : [])];
  toast(urls.length > 1 ? `Saving ${urls.length} files. If your browser asks, allow them all.` : `Saving to this ${hereWord()}`);
  for (const url of urls) {
    const link = el("a", { href: url, download: "", style: { display: "none" } });
    document.body.append(link);
    link.click();
    link.remove();
    await new Promise((r) => setTimeout(r, 300)); // (several in one moment get dropped)
  }
};

// files: [{ videoUrl, sizeBytes, subtitles: [{ label, lang, downloadUrl }] }]
export const showDownloadPicker = ({ title, files }) => {
  const ready = (files || []).filter((f) => f && f.videoUrl).map((f) => {
    // one of each language, the best one (what lies inside the video has no file of its own)
    const subs = (f.subtitles || []).filter((t) => t.downloadUrl);
    return { videoUrl: f.videoUrl, sizeBytes: f.sizeBytes || 0, subtitles: byLanguage(subs).map((g) => ({ name: g.name, downloadUrl: subs[g.at[0]].downloadUrl })) };
  });
  if (!ready.length) { toast("Nothing to save yet"); return; }

  const counts = new Map();
  for (const f of ready) for (const t of f.subtitles) counts.set(t.name, (counts.get(t.name) || 0) + 1);
  // nothing to choose between: the file at once
  if (!counts.size) { saveFiles(ready, new Set(), true); return; }

  // what they took last time, or every language the first time
  const last = new Set(readPref());
  const picked = new Set([...counts.keys()].some((n) => last.has(n)) ? [...counts.keys()].filter((n) => last.has(n)) : counts.keys());
  const VIDEO = ready.length > 1 ? `${ready.length} videos` : "The video";
  picked.add(VIDEO);

  const go = el("button", { type: "button", "data-ui": "downloadpicker.confirm", class: "btn btn-primary focusable" });
  const sum = () => {
    const n = (picked.has(VIDEO) ? ready.length : 0) + ready.reduce((k, f) => k + f.subtitles.filter((t) => picked.has(t.name)).length, 0);
    go.textContent = n > 1 ? `Save ${n} files` : "Save";
    go.disabled = !n;
  };
  const row = (key, name, about) => el("button", {
    type: "button", role: "checkbox", class: "line focusable", "aria-checked": String(picked.has(key)),
    onclick: (e) => { if (!picked.delete(key)) picked.add(key); e.currentTarget.setAttribute("aria-checked", String(picked.has(key))); sum(); },
  },
    el("span", { class: "line-words" }, el("b", {}, name), about ? el("small", {}, about) : null),
    el("i", { class: "tick", html: icons.check, "aria-hidden": "true" }));

  const bytes = ready.reduce((n, f) => n + f.sizeBytes, 0);
  const rows = [
    row(VIDEO, VIDEO, bytes ? fmtBytes(bytes) : null),
    ...[...counts].map(([name, n]) => row(name, `${name} subtitles`, n < ready.length ? `For ${n} of ${ready.length} episodes` : null)),
  ];
  sum();
  const dlg = openDialog({
    title: `Save to this ${hereWord()}`, sub: title, size: "s", cls: "pick-many",
    body: [el("div", { class: "pick-list", role: "group", "aria-label": "Files" }, rows)],
    actions: [go],
    focus: go,
    onClose: () => window.removeEventListener("hashchange", shut),
  });
  // (it hangs on <body>: another screen must not find it still there)
  const shut = () => dlg.close();
  window.addEventListener("hashchange", shut);
  go.onclick = () => {
    ls.setJson(PREF_KEY, [...counts.keys()].filter((n) => picked.has(n)));
    shut();
    saveFiles(ready, picked, picked.has(VIDEO));
  };
};
