// The trailer of a title that is only suggested, in the picture itself: after a few
// seconds of rest, without sound, once, and then the picture again. A button turns the sound on. Never
// for what somebody is watching already, on a phone or a slow line, or for who asked for stillness.
// (The TV's twin: tv-native/src/components/HeroTrailer.tsx.)
//
// Where it comes from (src/media/trailers.js knows): Apple's own stream, played in our own <video>, or
// else YouTube's, in its window. Both stand in the picture's place, under the picture's edges.
import { el, icons, reducedMotion, FILM_SCREEN } from "./ui.js";
import { api } from "./api.js";
import { playerPrefs } from "./store.js";
import { trailersWanted } from "./state.js";
import { loadHlsScript } from "./player/hls.js";
import { allowed } from "./prefetch.js";
import { carries } from "./net.js";
import { relight } from "./hero.js";
import { horizon } from "./horizon.js";
import { land } from "./land.js";
import { track } from "./usage.js";

const REST_MS = 5000; // this long still, and it begins
const AHEAD_MS = 1200; // fetched from here on, so that it begins at once
const GIVE_UP_MS = 12000; // not here by then: the picture stays
const STUCK_MS = 2500;
const FILM_KBPS = 4000; // the line must be known to carry this: a slow one is found out only after half a minute
const IN_A_ROW = 4; // nobody is there: no more than this many
const TICK_MS = 125;
const FADE_MS = 900; // (css/n/hero.css, .hero-film)
const had = new Set(); // each title once a visit

const imdbOf = (item) => (/tt\d+/.exec(`${item.imdbId || ""} ${item.seriesKey || ""}`) || [])[0];
const room = matchMedia(FILM_SCREEN);
const may = () => room.matches && trailersWanted() && !reducedMotion() && allowed() && !!window.MediaSource;

// Apple's list holds up to five hundred versions of one trailer: every size, sound and language, from
// three hosts. Of them: H.264 from the first host, no larger than fills a place `tall` pixels high (1080p
// at most), with its best stereo in the language of the film.
export const lean = (text, from, tall = 1080) => {
  const abs = (u) => new URL(u, from).href;
  const lines = text.split(/\r?\n/);
  const val = (l, k) => (new RegExp(`[:,]${k}=("?)([^",]*)\\1`).exec(l) || [])[2] || "";
  const group = (l) => (/[:,]AUDIO="([^"]+)"/.exec(l) || [])[1] || "";
  const host = (g) => g.slice(g.lastIndexOf("_"));
  const video = [];
  lines.forEach((l, i) => {
    if (l.startsWith("#EXT-X-STREAM-INF") && /avc1/.test(l) && !/VIDEO-RANGE=(PQ|HLG)/.test(l)) video.push({ l, uri: lines[i + 1], g: group(l), w: +(/RESOLUTION=(\d+)/.exec(l) || [])[1] || 0, h: +(/RESOLUTION=\d+x(\d+)/.exec(l) || [])[1] || 0 });
  });
  const all = video.filter((v) => host(v.g) === host(video[0].g) && v.w <= 1920);
  const enough = Math.min(...all.map((v) => v.h).filter((h) => h >= tall), Infinity);
  const mine = all.filter((v) => v.h <= enough);
  const sounds = lines.filter((l) => l.startsWith("#EXT-X-MEDIA:TYPE=AUDIO") && /CHANNELS="2"/.test(l) && host(val(l, "GROUP-ID")) === host(video[0].g));
  const rate = (l) => +(/-(\d+)_/.exec(val(l, "GROUP-ID")) || [])[1] || 0;
  const best = Math.max(...sounds.map(rate));
  const sound = sounds.find((l) => rate(l) === best && /DEFAULT=YES/.test(l)) || sounds.find((l) => rate(l) === best);
  const out = ["#EXTM3U", "#EXT-X-INDEPENDENT-SEGMENTS"];
  if (sound) out.push(`#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="a",DEFAULT=YES,AUTOSELECT=YES,CHANNELS="2",URI="${abs((/URI="([^"]+)"/.exec(sound) || [])[1])}"`);
  // (one of each size, the lightest: it is a picture behind words)
  const bits = (v) => +(/[:,]BANDWIDTH=(\d+)/.exec(v.l) || [])[1] || 0;
  const seen = new Set();
  for (const v of mine.sort((a, b) => bits(a) - bits(b))) {
    if (!v.uri || seen.has(v.h)) continue;
    seen.add(v.h);
    const avc = (/avc1\.\w+/.exec(v.l) || [])[0];
    out.push(`#EXT-X-STREAM-INF:BANDWIDTH=${bits(v)},RESOLUTION=${/RESOLUTION=(\d+x\d+)/.exec(v.l)?.[1]},CODECS="${avc}${sound ? ",mp4a.40.2" : ""}"${sound ? ',AUDIO="a"' : ""}`, abs(v.uri));
  }
  return seen.size ? out.join("\n") : null;
};

