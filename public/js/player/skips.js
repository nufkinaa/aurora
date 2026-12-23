// Skip intro, and the "Previously on" before it: one button, always in the same place, so the
// first tap lands. After two in a row it asks once whether to do it by itself for this show.
import { el } from "../ui.js";
import { api } from "../api.js";
import { state, setPersonPref, progressFor } from "../state.js";
import * as offline from "../offline.js";
import { track } from "../usage.js";
import { ls } from "../store.js";

const ASK_KEY = "aurora-skips"; // { show, last: episode, n, asked: [shows] }
const ASK_AFTER = 2;
const ASK_MS = 9000;
const WEEK_MS = 7 * 24 * 3600 * 1000;
// An episode nobody has measured yet is read by the server when it is asked about: asked again
// after these waits (the TV's: playerRules.ts).
const ASK_AGAIN_MS = [8000, 15000, 30000, 60000];

export const addSkips = (player) => {
  const { item, isEpisode, isStreamEpisode, video, overlay, effTime, seekTo } = player;
  const showKey = isEpisode ? `show:${item.showId}` : isStreamEpisode ? `imdb:${item.imdbId}` : null;
  const showId = isEpisode ? item.showId : item.imdbId || null;
  let intro = item._offline && item.introMark ? item.introMark : null; // marked by hand, for the whole show
  let autoIntro = null; // found in the file
  player.creditsStart = null;
  player.creditsScene = false; // something comes after the credits: the next card does not count over it
  player.autoRecap = null;

  const heard = (r) => {
    if (!r) return;
    const ok = (x) => x && isFinite(x.start) && isFinite(x.end) && x.end > x.start;
    if (ok(r.intro)) autoIntro = r.intro;
    if (ok(r.recap)) player.autoRecap = r.recap;
    if (r.credits && isFinite(r.credits.start)) {
      player.creditsStart = r.credits.start;
      player.creditsScene = !!r.credits.scene;
    }
    player.paintScrubMarks();
  };
  if (showKey && !item._local) {
    api.intro(showKey).then((r) => {
      if (r && isFinite(r.start) && isFinite(r.end)) intro = r;
      player.paintScrubMarks();
    }).catch(() => {});
  }
  if (isEpisode) {
    // a saved copy brings its own; the server's answer wins when it can be reached
    if (item._offline && item.segments) heard(item.segments);
    const ask = (n) => api.introAuto(item.id).then((r) => {
      if (player.exited) return;
      heard(r);
      if (item._offline && r && !r.pending) {
        offline.patchSaved(item.id, { segments: { intro: r.intro || null, recap: r.recap || null, credits: r.credits || null }, extrasAt: Date.now() }).catch(() => {});
      }
      if (r && r.pending && n < ASK_AGAIN_MS.length) setTimeout(() => { if (!player.exited) ask(n + 1); }, ASK_AGAIN_MS[n]);
    }).catch(() => {});
    ask(0);
  } else if (isStreamEpisode) {
    api.segments({ imdbId: item.imdbId, season: item.season, episode: item.episode, duration: item.duration || 0 }).then(heard).catch(() => {});
  }
  const activeIntro = player.activeIntro = () => intro || autoIntro;

  // What there is to skip at this moment. Never in its last second: a jump to "a second from
  // now" reads as a broken button.
  // (just skipped: the clock says the old second a moment longer, until the jump lands)
  let gone = null;
  const nowIn = () => {
    const t = effTime();
    const inside = (x) => x && t >= x.start && t < x.end - 1;
    if (gone && inside(gone.range) && Date.now() - gone.at < 8000) return null;
    gone = null;
    if (inside(player.autoRecap)) return { kind: "recap", range: player.autoRecap };
    return inside(activeIntro()) ? { kind: "intro", range: activeIntro() } : null;
  };

  // ---------- by itself ----------
  const prefs = () => (state.profile && state.profile.prefs) || {};
  const shows = () => (Array.isArray(prefs().skipShows) ? prefs().skipShows : []); // (the same list on the TV: skipRules.ts)
  const byItself = () => prefs().skipIntros === true || shows().includes(showId);
  player.skipsShow = () => !!showId && shows().includes(showId);
  player.skipShow = (on) => setPersonPref("skipShows", [...(on ? [showId] : []), ...shows().filter((x) => x !== showId)].slice(0, 200));
  // The "Previously on" goes too when the episode before it was seen this week.
  let seenLately = false;
  if (isEpisode && !item._offline && byItself()) {
    player.show().then((show) => {
      const all = (show.seasons || []).flatMap((s) => s.episodes || []);
      const before = all[all.findIndex((e) => e.id === item.id) - 1];
      const p = before && progressFor(before.id);
      seenLately = !!(p && Date.now() - new Date(p.updatedAt || 0).getTime() < WEEK_MS);
    }).catch(() => {});
  }
  const left = new Set(); // skipped once by itself in this visit: "Watch it" stays watched
  const alone = (seg) => !left.has(seg.kind) && item.episode !== 1 && !player.inParty() && byItself() && (seg.kind === "intro" || seenLately);

  // ---------- the button ----------
  const spot = el("div", { class: "player-skipspot" });
  overlay.append(spot);
  let shown = null; // "intro" | "recap" | "ask"
  let askOff = null;
  const put = (what, ...nodes) => {
    if (shown === what) return;
    shown = what;
    spot.replaceChildren(...nodes);
    player.settle();
  };
  const skipNow = player.skipIntro = () => {
    const seg = nowIn();
    if (!seg) return false;
    track("feat", { f: seg.kind === "recap" ? "skip_recap" : "skip_intro" });
    gone = { range: seg.range, at: Date.now() };
    seekTo(seg.range.end);
    put(null);
    if (seg.kind === "intro" && isEpisode && state.profile && !byItself()) {
      const was = ls.json(ASK_KEY, null) || {};
      const again = was.show === showId && was.last !== item.id;
      const n = again ? (was.n || 0) + 1 : was.show === showId ? was.n || 1 : 1;
      const asked = Array.isArray(was.asked) ? was.asked : [];
      const ask = n >= ASK_AFTER && !asked.includes(showId);
      ls.setJson(ASK_KEY, { show: showId, last: item.id, n, asked: ask ? [showId, ...asked].slice(0, 200) : asked });
      if (ask) {
        put("ask", el("span", { class: "skip-ask" }, "Always skip for this show?"),
          el("button", { type: "button", "data-ui": "player.skipintro.always", class: "btn skip-intro focusable", onclick: () => {
            put(null);
            player.skipShow(true);
            player.note("From now on it skips by itself", { label: "Undo", ui: "player.skipintro.undo", run: () => player.skipShow(false) });
          } }, "Always"));
        clearTimeout(askOff);
        askOff = setTimeout(() => { if (shown === "ask") put(null); }, ASK_MS);
      }
    }
    return true;
  };

  let soon = null;
  const look = player.maybeSkipIntro = () => {
    if (!activeIntro() && !player.autoRecap) return;
    const seg = video.paused ? null : nowIn();
    // (not before the picture is there: what it says would be gone under "From 12:10")
    if (seg && alone(seg) && !video.seeking && !player.waiting()) {
      left.add(seg.kind);
      track("feat", { f: "skip_alone" });
      gone = { range: seg.range, at: Date.now() };
      seekTo(seg.range.end, { by: "itself" });
      put(null);
      player.note(seg.kind === "recap" ? "Skipped the recap" : "Skipped the intro", { label: "Watch it", ui: "player.skipintro.undo", run: () => seekTo(seg.range.start) });
      return;
    }
    if (seg) {
      if (shown !== seg.kind) put(seg.kind, el("button", { type: "button", "data-ui": "player.skipintro", class: "btn skip-intro focusable", onclick: skipNow }, seg.kind === "recap" ? "Skip recap" : "Skip intro"));
    } else if (shown !== "ask") put(null);
    // The clock ticks a few times a second: a part that begins before the next tick is looked
    // at again right when it begins, so the button comes with the first note.
    clearTimeout(soon);
    soon = null;
    if (!seg && !video.paused) {
      const t = effTime();
      const next = [player.autoRecap, activeIntro()].filter((x) => x && x.start > t).map((x) => x.start - t).sort((a, b) => a - b)[0];
      if (next != null && next <= 1) soon = setTimeout(() => { soon = null; if (!player.exited) look(); }, (next / (video.playbackRate || 1)) * 1000 + 5);
    }
  };
  player.stopSkips = () => { clearTimeout(soon); clearTimeout(askOff); };
};
