// The track: how far the film is, in the light's own colours, with a small picture of the place
// under the finger, marks where the intro and the credits are, and a way back from a slip.
import { el, fmtClock } from "../ui.js";
import { api } from "../api.js";
import { readScrubIndex, thumbCss, thumbLeft } from "../scrubPreview.js";

const SLIP_S = 20; // a jump at least this long offers the way back

export const addTrack = (player) => {
  const { item, isTorrent, video } = player;
  const timeNow = el("span", { class: "track-time" }, "0:00");
  const timeLeft = el("span", { class: "track-time left" }, "");
  // (the light covers the whole track and is slid out from under its cover, so a place always
  // has the same colour, and a second passing moves nothing but two transforms)
  const light = el("div", { class: "track-light" });
  const done = el("div", { class: "track-done" }, light);
  const buffered = el("div", { class: "track-buffered" });
  const marks = el("div", { class: "track-marks", "aria-hidden": "true" });
  const dot = el("div", { class: "track-dot" });
  // The time under the pointer and, once the server has made them (media/scrubsprites.js), the
  // picture at that second above it.
  const thumb = el("div", { class: "scrub-thumb", "aria-hidden": "true" });
  const tipTime = el("span", { class: "scrub-tip-time" });
  const tip = el("div", { class: "scrub-tip hidden" }, thumb, tipTime);
  const scrubber = player.scrubber = el("div", { "data-ui": "player.scrub", class: "scrubber focusable", tabindex: "0", role: "slider", "aria-label": "Position", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": "0" },
    el("div", { class: "track-line" }, buffered, done, marks), dot, tip);
  player.trackRow = el("div", { class: "track-row" }, timeNow, scrubber, timeLeft);

  player.scrubIdx = null;
  // (its timers are cleared when the player goes: a timer holds the player)
  const scrubTimers = player.scrubTimers = [];
  // (library files only: a stream, a saved copy and a file of this device have none)
  if (item.id && !isTorrent && !item._offline && !item._local) {
    const askScrub = () => api.scrubIndex(item.id).then((r) => {
      if (player.exited) return null;
      player.scrubIdx = readScrubIndex(r);
      // the first sheet now, the rest a moment later: the first drag has a picture
      if (player.scrubIdx) {
        const warm = (u) => { const img = new Image(); img.decoding = "async"; img.src = u; };
        player.scrubIdx.sheets.forEach((u, n) => { if (n) scrubTimers.push(setTimeout(() => { if (!player.exited) warm(u); }, 1500 + n * 300)); else warm(u); });
      }
      return player.scrubIdx;
    }).catch(() => null);
    // once at the start, and once more a minute in (a title that just landed
    // may get its pictures while it plays)
    askScrub().then((x) => { if (!x && !player.exited) scrubTimers.push(setTimeout(() => { if (!player.exited && !player.scrubIdx) askScrub(); }, 60 * 1000)); });
  }
  const showTip = (frac, t) => {
    tipTime.textContent = fmtClock(t);
    const css = player.scrubIdx ? thumbCss(player.scrubIdx, t, window.innerWidth <= 560 ? 144 : 192) : null;
    if (css) Object.assign(thumb.style, { width: `${css.width}px`, height: `${css.height}px`, backgroundImage: `url("${css.url}")`, backgroundSize: css.size, backgroundPosition: css.position });
    tip.classList.toggle("has-thumb", !!css);
    tip.classList.remove("hidden");
    // never past the track's ends (half its own width without a picture)
    const w = scrubber.clientWidth;
    tip.style.left = w ? `${thumbLeft(frac, w, css ? css.width + 8 : 72)}px` : `${frac * 100}%`;
  };

  // The jump a press makes, in words beside the picture, adding up while the presses go on.
  const skipWords = el("div", { class: "player-skip", "aria-hidden": "true" });
  player.overlay.append(skipWords);
  player.skipHideTimer = null;
  player.paintSkip = (dir, sum, headed) => {
    const min = Math.floor(sum / 60);
    const sec = sum % 60;
    skipWords.textContent = `${dir > 0 ? "+" : "−"}${[min ? `${min} min` : "", sec ? `${sec} s` : ""].filter(Boolean).join(" ")}`;
    skipWords.classList.toggle("fwd", dir > 0);
    skipWords.classList.add("on");
    clearTimeout(player.skipHideTimer);
    player.skipHideTimer = setTimeout(() => {
      skipWords.classList.remove("on");
      if (!player.scrubDragging && !player.scrubHover) tip.classList.add("hidden");
    }, 700);
    // the picture where the presses are headed (when there are pictures)
    const d = player.totalDuration();
    if (player.scrubIdx && headed != null && !player.scrubDragging && d && !player.controlsHidden()) showTip(headed / d, headed);
  };

  let said = -1;
  const updateScrubber = player.updateScrubber = () => {
    const d = player.totalDuration();
    // Priority: the seek being typed > the far seek in flight > the real clock.
    const t = player.pendingSeek != null ? player.pendingSeek : player.seekPreview != null ? player.seekPreview : player.effTime();
    const p = d ? Math.min(100, (t / d) * 100) : 0;
    done.style.transform = `translateX(${p - 100}%)`;
    light.style.transform = `translateX(${100 - p}%)`;
    dot.style.transform = `translateX(${p}%)`;
    if (video.buffered.length && d) {
      // the range the playhead is IN: after a seek back, the end of the last
      // range painted everything up to an island far ahead as loaded
      let end = video.currentTime;
      for (let i = 0; i < video.buffered.length; i++) {
        if (video.buffered.start(i) <= video.currentTime + 0.5 && video.buffered.end(i) >= video.currentTime) end = Math.max(end, video.buffered.end(i));
      }
      buffered.style.transform = `scaleX(${Math.min(1, ((player.usingTranscode ? player.clockBase : 0) + end) / d)})`;
    }
    const s = Math.floor(t);
    if (s === said) return;
    said = s;
    timeNow.textContent = fmtClock(t);
    timeLeft.textContent = d ? `−${fmtClock(Math.max(0, d - t))}` : "";
    scrubber.setAttribute("aria-valuenow", String(Math.round(p)));
    scrubber.setAttribute("aria-valuetext", d ? `${fmtClock(t)} of ${fmtClock(d)}` : fmtClock(t));
  };

  // Landmarks: where the intro starts and ends, where the credits start. Gaps in the track, and
  // a tap in the hand when a drag crosses one.
  const landmarks = () => {
    const i = player.activeIntro ? player.activeIntro() : null;
    return [player.autoRecap && player.autoRecap.end, i && i.start, i && i.end, player.creditsStart].filter((t) => isFinite(t) && t > 0);
  };
  player.paintScrubMarks = () => {
    const d = player.totalDuration();
    marks.replaceChildren(...(d ? landmarks().filter((t) => t < d).map((t) => el("i", { style: { left: `${(t / d) * 100}%` } })) : []));
  };

  // Drag to seek: sliding a finger (or the mouse) shows where it would go and goes there on
  // release. A tap is the click below.
  const fracAt = (e) => {
    const r = scrubber.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  };
  player.scrubDragging = false;
  player.scrubHover = false;
  let moved = false; // a real slide: the click that follows it says nothing new
  let wasAt = 0; // where the film was when the finger came down
  let lastTap = null;
  const tapAt = (t) => {
    if (lastTap != null && navigator.vibrate) {
      const lo = Math.min(lastTap, t);
      const hi = Math.max(lastTap, t);
      if (landmarks().some((m) => m > lo && m <= hi)) { try { navigator.vibrate(10); } catch {} }
    }
    lastTap = t;
  };
  const go = (sec) => {
    const from = wasAt;
    player.restAt(null);
    player.seekTo(sec, { viewer: true, click: true });
    if (Math.abs(sec - from) >= SLIP_S && !player.seekLocked()) {
      player.note("", { label: `Back to ${fmtClock(from)}`, ui: "player.undoseek", run: () => player.seekTo(from, { viewer: true, click: true }) });
    }
  };
  scrubber.addEventListener("pointerdown", (e) => {
    if (!e.isPrimary || (e.pointerType === "mouse" && e.button !== 0) || !player.totalDuration()) return;
    player.scrubDragging = true;
    moved = false;
    wasAt = player.effTime();
    try { scrubber.setPointerCapture(e.pointerId); } catch {}
    player.showControls();
  });
  scrubber.addEventListener("pointermove", (e) => {
    const d = player.totalDuration();
    if (!player.scrubDragging || !d) return;
    moved = true;
    const frac = fracAt(e);
    // (a preview only: pendingSeek moves the bar and the clock, nothing commits until the finger lifts)
    player.pendingSeek = frac * d;
    tapAt(player.pendingSeek);
    clearTimeout(player.seekDebounce);
    updateScrubber();
    showTip(frac, frac * d);
    player.restAt(frac * d);
    player.showControls();
  });
  scrubber.addEventListener("pointerup", (e) => {
    if (!player.scrubDragging) return;
    player.scrubDragging = false;
    lastTap = null;
    if (e.pointerType !== "mouse") tip.classList.add("hidden");
    if (moved) go(fracAt(e) * player.totalDuration());
    player.showControls();
  });
  scrubber.addEventListener("pointercancel", () => {
    if (!player.scrubDragging) return;
    player.scrubDragging = false;
    moved = false;
    player.pendingSeek = null; // the bar goes back to the clock
    tip.classList.add("hidden");
    updateScrubber();
  });
  scrubber.addEventListener("click", (e) => {
    // OK on a remote arrives as a click with no place: play or pause, not a jump to 0:00
    if (!e.isTrusted && !e.clientX && !e.clientY) return player.togglePlay();
    if (moved) { moved = false; return; }
    const d = player.totalDuration();
    if (d) go(fracAt(e) * d);
  });
  scrubber.addEventListener("mousemove", (e) => {
    const d = player.totalDuration();
    if (!d) return;
    player.scrubHover = true;
    showTip(fracAt(e), fracAt(e) * d);
    player.restAt(fracAt(e) * d);
  });
  scrubber.addEventListener("mouseleave", () => {
    player.scrubHover = false;
    player.restAt(null);
    if (!player.scrubDragging) tip.classList.add("hidden");
  });

  // Where the film picked up, for whoever wanted the beginning. Once per visit: a restarted
  // stream loads again.
  let resumeSaid = false;
  player.resumed = (at) => {
    if (resumeSaid) return;
    resumeSaid = true;
    // (0, not currentTime = 0: seekTo knows the stream's own clock)
    player.whenHere(() => player.note(`From ${fmtClock(player.landedAt != null ? player.landedAt : at)}`, { label: "Start over", ui: "player.startover", run: () => player.seekTo(0) }));
  };
};