// A trailer, wherever it comes from: `node` stands in the page, `ready()` when it can be shown, `start()`
// to show it, `play` for a pause and on again, `sound(on)`, `loud(0..1)`, `stuck()`, `over()` near its
// end, `end()` for good. `frame`: a picture of it that can be read.
const apple = async (hls, tall, failed) => {
  const [text] = await Promise.all([fetch(hls).then((x) => (x.ok ? x.text() : "")), loadHlsScript()]);
  const list = text && lean(text, hls, tall);
  if (!list || !window.Hls.isSupported()) throw new Error("not for here");
  const url = URL.createObjectURL(new Blob([list], { type: "application/vnd.apple.mpegurl" }));
  const video = el("video", { class: "hero-film", playsinline: "", disableremoteplayback: "" });
  video.muted = true;
  // (a good line is supposed: the first pictures are the ones that are looked at)
  const h = new window.Hls({ abrEwmaDefaultEstimate: 8e6, testBandwidth: false, maxBufferLength: 16, maxMaxBufferLength: 24, backBufferLength: 4 });
  h.on(window.Hls.Events.ERROR, (_, d) => d.fatal && failed());
  h.loadSource(url);
  h.attachMedia(video);
  return {
    node: video, frame: video,
    ready: () => video.readyState >= 3,
    start: () => video.play(),
    play: (on) => { if (on === video.paused && !video.ended) { if (on) video.play().catch(failed); else video.pause(); } },
    sound: (on) => { video.muted = !on; },
    loud: (v) => { video.volume = v; },
    time: () => [video.currentTime, video.duration],
    stuck: () => video.readyState < 3 && !video.ended,
    over: () => video.ended,
    end: () => { h.destroy(); URL.revokeObjectURL(url); video.remove(); },
  };
};
// YouTube's window, spoken to by messages: none of its scripts run in this page.
const YT = "https://www.youtube-nocookie.com";
const TAIL_S = 1.4; // it ends this much early, before YouTube offers others
const youtube = (ids, failed) => {
  const left = ids.filter((id) => /^[\w-]{6,20}$/.test(id)).slice(0, 3);
  const q = new URLSearchParams({ enablejsapi: 1, origin: location.origin, autoplay: 1, mute: 1, controls: 0, playsinline: 1, rel: 0, iv_load_policy: 3, disablekb: 1, fs: 0 });
  const film = el("iframe", { allow: "autoplay; encrypted-media", tabindex: "-1", title: "" });
  const node = el("div", { class: "hero-film", inert: "" }, film);
  const now = { state: -1, at: 0, long: 0, heard: 0 };
  let paused = false, since = 0, begun = false;
  const say = (m) => film.contentWindow && film.contentWindow.postMessage(JSON.stringify({ id: "hero", channel: "widget", ...m }), YT);
  const tell = (func, ...args) => say({ event: "command", func, args });
  const next = () => { const id = left.shift(); if (!id) return failed(); now.state = -1; film.src = `${YT}/embed/${id}?${q}`; };
  const hear = (e) => {
    if (e.origin !== YT || e.source !== film.contentWindow) return;
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    if (m.event === "onError") return begun ? failed() : next();
    const i = m.event === "onStateChange" ? { playerState: m.info } : m.info;
    if (!i || typeof i !== "object") return;
    if (typeof i.playerState === "number") { if (i.playerState === 1 && now.state !== 1) since = Date.now(); now.state = i.playerState; }
    if (i.currentTime != null) { now.at = i.currentTime; now.heard = Date.now(); }
    if (i.duration) now.long = i.duration;
  };
  addEventListener("message", hear);
  film.addEventListener("load", () => { say({ event: "listening" }); tell("addEventListener", "onStateChange"); tell("addEventListener", "onError"); });
  // It takes its quality from the size of its window: 1920 wide to it, whatever the page makes of that.
  // A third larger than its place, so that the black bars of a wide film, and YouTube's own words, lie outside.
  const size = () => {
    const w = node.clientWidth, h = node.clientHeight;
    const wide = Math.max(w, (h * 16) / 9) * 1.34;
    const k = Math.max(1, 1920 / wide);
    film.style.cssText = `width:${Math.round(wide * k)}px;height:${Math.round((wide * k * 9) / 16)}px;transform:translate(-50%,-50%) scale(${1 / k})`;
  };
  addEventListener("resize", size);
  next();
  return {
    node, size,
    ready: () => now.state === 1 && Date.now() - since > 3000, // (YouTube shows the name of the film first)
    start: () => { begun = true; },
    play: (on) => { if (on === paused) { paused = !on; tell(on ? "playVideo" : "pauseVideo"); } },
    sound: (on) => tell(on ? "unMute" : "mute"),
    loud: (v) => tell("setVolume", Math.round(v * 100)),
    time: () => [now.at + (now.state === 1 ? (Date.now() - now.heard) / 1000 : 0), now.long - TAIL_S],
    stuck: () => now.state !== 1 && !paused,
    over: () => now.state === 0 || (now.long > 0 && now.at > now.long - TAIL_S),
    end: () => { removeEventListener("message", hear); removeEventListener("resize", size); node.remove(); },
  };
};

