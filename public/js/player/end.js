// The end of a film, or of a show with nothing after it: "How was it?" in three words, who
// would like it, and what to watch next. Small over the credits; when the picture ends, the
// whole screen.
import { el, artUrl, setBusy } from "../ui.js";
import { api } from "../api.js";
import { state } from "../state.js";
import { track } from "../usage.js";
import { recKeyOf, recRefOf } from "../recommend.js";
import { entryAction, entryHref } from "../franchise.js";

const FILM_COUNT_S = 15;
const WORDS = [["loved", "Loved it"], ["good", "It was good"], ["notforme", "Not for me"]];
const poster = (src) => el("span", { class: "end-poster" }, src ? el("img", { src: artUrl(src, 260), alt: "", decoding: "async", onerror: (e) => e.target.remove() }) : null);
// The credits, when nobody found them: a share of the running time.
const creditsGuess = (d) => Math.max(30, Math.min(90, d * 0.05));

export const addEnd = (player) => {
  const { item, isEpisode, isStreamEpisode, localEpisode, video, overlay, totalDuration, effTime } = player;
  const isShow = isEpisode || isStreamEpisode || localEpisode;
  const quiet = item._offline || item._local || !state.profile; // nothing to ask and nowhere to send it
  const name = (isEpisode ? item.showTitle : item.title) || "";

  let shown = false;
  let whole = null; // the end screen, once the picture has ended
  let step = null; // "how" | "who" | null
  let people = [];
  let next = null; // the next film of its series: { entry, position, total }
  let alike = [];
  let count = 0;
  let timer = null;
  let going = false;
  let answers = false; // what comes after is known: the end screen has something true to say

  // Asked once for each title, on whatever screen it ends (the server keeps that; an episode
  // stands for its show), and never again once it is answered or waved away here.
  let askP = null;
  let over = false;
  const askNow = async () => {
    if (over || step) return;
    if (await (askP || (askP = api.mayAskVerdict(state.profile.id, item.id).catch(() => false))) && !over && !step) step = "how";
  };

  // ---------- what comes after ----------
  let seriesP = null;
  const series = () => seriesP || (seriesP = !isShow && !quiet && /^tt\d+$/.test(String(item.imdbId || ""))
    ? api.franchiseNext(item.imdbId, state.profile.id).then((r) => (r && r.next && r.next.entry ? r.next : null)).catch(() => { seriesP = null; return null; })
    : Promise.resolve(null));
  // (asked a while into the film, so it is there the moment it is wanted)
  player.franchiseAsk = setTimeout(() => { if (!player.exited) series(); }, 20000);
  let likeP = null;
  const like = () => likeP || (likeP = (async () => {
    const id = isEpisode ? ((await player.show().catch(() => null)) || {}).imdbId : item.imdbId;
    if (!/^tt\d+$/.test(String(id || ""))) return [];
    const r = await api.discoverSimilar(isShow ? "series" : "movie", id, null, state.profile.id).catch(() => null);
    return ((r && r.items) || []).filter((x) => x.imdbId || x.id).slice(0, 3);
  })());
  const playNext = async (byItself) => {
    if (going || !next) return;
    going = true;
    clearInterval(timer);
    const e = next.entry;
    if (!(e.onServer && e.onServer.type !== "show")) {
      track("feat", { f: "franchise_next_open" });
      return player.goPlay(entryAction(e).href);
    }
    const it = await api.item(e.onServer.id).catch(() => null);
    if (player.exited) return;
    if (!it || !it.id) { going = false; count = 0; paint(); return player.note("Aurora couldn't open the next film. Try again"); }
    track("feat", { f: byItself ? "franchise_next_auto" : "franchise_next_play" });
    if (byItself && !player.inParty()) player.carryTouch(it.id);
    player.goNext(it);
  };

  // ---------- the pieces ----------
  const how = () => el("div", { class: "end-how" }, el("h2", {}, "How was it?"),
    el("div", { class: "end-words", role: "group", "aria-label": `How was ${name}?` }, WORDS.map(([verdict, words]) =>
      el("button", { type: "button", "data-ui": "player.end.rate", class: "btn focusable", onclick: () => answer(verdict) }, words))));
  const answer = async (verdict) => {
    player.noteInput();
    over = true;
    track("feat", { f: `end_rate_${verdict}` });
    api.verdict(state.profile.id, item.id, verdict).then((r) => { if (r && r.ratings) state.ratings = r.ratings; }).catch(() => player.note("That wasn't kept. Try again from its page"));
    step = null;
    if (verdict === "loved" && !(state.profile && state.profile.kids)) {
      const rk = recKeyOf(item);
      const r = rk ? await api.recommendPeople(state.profile.id, rk, isShow ? "show" : "movie").catch(() => null) : null;
      // the server's guess of who might love it first (the smaller the surer)
      const might = (p) => (p.might === undefined ? 1 : p.might);
      people = ((r && r.people) || []).filter((p) => p.state === "ok").sort((a, b) => might(a) - might(b)).slice(0, 3);
      if (people.length) step = "who";
    }
    if (!player.exited) afterAnswer();
  };
  const who = () => el("div", { class: "end-who" }, el("h2", {}, "Who would like it?"),
    el("div", { class: "end-faces", role: "group", "aria-label": "Tell someone" }, people.map((p) =>
      el("button", {
        type: "button", "data-ui": "player.end.tell", class: "end-face focusable", "aria-label": `Tell ${p.name}`,
        onclick: async (e) => {
          const b = e.currentTarget;
          if (b.disabled) return;
          player.noteInput();
          setBusy(b, true);
          const r = await api.recommend(state.profile.id, [p.id], recRefOf(item), "").catch(() => null);
          setBusy(b, false);
          const ok = !!(r && r.sent && r.sent.length);
          b.disabled = ok;
          b.classList.toggle("sent", ok);
          b.querySelector("small").textContent = ok ? "Sent" : (r && r.refused && r.refused[0] && r.refused[0].line) || "Try again";
        },
      },
      el("span", { class: "avatar", style: p.avatarImage ? null : { background: p.color || "" } }, p.avatarImage ? el("img", { src: p.avatarImage, alt: "" }) : p.avatar || ""),
      el("b", { dir: "auto" }, p.name), el("small", {}, "")))));

  const nextFilm = () => {
    const e = next.entry;
    const act = entryAction(e);
    const said = count ? el("span", { class: "card-count", role: "timer" }, String(count)) : null;
    return el("div", { class: "end-next" },
      poster(e.poster),
      el("div", { class: "end-next-words" }, el("small", {}, `${next.position} of ${next.total} in the series`), el("h2", { dir: "auto" }, e.title),
        el("button", { type: "button", "data-ui": act.kind === "play" ? "player.franchise.play" : "player.franchise.open", class: "btn btn-primary focusable", onclick: () => { player.noteInput(); playNext(false); } },
          act.kind === "play" ? "Play" : "Open it", said),
        count ? el("button", { type: "button", "data-ui": "player.franchise.dismiss", class: "btn quiet focusable", onclick: () => { player.noteInput(); clearInterval(timer); count = 0; paint(); } }, "Not now") : null));
  };
  const threeAlike = () => el("div", { class: "end-like" }, el("h2", {}, "More like it"),
    el("div", { class: "end-row" }, alike.map((x) =>
      el("button", { type: "button", "data-ui": "player.end.like", class: "end-title focusable", onclick: () => player.goPlay(entryHref({ ...x, imdbId: x.imdbId || x.id, type: isShow ? "show" : "movie" })) },
        poster(x.poster || x.cover), el("b", { dir: "auto" }, x.title)))));

  const paint = () => {
    if (!whole) return;
    const said = isShow ? player.whenNext() : null;
    whole.querySelector(".end-body").replaceChildren(...[
      step === "how" ? how() : step === "who" ? who() : null,
      next ? nextFilm() : alike.length ? threeAlike() : null,
      said ? el("p", { class: "end-said" }, said) : null,
      answers && !step && !next && !alike.length && !said ? el("h2", {}, "The end") : null,
    ].filter(Boolean));
  };

  // ---------- over the credits ----------
  const small = () => {
    const put = step === "how" ? how() : step === "who" ? who() : null;
    if (!put) return player.dismissUpNext();
    player.showCard(el("div", { class: "player-card upnext end-card" }, put,
      el("button", { type: "button", "data-ui": "player.upnext.dismiss", class: "btn quiet focusable", onclick: () => { player.noteInput(); over = true; step = null; afterAnswer(); } }, step === "how" ? "Not now" : "Done")));
  };
  const afterAnswer = () => {
    if (whole) return paint();
    small();
    if (step || !next) return;
    // the next film of the series, offered while the credits run
    const e = next.entry;
    player.nextCard({
      kicker: `Next in the series, ${next.position} of ${next.total}`, title: e.title, go: () => playNext(false),
      going: entryAction(e).kind === "play" ? "Play" : "Open it", goUi: entryAction(e).kind === "play" ? "player.franchise.play" : "player.franchise.open",
      stayUi: "player.franchise.dismiss",
    });
  };
  const begin = async () => {
    shown = true;
    if (quiet) return;
    next = await series();
    if (!next) like(); // (there by the time the picture ends)
    await askNow();
    if (player.exited || whole) return;
    if (step) small(); else afterAnswer();
  };
  // a show with nothing after this one (next.js found none)
  player.endOfShow = () => { if (!shown) begin(); };

  player.maybeUpNext = () => {
    const d = totalDuration();
    if (!d || whole) return;
    const left = d - effTime();
    const from = player.creditsStart && player.creditsStart < d - 5 ? d - player.creditsStart : creditsGuess(d);
    if (left <= from) {
      // only while it plays: a pause on the last minute, or a slide across it, offers nothing
      if (video.paused || player.scrubDragging) return;
      if (isShow) player.showUpNext();
      else if (!shown) begin();
    } else if (left > from + 15) {
      // back out of the credits: the card goes, and comes again with them
      if (player.upNextEl) player.dismissUpNext();
      player.upNextShown = false;
      if (shown && !step) shown = false;
    }
  };

  // ---------- the picture has ended ----------
  player.filmEnded = async () => {
    if (whole) return;
    if (player.nextAtEnd) {
      const n = player.nextAtEnd;
      if (!player.inParty()) player.carryTouch(n.id);
      return player.goNext(n);
    }
    if (isShow && player.nextKnown) {
      // offered already (its credits were chosen), or not started by itself here: offered large
      if (player.upNextEl) return player.upNextEl.classList.add("big");
      player.upNextShown = false;
      return player.showUpNext();
    }
    if (quiet) return player.exit();
    player.dismissUpNext();
    const pic = item.backdrop || item.cover || item.poster;
    whole = el("div", { class: "player-end", role: "dialog", "aria-label": "What now?" },
      el("div", { class: "wait-art" }, pic ? el("img", { src: artUrl(pic, 1280), alt: "", class: "in" }) : null), el("div", { class: "end-body" }));
    overlay.append(whole);
    overlay.classList.add("ended");
    paint();
    shown = true;
    [next] = await Promise.all([series(), askNow()]);
    if (player.exited || !whole) return; // (or watched again meanwhile)
    if (next && next.entry.onServer && next.entry.onServer.type !== "show" && player.mayGoOn() && !player.asleep()) {
      count = FILM_COUNT_S;
      timer = setInterval(() => {
        if (player.exited || !whole || step === "who") return; // it waits while you choose who to tell
        count--;
        const at = whole.querySelector(".card-count");
        if (at) at.textContent = String(Math.max(0, count));
        if (count <= 0) playNext(true);
      }, 1000);
    }
    // (three like it: waited for a moment, and added when they come later than that)
    if (!next) alike = await Promise.race([like(), new Promise((go) => setTimeout(go, 1200, []))]);
    if (player.exited || !whole) return;
    answers = true;
    paint();
    if (!next && !alike.length) like().then((list) => { if (list.length && whole && !player.exited) { alike = list; paint(); } });
    const first = whole.querySelector(".btn-primary") || whole.querySelector(".btn, .end-title");
    if (first && !whole.contains(document.activeElement)) first.focus({ preventScroll: true });
  };
  // (watched again from here: a press on play, or a jump back)
  video.addEventListener("playing", () => {
    if (!whole) return;
    clearInterval(timer);
    count = 0;
    whole.remove();
    whole = null;
    overlay.classList.remove("ended");
  });
  player.stopEnd = () => { clearTimeout(player.franchiseAsk); clearInterval(timer); };
};
