// "Something wrong with this one?": two taps. Say what is wrong, and Aurora
// gets the best other copy by itself. The one you have plays until the new
// one is in; the bad one is not picked again (src/media/replace.js).
// Anything else goes to the admin in your own words.
// Opened from a title's page, an episode's menu, the player and Downloads.
import { el, toast, openDialog } from "./ui.js";
import { api } from "./api.js";
import { state, downloads } from "./state.js";
import { onMessage } from "./ws.js";
import { track } from "./usage.js";
import { isEarly } from "./releaseWords.js";
import { reportContext, showReportSheet } from "./report.js";
import { navigate } from "./router.js";
import { whenWords, shareOf } from "./onway.js";

export const COPY_PROBLEM = "Something wrong with this one?";
export const GET_ANOTHER = "Get another";
export const WRONG = [
  { id: "picture", label: "The picture is bad" },
  { id: "sound", label: "The sound is bad" },
  { id: "burned", label: "Subtitles are part of the picture" },
  { id: "language", label: "It's in the wrong language" },
  { id: "other", label: "It stops or won't play" },
];

// Who may: a grown-up, on a server that can fetch.
export const canOfferReplace = () => !!(state.profile && !state.profile.kids && state.torrents !== false);

const fits = (s, why) => !isEarly(s) && !s.badHere && !s.tried && !s.dubbed && !s.voiceOver && s.langFit !== "other" && !(why === "burned" && s.hardsub);

// `why`: what is wrong was said already (one of WRONG, chosen in the player).
export const openReplaceSheet = ({ libraryId, title = "", onAll = null, why = null } = {}) => {
  if (!libraryId) return;
  const who = state.profile ? state.profile.id : null;
  let stop = null;
  let what = null; // the film or the episode this is about
  // its versions, on its own page (a press made there opens them in place)
  const versions = onAll || (() => what && navigate(what.type === "episode" ? `#/show/${what.showId}?s=${what.season}&e=${what.episode}&versions=1` : `#/movie/${what.id}?versions=1`));
  const d = openDialog({ title: COPY_PROBLEM, sub: title || null, size: "s", cls: "wrong", onClose: () => { if (stop) stop(); } });
  const open = () => d.wrap.isConnected && !d.wrap.classList.contains("leaving");
  const button = (label, onclick, ui, primary = false) => el("button", { type: "button", class: `btn focusable${primary ? " btn-primary" : ""}`, "data-ui": ui, onclick }, label);
  const context = async () => ({ ...(await reportContext()), title: title || null, itemId: libraryId });

  const onItsWay = (r) => {
    const word = el("p", { class: "modal-text", "aria-live": "polite" });
    const bar = el("div", { class: "track" }, el("i"));
    const paint = (job) => { word.textContent = job.replaceWait || job.waiting ? "Ready. It takes over when nobody is watching this one." : `${whenWords(job)}. This one plays until then.`; bar.style.setProperty("--p", shareOf(job)); };
    paint(downloads.get(r.jobId) || r);
    d.set({ title: "Another one is on its way", sub: title || null, body: [word, bar], actions: [
      r.mine && button("Stop it", async () => {
        try { await api.replaceCancel(libraryId, who); d.close(); toast("Stopped. Yours stays."); } catch (err) { toast((err && err.message) || "That didn't work. Try again."); }
      }, "replace.cancel"), // data-ui
      button("Close", () => d.close(), null, true),
    ] });
    stop = onMessage("download_update", ({ job }) => {
      if (!job || !job.replaces || job.replaces.libraryId !== libraryId) return;
      if (["done", "error", "canceled", "declined"].includes(job.status)) return d.close();
      paint(job);
    });
  };
  const nothing = (why, line) => d.set({
    title: "No better one right now", sub: title || null,
    body: [el("p", { class: "modal-text" }, line || "Every other copy out there has the same trouble, or worse.")],
    actions: [
      button(`Tell ${state.adminName}`, async () => {
        try { await api.report(`Problem with this copy: ${why.label}`, await context(), state.profile ? state.profile.name : null); toast("Sent. Thank you."); } catch { toast("That didn't work. Try again."); }
        d.close();
      }, "replace.other.send"), // data-ui
      onAll || what ? button("See all files", () => { d.close(); versions(); }, "replace.pick") : button("Close", () => d.close()), // data-ui
    ],
  });
  const looking = () => d.set({ title: "Looking for a better one", sub: title || null, body: [el("div", { class: "wrong-wait", role: "status" }, el("span", { class: "mini-spinner" }), el("span", {}, "One moment"))] });
  const pick = async (why) => {
    looking();
    try {
      const { streams = [] } = await api.replaceSources(libraryId, who, why.id);
      if (!open()) return;
      const best = streams.find((s) => s.recommended && fits(s, why.id)) || streams.find((s) => fits(s, why.id));
      if (!best) return nothing(why);
      const note = why.id === "other" ? why.label : undefined;
      await api.replaceCopy(libraryId, { profile: who, reason: why.id, note, source: { infoHash: best.infoHash, fileIdx: best.fileIdx || 0 }, context: { ...(await context()), note: note || null } });
      track("feat", { f: "replace" });
      d.close();
      toast("Getting another one. This one plays until then.", null, { label: "Undo", onClick: () => api.replaceCancel(libraryId, who).then(() => toast("Stopped. Yours stays.")).catch(() => {}) });
    } catch (err) {
      if (open()) nothing(why, (err && err.message) || "The search didn't answer. Try again in a moment.");
    }
  };

  const said = WRONG.find((w) => w.id === why);
  if (said) looking();
  else d.set({ title: COPY_PROBLEM, sub: title || null, body: WRONG.map((w) =>
    el("button", { type: "button", class: "line focusable", "data-ui": "replace.reason", onclick: () => pick(w) }, el("b", {}, w.label)))
    .concat(el("button", { type: "button", class: "line focusable", "data-ui": "replace.other", onclick: () => { d.close(); showReportSheet({ of: { id: libraryId, title } }); } }, el("b", {}, "Something else"))), focus: d.card });
  api.replaceInfo(libraryId, who).then((r) => {
    if (!open()) return;
    what = r.item || null;
    if (r.active) onItsWay(r.active);
    else if (!r.can) d.set({ title: COPY_PROBLEM, sub: title || null, body: [el("p", { class: "modal-text" }, r.why || "This one can't be replaced from here.")], actions: [button("Close", () => d.close(), null, true)] });
    else if (said) pick(said);
  }).catch(() => { if (said && open()) pick(said); });
};