// How far the film is, on the picture's horizon: the light of the watched line, which a
// title nobody has begun has no use for. It comes where the film is and runs on evenly by itself, a window
// drawn over a light that stands still: four transforms, nothing for this thread to do. `follow` compares it
// with the film's own time: ahead of it, it waits; behind, it hurries. It never goes back.
// The sun's way is the line's own curve, a parabola, which two of these eases are exactly.
const EVEN_S = 0.3; // this far apart is together
const LOST_S = 3; // this far behind (the computer slept): straight to where the film is
const LIT_MS = 400;
const lightOf = (node, film) => {
  const [from, long] = film.time();
  if (!(long > 0)) return null;
  const lit = el("div", {}, horizon(1, { sun: false }));
  const window = el("div", {}, lit);
  const rises = el("div", {}, el("i", { class: "sun" }));
  const goes = el("div", { class: "film-sun" }, rises);
  const box = el("div", { class: "horizon film-light", "aria-hidden": "true" }, el("div", { class: "film-lit" }, window), goes);
  node.append(box);
  box.animate({ opacity: [0, 1] }, LIT_MS);
  const all = [
    [window, [{ transform: "translateX(calc(-100% / 1.05))" }, { transform: "none" }]],
    [lit, [{ transform: "translateX(100%)" }, { transform: "none" }]],
    [goes, [{ transform: "none" }, { transform: "translateX(100%)" }]],
    [rises, [{ transform: "none", easing: "cubic-bezier(.3333, .6667, .6667, 1)" }, { transform: "translateY(-100%)", easing: "cubic-bezier(.3333, 0, .6667, .3333)" }, { transform: "none" }]],
  ].map(([n, frames]) => n.animate(frames, { duration: long * 1000, fill: "both" }));
  for (const a of all) a.currentTime = from * 1000;
  let pace = 1;
  const at = (p) => { if (p !== pace) for (const a of all) a.updatePlaybackRate(p); pace = p; };
  return {
    follow() {
      const off = film.time()[0] - all[0].currentTime / 1000;
      if (off > LOST_S) for (const a of all) a.currentTime = film.time()[0] * 1000;
      // (a busy computer takes a second and more to change its pace: a quarter faster cannot run past the film by much)
      else if (Math.abs(off) > EVEN_S) at(off > 0 ? 1.25 : 0);
      else if (pace > 1 ? off <= 0 : off >= 0) at(1);
    },
    end() {
      at(0);
      box.animate({ opacity: [getComputedStyle(box).opacity, 0] }, { duration: LIT_MS, fill: "forwards" }).onfinish = () => box.remove();
    },
  };
};

