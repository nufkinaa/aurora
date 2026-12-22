// The quality ladder: the film's own picture with lighter ones under it, in one stream. hls.js
// moves between them; a pick in the gear is a level change, not a new stream.
import { playCap, dataMode } from "../net.js";
import { startRung, startStepDown, startStepUp, START_HEADROOM } from "../playstart.js";
import { lineKbps, rememberLine, ladderAvgOn, rungNeedsOf } from "./start.js";

export const addLadder = (player) => {
  const { mark, video } = player;
  // The quality ladder: hls.js's levels, each named by the height its playlist asks for (0 =
  // the top rung: the copy or the full encode). hls.js sorts them by bitrate, lowest first.
  const ladderLevels = player.ladderLevels = () => {
    if (!player.hls || !player.hls.levels) return [];
    return player.hls.levels.map((l, i) => {
      const u = l.uri || (Array.isArray(l.url) ? l.url[0] : l.url) || "";
      const v = (/[?&]v=([^&]+)/.exec(u) || [])[1] || "copy";
      const m = /^h264-(\d+)$/.exec(v);
      return { i, v, h: m ? +m[1] : 0 };
    });
  };
  const ladderIdx = (h) => {
    const l = ladderLevels().find((x) => x.h === h);
    return l ? l.i : -1;
  };
  // What a rebuild of the ladder stream should come back as: the same pick,
  // starting on the level it was playing.
  player.ladderNow = () => {
    const cur = player.hls ? ladderLevels().find((l) => l.i === (player.hls.currentLevel >= 0 ? player.hls.currentLevel : player.hls.loadLevel)) : null;
    return { pick: player.ladderPick, startH: cur ? cur.h : 0 };
  };
  // Data saver (Preferences → Data use) holds Auto under a height: 720p, or
  // 480p on a line measured as very thin. -1 = no ceiling.
  const ladderCapIdx = () => {
    if (dataMode() !== "saver") return -1;
    const top = playCap() || 720;
    const fits = ladderLevels().filter((l) => l.h && l.h <= top).sort((a, b) => b.h - a.h)[0];
    return fits ? fits.i : -1;
  };
  // HEVC on top and H.264 below are two codec families, and hls.js's automatic choice never
  // crosses them (it stuck on 720p on a 100 Mbit line). There Auto is done here: the highest
  // level the line carries with room to spare.
  const ladderMixed = () => !!player.hls && new Set((player.hls.levels || []).map((l) => l.codecSet || "")).size > 1;
  const ladderBest = () => {
    const est = (player.hls && player.hls.bandwidthEstimate) || 0;
    const cap = ladderCapIdx();
    let best = 0;
    let ahead = 0;
    try {
      for (let i = 0; i < video.buffered.length; i++) {
        if (video.buffered.start(i) <= video.currentTime + 0.5 && video.buffered.end(i) > video.currentTime) ahead = video.buffered.end(i) - video.currentTime;
      }
    } catch {}
    (player.hls.levels || []).forEach((l, i) => {
      if (cap >= 0 && i > cap) return;
      if (rungNeedsOf(l, ahead, est) <= est) best = Math.max(best, i);
    });
    return best;
  };
  // Applies a pick to the playing stream: "auto" gives hls.js the choice back, a height pins
  // that level (the buffer past it is dropped, so it shows within seconds). `first`: before
  // anything has loaded. false when this ladder has no such level.
  const ladderApply = player.ladderApply = (pick, { first = false, startH = 0 } = {}) => {
    if (!player.hls || !player.ladderOn) return false;
    const cap = ladderCapIdx();
    if (pick === "auto") {
      player.hls.autoLevelCapping = cap;
      if (first) {
        // start where the line can carry it (a slow line was measured before
        // the film was opened), never above the data-saver ceiling
        let i = startH ? ladderIdx(startH) : -1;
        if (i < 0) {
          // …or where it carried a film the last time one played on this
          // device (startRung): the levels top first, as the master lists them
          const top = ladderIdx(0);
          const order = ladderLevels().sort((a, b) => (a.h === 0 ? -1 : b.h === 0 ? 1 : b.h - a.h));
          // (ladderAvgOn: a known line is asked for the rung's AVERAGE — the ~100 s buffer takes its peaks)
          const pickAt = startRung(order.map((l) => ({ bandwidth: (ladderAvgOn() ? (player.hls.levels[l.i] || {}).averageBitrate : 0) || (player.hls.levels[l.i] || {}).bitrate || 0 })), lineKbps());
          i = pickAt >= 0 ? order[pickAt].i : top;
          if (i !== top) mark("start-rung", { v: order[pickAt].v, kbps: lineKbps() });
        }
        if (cap >= 0 && i > cap) i = cap;
        if (i >= 0) player.hls.startLevel = i;
      } else player.hls.nextLevel = ladderMixed() ? ladderBest() : -1; // (drops what is buffered ahead, so Auto shows within seconds)
      player.ladderPick = "auto";
      return true;
    }
    const i = ladderIdx(pick);
    if (i < 0) return false;
    player.hls.autoLevelCapping = -1; // the viewer's own choice is not capped
    if (first) {
      player.hls.startLevel = i;
      player.hls.loadLevel = i;
    } else player.hls.nextLevel = i;
    player.ladderPick = pick;
    return true;
  };
  // The ladder's side of a new hls.js instance.
  player.ladderWire = (h, gen, lad) => {
    const E = window.Hls.Events;
    let shown = null; // the level on screen
    h.on(E.MANIFEST_PARSED, () => {
      if (gen !== player.hlsGen || h !== player.hls) return;
      if (!h.levels || h.levels.length < 2) {
        // one rendition only (a small file, or no encoder free): an ordinary
        // jit stream — the old quality logic applies to it again
        player.ladderAsked = false;
        return;
      }
      player.ladderOn = true;
      const want = lad.pick != null ? lad.pick : "auto";
      if (!ladderApply(want, { first: true, startH: lad.startH || 0 })) ladderApply("auto", { first: true });
      player.paintPanel(); // (the gear may be open: the quality it says)
      mark("ladder", { levels: ladderLevels().map((l) => l.v).join(","), pick: String(player.ladderPick) });
      // Auto on a two-codec ladder (see ladderMixed): look every few seconds.
      // Up only with a healthy buffer and not twice in a quarter minute; down
      // as soon as the line no longer carries the level it is on.
      if (!ladderMixed()) return;
      let movedAt = 0;
      // Not before a segment has arrived: until then hls.js's estimate is its default, not this
      // line, and stepping down on it takes the first segment away.
      let measuredOnce = false;
      if (E.FRAG_BUFFERED) h.on(E.FRAG_BUFFERED, (_e, d) => { if (d && d.frag && d.frag.sn !== "initSegment") measuredOnce = true; });
      const iv = setInterval(() => {
        if (gen !== player.hlsGen || h !== player.hls) return void clearInterval(iv);
        if (!measuredOnce) return;
        if (!player.ladderOn || player.ladderPick !== "auto" || video.paused || video.seeking) return;
        const cur = h.loadLevel >= 0 ? h.loadLevel : h.currentLevel;
        const lv = h.levels[cur];
        if (!lv) return;
        const est = h.bandwidthEstimate || 0;
        const best = ladderBest();
        let ahead = 0;
        for (let i = 0; i < video.buffered.length; i++) {
          if (video.buffered.start(i) <= video.currentTime + 0.5 && video.buffered.end(i) > video.currentTime) ahead = video.buffered.end(i) - video.currentTime;
        }
        const now = Date.now();
        if (best > cur && ahead > 8 && now - movedAt > 15000) {
          movedAt = now;
          h.loadLevel = best;
        } else if (best < cur && est < (lv.bitrate || 0) * 1.1) {
          movedAt = now;
          h.loadLevel = best;
        }
      }, 3000);
    });
    // The start watch. hls.js never gives up the FIRST segment, however long it takes (10 MB at
    // 3 Mbit/s is half a minute). So 1.5 s after its first byte (earlier would mistake TCP's
    // slow start for a slow line) the rate of the last stretch decides: when a lighter rung
    // would be here well before it (startStepDown), the load is dropped for that rung, once.
    let firstSeen = false;
    if (E.FRAG_LOADING) h.on(E.FRAG_LOADING, (_e, d) => {
      const frag = d && d.frag;
      if (firstSeen || gen !== player.hlsGen || h !== player.hls || !frag || frag.sn === "initSegment" || (frag.type && frag.type !== "main")) return;
      firstSeen = true;
      if (!player.ladderOn || player.ladderPick !== "auto") return;
      const samples = [];
      const iv = setInterval(() => {
        const stop = () => clearInterval(iv);
        if (player.exited || gen !== player.hlsGen || h !== player.hls || !player.ladderOn || player.ladderPick !== "auto") return stop();
        const st = frag.stats;
        if (!st || st.aborted || (st.total && st.loaded >= st.total) || (st.loading && st.loading.end)) return stop();
        const first = st.loading && st.loading.first;
        const now = performance.now();
        if (!first) {
          // The server is still making it, which says nothing about the line. A lighter rung is
          // an ENCODE, and a busy server may take long over it: after three seconds of nothing
          // the film's own copied video is taken instead.
          const cur = ladderLevels().find((l) => l.i === frag.level);
          const top = ladderLevels().find((l) => l.h === 0);
          const waited = st.loading && st.loading.start ? now - st.loading.start : 0;
          // (a line known to be too thin for that copy waits far longer: see startStepUp)
          const known = lineKbps();
          const thin = !!(top && known > 0 && ((h.levels[top.i] || {}).bitrate || 0) > known * 1000 * START_HEADROOM);
          if (!startStepUp({ waited, encoded: !!(cur && cur.h), copyTop: !!(top && top.v === "copy" && cur && top.i !== cur.i), thin })) return;
          stop();
          mark("start-up", { from: cur.v, waited: Math.round(waited) });
          try {
            h.nextLoadLevel = top.i;
            frag.abortRequests();
            h.trigger(E.FRAG_LOAD_EMERGENCY_ABORTED, { frag, part: null, stats: st });
          } catch {}
          return;
        }
        samples.push({ t: now, n: st.loaded || 0 });
        while (samples.length > 2 && now - samples[0].t > 900) samples.shift();
        if (now - first < 1500 || now - samples[0].t < 500) return;
        stop(); // one look
        const rate = ((samples[samples.length - 1].n - samples[0].n) * 8000) / (now - samples[0].t);
        const lv = h.levels[frag.level];
        const total = st.total || ((lv && lv.bitrate) || 0) * frag.duration / 8;
        if (!(rate > 0) || !(total > 0)) return;
        const eta = ((total - st.loaded) * 8) / rate;
        const cap = ladderCapIdx();
        const lower = ladderLevels()
          .filter((l) => l.h && (cap < 0 || l.i <= cap) && ((h.levels[l.i] || {}).bitrate || 0) < ((lv && lv.bitrate) || Infinity))
          .sort((a, b) => b.h - a.h);
        // (ladderAvgOn: a line KNOWN to carry this rung's average is not judged by the first
        // seconds of its first segment — TCP's slow start and a busy scene's segment read as a thin line,
        // and the step down to an encode nobody had started cost a stall: measured, busy window + drop)
        if (ladderAvgOn() && lineKbps() * 1000 * START_HEADROOM >= ((lv && lv.averageBitrate) || Infinity)) return;
        const k = startStepDown({ eta, rate, dur: frag.duration, lower: lower.map((l) => ({ bandwidth: h.levels[l.i].bitrate })) });
        if (k < 0) return;
        mark("start-down", { from: (ladderLevels().find((l) => l.i === frag.level) || {}).v || "", to: lower[k].v, kbps: Math.round(rate / 1000), eta: Math.round(eta) });
        try {
          h.nextLoadLevel = lower[k].i;
          frag.abortRequests();
          h.trigger(E.FRAG_LOAD_EMERGENCY_ABORTED, { frag, part: null, stats: st });
        } catch {}
      }, 200);
    });
    // What the line carried, kept for the next start (lineKbps): hls.js's own
    // estimate, from the first segment that came down a line on.
    {
      let buffered = 0;
      let savedAt = 0;
      if (E.FRAG_BUFFERED) h.on(E.FRAG_BUFFERED, (_e, d) => {
        if (gen !== player.hlsGen || h !== player.hls || !d || !d.frag || d.frag.sn === "initSegment") return;
        // Only segments that visibly came down a line count: one handed back
        // by the browser's own cache (a film replayed) arrives in no time at
        // all, and would be remembered as a line that carries anything.
        const st = d.stats || d.frag.stats;
        const took = st && st.loading ? st.loading.end - st.loading.first : 0;
        if (!(took >= 50)) return;
        buffered++;
        if (Date.now() - savedAt < 10000) return;
        savedAt = Date.now();
        rememberLine((h.bandwidthEstimate || 0) / 1000);
      });
    }
    h.on(E.LEVEL_SWITCHED, (_e, d) => {
      if (gen !== player.hlsGen || !player.ladderOn) return;
      const lv = ladderLevels().find((l) => l.i === d.level);
      if (!lv) return;
      const was = shown;
      shown = lv.h;
      if (was === null || was === lv.h) return; // the first level is not a change
      player.lastChangeAt = Date.now();
      if (player.ladderPick === "auto") mark("abr", { to: lv.v, at: Math.round(player.effTime()) });
    });
    // A lower rung the server cannot make now (503) or at all (404) leaves the ladder; the
    // others play on. The top rung is the film itself and keeps the ordinary recovery.
    h.on(E.ERROR, (_e, d) => {
      if (gen !== player.hlsGen || !player.ladderOn || !d) return;
      const code = d.response && d.response.code;
      if (code !== 503 && code !== 404) return;
      let at = d.frag ? d.frag.level : d.context && d.context.level != null ? d.context.level : d.level;
      // ...found by the failed request's own rendition (?v=): dropping a rung shifts every
      // index after it, and the wrong one would be blamed
      {
        const failed = String(d.url || (d.context && d.context.url) || (d.frag && d.frag.url) || "");
        const v = (/[?&]v=([^&]+)/.exec(failed) || [])[1];
        if (v) {
          const idx = (h.levels || []).findIndex((l) => new RegExp(`[?&]v=${v.replace(/[^\w-]/g, "")}(&|$)`).test(String(l.uri || (l.url && l.url[0]) || "")));
          if (idx >= 0) at = idx;
        }
      }
      const lv = ladderLevels().find((l) => l.i === at);
      if (!lv || !lv.h || h.levels.length < 2) return;
      // A rung offered IN PLACE of the full encode (&need=1) is this device's only way to play:
      // busy for a moment is waited for (hls.js asks again by itself). Only a 404 drops it.
      if (code === 503 && /[?&]need=1(&|$)/.test(String((h.levels[at] && (h.levels[at].uri || (h.levels[at].url && h.levels[at].url[0]))) || ""))) return;
      mark("ladder-drop", { v: lv.v, code });
      if (player.ladderPick === lv.h) {
        player.ladderPick = "auto";
        player.paintPanel();
        player.note("Aurora is busy right now. Quality is automatic again");
      }
      try {
        h.removeLevel(at);
        h.autoLevelCapping = ladderCapIdx();
        if (player.ladderPick === "auto") h.loadLevel = -1;
        else ladderApply(player.ladderPick);
      } catch {}
      // one rendition left: an ordinary jit stream again, and the stall rule's step-down
      // applies to it
      if (h.levels.length < 2) { player.ladderOn = false; player.ladderAsked = false; }
    });
  };

  // Every startHls call is a generation: the error handler schedules a rebuild of ITS url, and
  // one from a stream already left would reload the old offset over the new. A superseded
  // generation must not touch the player.
  player.hlsGen = 0;
  // `startAt` is a position within THIS playlist (0 = its first segment, content time
  // streamOffset).
  // A quality change without the black gap: the old stream's last frame is copied onto a canvas
  // over the picture and lifted when the new stream shows its first one.
  player.holdNext = false; // the next startHls is a quality change: hold the frame
  player.holdEl = null;
  const releaseHold = () => {
    if (!player.holdEl) return;
    const c = player.holdEl;
    player.holdEl = null;
    player.overlay.classList.remove("q-hold", "q-hold-slow");
    c.classList.add("out");
    setTimeout(() => c.remove(), 260);
  };
  player.holdFrame = () => {
    if (player.holdEl || !video.videoWidth || video.readyState < 2) return;
    let c;
    try {
      const k = Math.min(1, 1920 / video.videoWidth);
      c = document.createElement("canvas");
      c.className = "player-hold";
      c.width = Math.round(video.videoWidth * k);
      c.height = Math.round(video.videoHeight * k);
      c.getContext("2d").drawImage(video, 0, 0, c.width, c.height);
      c.style.objectFit = getComputedStyle(video).objectFit || "contain";
    } catch {
      return; // a frame that can't be read is simply not held
    }
    video.after(c);
    player.holdEl = c;
    player.overlay.classList.add("q-hold");
    const done = () => {
      if (player.holdEl === c) releaseHold();
    };
    // the ring stays out of it unless the new stream is really slow to come
    setTimeout(() => player.holdEl === c && player.overlay.classList.add("q-hold-slow"), 1500);
    // `loadeddata` is the NEW stream's (the old one fired its own long ago):
    // there is a frame to show; wait for it to actually reach the screen.
    video.addEventListener("loadeddata", () => {
      if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(done);
      setTimeout(done, 400);
    }, { once: true });
    setTimeout(done, 15000); // never left over a film that is playing
  };
};
