// The first picture of the film: when it came, and what the wait was made of.
import { startupOf, stepsText, serverSide, firstMedia, SLOW_START_MS } from "../startline.js";
import { track } from "../usage.js";
import { playFirstFrame } from "../telemetry.js";

export const addFirst = (player) => {
  const { startSteps, subsLater, pressAt, item, isTorrent, t0, playMarks, mark, video, resumeAt } = player;
  // First picture, once: ONE definition for the play mark, the statistics and the timing
  // harness (tools/ttff/lib.js): the first frame of the film AS ASKED FOR (at the resume point,
  // not one from the top or from a seek on its way), stamped with that frame's own time. Where
  // frames cannot be watched, the element's `playing` event.
  player.firstFrameMarked = false;
  const firstFrame = (at) => {
    if (player.firstFrameMarked || player.exited) return;
    player.firstFrameMarked = true;
    player.pictureIsHere();
    const ms = Math.round(at - t0);
    mark("first-frame", { transcode: player.usingTranscode, jit: player.jitMode, v: player.currentV || null }, at);
    track("play", {
      ms,
      path: player.jitMode ? "jit" : player.usingTranscode ? player.currentV : "direct",
      kind: isTorrent ? "torrent" : item._offline ? "offline" : "library",
    });
    playFirstFrame(ms, { torrent: isTorrent, offline: !!item._offline, remux: player.jitMode, transcode: player.usingTranscode }); // [analytics]
    startSteps.frame = at;
    subsLater();
    // A moment later (the first segment's timing entry lands when it has
    // arrived whole): the start-up, step by step, from the press.
    startSteps.startupTimer = setTimeout(() => {
      if (player.exited) return;
      try {
        const isMedia = (u) => /\/stream\/(video|transcode|torrent)\//.test(u) || /\/offline\/(media|file)\//.test(u);
        const entries = (performance.getEntriesByType ? performance.getEntriesByType("resource") : []).filter((e) => e.startTime >= pressAt - 5);
        const fm = firstMedia(entries, isMedia, pressAt);
        const at2 = { ...startSteps };
        if (fm) {
          if (fm.ask != null) at2.ask = Math.min(at2.ask != null ? at2.ask : Infinity, fm.ask);
          if (fm.byte != null) at2.byte = fm.byte;
        }
        if (at2.byte == null && startSteps.byteSeen != null) at2.byte = startSteps.byteSeen;
        const path = isTorrent ? "torrent" : item._offline ? "offline" : player.jitMode ? "jit" : player.usingTranscode ? (player.currentV === "copy" ? "copy" : "encode") : "direct";
        player.startup = startupOf({ press: pressAt, at: at2, path, srv: serverSide(entries, isMedia) });
        if (!player.startup) return;
        const body = { total: player.startup.total, slow: player.startup.slow, path, steps: stepsText(player.startup), ...(player.startup.srv && player.startup.srv.seg != null ? { seg: player.startup.srv.seg } : {}), ...(player.startup.srv && player.startup.srv.playlist != null ? { pl: player.startup.srv.playlist } : {}) };
        playMarks.push({ name: "start-up", ms: player.startup.total, ...body });
        if (player.startup.total >= SLOW_START_MS) console.info(`[player] slow start: ${player.startup.total} ms, mostly "${player.startup.slow}" (${body.steps})`);
        // (a torrent's or a saved copy's marks are not posted — this one is:
        // the admin's Slow starts card counts every way a film starts)
        const markId = isTorrent ? String(item.infoHash || "").slice(0, 12) : item.id;
        if (markId && !item._local) {
          fetch(`/api/play-mark/${encodeURIComponent(markId)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "start-up", ms: Math.round(at - t0), ...body }), keepalive: true }).catch(() => {});
        }
      } catch {}
    }, 2500);
  };
  // "At the resume point": within half a minute before it (a stream begins on the keyframe
  // before), and never more than half-way back to the top. Same rule: lib.js digest.
  const frameAsked = (mediaTime) =>
    resumeAt <= 0 || (player.usingTranscode ? player.clockBase : 0) + mediaTime >= resumeAt - Math.min(30, resumeAt / 2);
  if (video.requestVideoFrameCallback) {
    const onFrame = (now, meta) => {
      if (player.firstFrameMarked || player.exited) return;
      if (!video.seeking && frameAsked(meta.mediaTime)) return firstFrame(now);
      video.requestVideoFrameCallback(onFrame);
    };
    video.requestVideoFrameCallback(onFrame);
  }
  video.addEventListener("playing", () => {
    if (player.firstFrameMarked) return;
    const at = performance.now();
    if (!video.requestVideoFrameCallback) return firstFrame(at);
    // frames are being watched: give the one asked for a moment to arrive
    setTimeout(() => firstFrame(at), 2000);
  });
};