// `onEnd`: it has played, or gone; the page may go on to another title.
export const quietTrailer = ({ onEnd }) => {
  let run = null; // the title on show
  let row = 0;
  const busyPage = () => document.hidden || !!document.querySelector("dialog[open], [aria-modal=true]");

  // The light behind the words follows the film: the left of what it shows, mirrored, as hero.js does it
  // for the picture. `k`: how much of it is new, so that a cut in the film is a slow change here.
  const paint = (r, from, w, k) => {
    const g = r.flow.getContext("2d");
    g.save();
    g.globalAlpha = k;
    if (w) { g.setTransform(-1, 0, 0, 1, r.flow.width, 0); g.drawImage(from, 0, 0, w * 0.6, from.videoHeight, 0, 0, r.flow.width, r.flow.height); }
    else g.drawImage(from, 0, 0);
    g.restore();
  };

  // Back to the picture. (Its page may be gone already.)
  const stop = () => {
    const r = run;
    run = null;
    if (!r) return;
    clearInterval(r.timer);
    if (!r.on) return r.film && r.film.end();
    const { film, node, button } = r;
    if (r.light) r.light.end();
    node.classList.remove("filmed");
    film.node.classList.remove("in");
    if (document.activeElement === button) land(node.querySelector(".hero-do > *"));
    button.remove();
    // the sound goes as the picture does, and the light behind the words comes back
    let n = 0;
    r.timer = setInterval(() => {
      n++;
      film.loud(Math.max(0, r.loud * (1 - n / 6)));
      if (r.pixels) paint(r, r.was, 0, 0.35);
      if (n * TICK_MS < FADE_MS) return;
      clearInterval(r.timer);
      if (r.pixels) r.flow.getContext("2d").putImageData(r.pixels, 0, 0);
      if (r.flow) relight(r.flow, r.shade);
      film.end();
    }, TICK_MS);
  };
  const over = () => { stop(); onEnd(); };

  const fetchIt = async (r) => {
    const failed = () => { if (run === r) { if (r.on) over(); else stop(); } };
    try {
      const a = await api.trailer(imdbOf(r.item), r.item.type === "show" || r.item.showId ? "show" : "movie");
      if (run !== r) return;
      const film = a.source === "apple" ? await apple(a.hls, r.node.offsetHeight * Math.min(2, devicePixelRatio || 1), failed) : a.source === "youtube" ? youtube(a.ids, failed) : null;
      if (run !== r || !film) { if (film) film.end(); return failed(); }
      r.film = film;
      r.node.querySelector(".hero-shade").before(film.node);
      if (film.size) film.size();
    } catch { failed(); }
  };

  const show = (r) => {
    const { film, node } = r;
    r.on = true;
    row++;
    had.add(r.key);
    track("feat", { f: "trailer_play" });
    // (a tablet held upright has the picture from edge to edge, and no light beside it)
    r.flow = [...node.querySelectorAll(".hero-flow.in")].find((c) => c.offsetWidth) || null;
    r.shade = node.querySelector(".hero-shade");
    // (a film that may not be read: the light of the picture steps back)
    if (r.flow && !film.frame) r.flow.style.setProperty("--flow", ".22");
    if (r.flow && film.frame) {
      r.pixels = r.flow.getContext("2d").getImageData(0, 0, r.flow.width, r.flow.height);
      r.was = r.flow.cloneNode();
      r.was.getContext("2d").putImageData(r.pixels, 0, 0);
    }
    r.loud = playerPrefs.get("volume", 1) || 1;
    let quiet = true;
    const name = () => {
      button.setAttribute("aria-label", quiet ? "Sound on" : "Sound off");
      button.replaceChildren(el("span", { class: "trailer-play", "aria-hidden": "true", html: quiet ? icons.volumeOff : icons.volume }));
    };
    const button = r.button = el("button", {
      type: "button", class: "trailer-mark hero-sound focusable", "data-ui": "home.hero.sound",
      onclick: () => {
        quiet = !quiet;
        film.sound(!quiet);
        if (!quiet) { film.loud(r.loud); track("feat", { f: "trailer_unmute" }); }
        name();
      },
    });
    name();
    node.append(button);
    // the story makes room, and the name comes down into its place
    const story = node.querySelector(".hero-story");
    node.style.setProperty("--drop", `${story && story.offsetHeight ? story.offsetHeight + parseFloat(getComputedStyle(story).marginTop) : 0}px`);
    node.classList.add("filmed");
    film.node.classList.add("in");
    r.light = lightOf(node, film);
  };

  const tick = (r) => {
    if (!r.node.isConnected) return stop();
    const { film } = r;
    if (r.on) {
      if (film.over() || scrollY > r.node.offsetHeight * 0.4 || !room.matches || !trailersWanted()) return over();
      const go = !busyPage();
      film.play(go);
      if (r.light) r.light.follow(); else r.light = lightOf(r.node, film);
      r.stuck = go && film.stuck() ? (r.stuck || 0) + TICK_MS : 0;
      if (r.stuck > STUCK_MS) return over();
      if (go && r.pixels && film.frame.readyState >= 2) {
        paint(r, film.frame, film.frame.videoWidth, 0.14);
        if (++r.n % 5 === 0) relight(r.flow, r.shade);
      }
      return;
    }
    r.rest = !busyPage() && scrollY < 40 ? r.rest + TICK_MS : 0;
    if (r.asked) r.late += TICK_MS;
    if (r.late > GIVE_UP_MS) return stop();
    if (r.rest >= AHEAD_MS && !r.asked && carries(FILM_KBPS)) { r.asked = true; fetchIt(r); }
    if (r.rest >= REST_MS && !r.going && film && film.ready()) {
      r.going = true;
      Promise.resolve(film.start()).then(() => { if (run === r) show(r); }).catch(() => { if (run === r) stop(); });
    }
  };

  return {
    // (one that is on its way is waited for: fetched for nothing otherwise)
    get busy() { return !!(run && (run.on || run.asked)); },
    stop,
    // The title on show, and where. `item` null: one somebody is watching already.
    on(item, node) {
      const key = item && imdbOf(item);
      if (run && run.key === key && run.node === node) return;
      stop();
      if (!key || had.has(key) || row >= IN_A_ROW || !may()) return;
      const r = run = { key, item, node, rest: 0, late: 0, n: 0 };
      r.timer = setInterval(() => tick(r), TICK_MS);
    },
  };
};
