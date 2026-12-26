// Getting what is not here yet. Play presses this: it picks the copy that
// fits best, asks the server for it, and says honestly how long it will take.
import { api } from "../api.js";
import { state, downloads } from "../state.js";
import { toast, openDialog, confirmSheet, el } from "../ui.js";
import { isEarly } from "../releaseWords.js";
import { inMyList, setInMyList } from "../mylist.js";
import { nameOf, asItem } from "./data.js";

const LIVE = ["pending", "approved", "downloading"];
export const isLive = (job) => !!job && LIVE.includes(job.status);
export const sameThing = (t, job, ep) => !!job && !!t.imdbId && job.imdbId === t.imdbId && (ep ? job.season === ep.season && job.episode === ep.episode : !job.season);
export const jobOf = (t, ep = null) => [...downloads.values()].find((j) => isLive(j) && !j.replaces && sameThing(t, j, ep)) || null;

// What is out there for a film or one episode. Asked once a visit.
export const look = (t, ep = null) => {
  t.looked = t.looked || new Map();
  const key = ep ? `${ep.season}:${ep.episode}` : "film";
  if (!t.looked.has(key)) {
    t.looked.set(key, api.torrentSources({ type: t.isShow ? "series" : "movie", title: t.imdbId, year: t.year, season: ep && ep.season, episode: ep && ep.episode })
      .then(({ streams, release }) => {
        let list = streams || [];
        if (list.some((s) => s.seeders > 0)) list = list.filter((s) => s.seeders > 0);
        return { streams: list, release: release || null, best: bestOf(list) };
      })
      .catch(() => { t.looked.delete(key); return { streams: [], release: null, best: null, failed: true }; }));
  }
  return t.looked.get(key);
};
// Never by itself: a cinema recording, a dub, or one somebody here said was bad.
export const isGood = (s) => !isEarly(s) && !s.dubbed && !s.badHere;
// The most there is to get, for the title's page: how sharp, and the best picture and sound of that sharpness.
const RANK = ["Dolby Vision", "HDR10+", "HDR10", "HLG", "Dolby Atmos", "DTS:X", "DTS-HD MA", "TrueHD", "DTS-HD", "DTS", "Dolby Digital+", "Dolby Digital"];
export const upTo = (streams) => {
  const good = streams.filter((s) => isGood(s) && !s.hardsub);
  const alive = good.some((s) => s.seeders >= 5) ? good.filter((s) => s.seeders >= 5) : good;
  const quality = ["2160p", "1080p", "720p"].find((q) => alive.some((s) => s.quality === q));
  if (!quality) return null;
  const all = new Set(alive.filter((s) => s.quality === quality).flatMap((s) => s.formats || []));
  const best = (from, to) => RANK.slice(from, to).find((f) => all.has(f));
  return { quality, formats: [best(0, 4), best(4)].filter(Boolean) };
};
const bestOf = (list) => list.find((s) => s.recommended && isGood(s)) || list.find((s) => isGood(s) && !s.hardsub) || list.find(isGood) || null;

// Asks the server for one copy. -> the job, or null (and the person was told why)
export const fetchCopy = async (t, ep, s, { another = false } = {}) => {
  try {
    const r = await api.requestDownload({
      infoHash: s.infoHash, fileIdx: s.fileIdx, type: t.isShow ? "show" : "movie", imdbId: t.imdbId,
      title: t.title, label: ep ? `${t.title} \u00b7 S${ep.season} E${ep.episode}` : t.title, year: t.year || null, poster: t.poster || null,
      quality: s.quality, sizeBytes: s.sizeBytes || 0, season: ep ? ep.season : null, episode: ep ? ep.episode : null,
      provider: s.provider || null, release: s.release || s.filename || null, seeders: s.seeders || 0,
      profile: state.profile ? state.profile.id : null, ...(another ? { another: true } : {}),
    });
    if (r.job) { downloads.set(r.job.id, { ...r.job, mine: true }); return downloads.get(r.job.id); }
    toast(r.error || (r.alreadyAvailable ? "That one is here already" : "That didn't work. Try again."));
  } catch (err) {
    toast((err && err.message) || "That didn't work. Try again.");
  }
  return null;
};

const listLine = (t) => (state.profile && !inMyList(asItem(t)) ? { label: "Put it on My List", do: () => setInMyList(asItem(t), true) } : null);

// The one press: -> a job on its way, or null. `choose`: opens every file, for
// when nothing fits by itself.
export const getIt = async (t, ep, { choose }) => {
  const going = jobOf(t, ep);
  if (going) return going;
  const { best, streams, release, failed } = await look(t, ep);
  if (failed) { toast("The search didn't answer. Try again in a moment."); return null; }
  if (best) return fetchCopy(t, ep, best);
  const early = streams.filter(isEarly)[0];
  if (early) {
    // Only copies from before it came out: said plainly, and never by itself.
    const yes = await confirmSheet({ title: (release && release.line) || "Only an early copy so far", text: "What there is now was filmed in a cinema: the picture and sound are poor. A good copy usually follows within weeks.", ok: "Get it anyway", cancel: "I'll wait" });
    return yes ? fetchCopy(t, ep, early) : null;
  }
  if (streams.length) { choose(); return null; }
  const later = listLine(t);
  const d = openDialog({
    title: (release && release.line) || "Not to be found yet", size: "s",
    body: [el("p", { class: "modal-text" }, (release && release.note) || `Nobody has ${nameOf(t, ep)} right now. Try again another day.`)],
    actions: [
      el("button", { type: "button", class: "btn focusable", onclick: () => d.close() }, "Close"),
      later && el("button", { type: "button", class: "btn btn-primary focusable", onclick: () => { d.close(); later.do(); } }, later.label),
    ],
  });
  return null;
};
