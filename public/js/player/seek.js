// Play, pause and moving through the film. Every jump, whoever asks for it, goes through seekTo.
import { party, sendPartyState } from "../party.js";
import { uiHit } from "../telemetry.js";
import { ls } from "../store.js";
import { segmentAt } from "../playstart.js";

// Ten seconds a press, as the button says, however quickly they come (steps that grew took five
// quick presses two minutes on). An arrow that is held down repeats: some five minutes a second.
const SKIP_S = 10;
const SKIP_CHAIN_MS = 900; // presses closer than this are added up in the words
// hls.js's emergency switch must not give up a fragment before its first byte: then it is
// waiting on the server making the segment, not on the line, and the lighter rung would only
// start a second encode.
const SEEK_SNAP_MAX_S = 8; // (the seek-snap prototype, off)
const SEEK_EDGE_S = 0.3; // (a seek this close to its segment's end: the next one — see seekSnapped)

export const addSeek = (player) => {
  const { startSteps, item, isTorrent, reportMark, video, stall, tryPlay, startHls, transcodeUrl,
    startTranscodeAt, updateScrubber } = player;
  // While a far seek lands, play and further seeks are LOCKED: they resumed the held old
  // picture or churned the server's jobs. Back always works.
  const seekLocked = player.seekLocked = () => !!player.seekWait || !!player.probing;

  player.togglePlay = () => {
    if (seekLocked()) return;
    uiHit("player.playpause"); // [analytics]
    player.errorPausedAt = 0; // (a press: from now on a pause is the viewer's)
    // (Safari wanted a press, and the others are in the middle of it: join them, move nobody)
    if (video.paused && player.playBlocked && player.inParty() && party.current.state && party.current.state.playing) return player.tapJoinPress();
    if (video.paused) {
      video.play().catch(() => {});
      player.partyUser(true);
    } else {
      video.pause();
      player.partyUser(false);
    }
  };
  // (watching together: together.js)
  player.partyUser = () => {};

  // The words beside the picture add quick presses up.
  let skipAccum = 0;
  let skipDir = 0;
  let lastSkipAt = 0;

  player.skip = (dir) => {
    if (seekLocked()) return;
    uiHit(dir < 0 ? "player.seek.back" : "player.seek.fwd"); // [analytics] a counter increment
    const now = Date.now();
    if (now - lastSkipAt > SKIP_CHAIN_MS || dir !== skipDir) skipAccum = 0;
    lastSkipAt = now;
    skipDir = dir;
    skipAccum += SKIP_S;

    // Relative to the effective content time; chained skips go on from where the last one was
    // headed, also while a far seek loads.
    const base =
      player.pendingSeek != null
        ? player.pendingSeek
        : player.seekPreview != null
          ? player.seekPreview
          : effTime();
    // (landed at once — a skip inside the buffer: the picture shows where it went)
    const landed = seekTo(base + dir * SKIP_S, { viewer: true }) === "now" ? effTime() : null;

    // how far, and the picture where the skips are headed (track.js)
    player.paintSkip(dir, skipAccum, player.pendingSeek != null ? player.pendingSeek : landed);
    updateScrubber();
  };

  // ---------- scrubber ----------
  const totalDuration = player.totalDuration = () => {
    // While the compat remux is still generating, video.duration only covers
    // what's transcoded so far - the probed duration is the real total.
    const vd = isFinite(video.duration) ? video.duration : 0;
    return Math.max(
      player.usingTranscode ? player.clockBase + vd : vd,
      item.duration || 0,
    );
  };

  // Effective content time: the element's clock plus clockBase (streamOffset for h264, 0 for
  // copy jobs). While a new stream lands (see `landing`), where it was asked to begin.
  const effTime = player.effTime = () => {
    const ct = video.currentTime || 0;
    return (player.usingTranscode ? player.clockBase : 0) + (player.landing != null && ct < 0.5 ? player.landing : ct);
  };
  video.addEventListener("timeupdate", () => { if (player.landing != null && (video.currentTime || 0) >= 0.5) player.landing = null; });
  // (the start-up's "first byte" where the browser keeps no timing of the request: a file it reads itself)
  video.addEventListener("progress", () => { if (startSteps.byteSeen == null && startSteps.ask != null && startSteps.frame == null) startSteps.byteSeen = performance.now(); });

  // Torrent far-seek prefetch: ffmpeg would read zero-holes from a region not downloaded yet. A
  // Range request at the target byte makes WebTorrent fetch those pieces and completes once
  // they are on disk; then the transcode restarts there.
  let torrentByteLength = 0;
  player.prefetchCtrl = null;
  const prefetchRegion = player.prefetchRegion = async (targetSec) => {
    if (!isTorrent || !item.downloadUrl) return true;
    const d = totalDuration();
    if (!d) return true;
    try {
      if (player.prefetchCtrl) player.prefetchCtrl.abort(); // a newer seek supersedes the old wait
      player.prefetchCtrl = new AbortController();
      const ctrl = player.prefetchCtrl;
      const timer = setTimeout(() => ctrl.abort(), 60000);
      if (!torrentByteLength) {
        const head = await fetch(item.downloadUrl, {
          headers: { Range: "bytes=0-0" },
          signal: ctrl.signal,
        });
        const cr = head.headers.get("Content-Range") || "";
        torrentByteLength = parseInt(cr.split("/")[1], 10) || 0;
        try {
          head.body && head.body.cancel && head.body.cancel();
        } catch {}
      }
      if (!torrentByteLength) {
        clearTimeout(timer);
        return true;
      }
      // Linear time→byte estimate is plenty for a prefetch hint.
      const byte = Math.max(
        0,
        Math.min(
          torrentByteLength - 1,
          Math.floor((targetSec / d) * torrentByteLength),
        ),
      );
      const end = Math.min(torrentByteLength - 1, byte + 2 * 1024 * 1024);
      const res = await fetch(item.downloadUrl, {
        headers: { Range: `bytes=${byte}-${end}` },
        signal: ctrl.signal,
      });
      await res.arrayBuffer(); // resolves only once those bytes exist
      clearTimeout(timer);
      return true;
    } catch {
      return false; // aborted (superseded seek) or timed out (starved swarm)
    }
  };

  // Seek to an ABSOLUTE content time. Transcoded streams can't seek the live
  // playlist, so we restart the transcode at that offset (debounced so a burst
  // of skips only restarts once); everything else seeks natively.
  player.pendingSeek = null;
  player.seekDebounce = null;
  let farSeekSeq = 0;
  let forParty = false; // the pending one goes to where the others are (seekTo's `party`)
  // Where a far seek is HEADED, kept on the scrubber for the whole restart (pendingSeek lives
  // only until the debounce commits).
  player.seekPreview = null;
  // The last seek handed to the element itself ({ target, at }) — read by the
  // "stream ended early" recovery, which must go where the viewer asked.
  player.lastNativeSeek = null;
  const commitSeek = (click = false) => {
    player.seekDebounce = null;
    if (player.pendingSeek == null) return;
    const target = player.pendingSeek;
    player.pendingSeek = null;
    // A person's jump goes to the others, however soon after the last one (its start together may
    // still be on the way: the film stands, and goes on). One that came from them never does.
    if (party.current && !forParty) sendPartyState(!video.paused || player.partyStands, target, "seek");
    if (player.usingTranscode) {
      // The live playlist spans only [windowStart, transcoded edge]: a seek outside it restarts
      // the transcode at the target, for torrents once the target's bytes are here
      // (prefetchRegion).
      const edge =
        player.clockBase + (isFinite(video.duration) ? video.duration : 0);
      if (target < player.windowStart || target >= edge + 4) {
        const seq = ++farSeekSeq;
        player.seekPreview = target; // hold the destination on screen while it loads
        updateScrubber();
        // HOLD the picture meanwhile: playing on from the old spot confused, and drained the
        // same swarm the seek needs. Pausing keeps the stream, so a refused seek resumes from
        // this frame.
        const resumeFrame = video.currentTime;
        const wasPlaying = !video.paused;
        if (wasPlaying) {
          try {
            video.pause();
          } catch {}
        }
        player.abandonedFatal = false; // a fresh seek: nothing has died yet
        if (isTorrent) {
          // Warm the swarm toward the estimated target region while the
          // server-side seek (ffmpeg reading through the blocking Range
          // route) fetches exactly what it needs. Fire-and-forget.
          prefetchRegion(target);
          player.busy(true);
          // The picture is deliberately held now, so the overlay reports the
          // fetch (peers, speed, how long) for the whole wait rather than only
          // once the buffer happened to run dry.
          player.startTorrentOverlay();
        }
        // A refused seek is mostly transient (the previous job still dying, encoders at their
        // cap): retry here with the spinner up, and speak only when it really cannot be had.
        (async () => {
          const seekStarted = Date.now();
          const attempt = async () => {
            const t0 = Date.now();
            const ok = await startTranscodeAt(target, player.currentV);
            return { ok, ms: Date.now() - t0 };
          };
          {
            let r = await attempt();
            // Only a QUICK refusal is retried: a slow failure means the source cannot deliver
            // that region.
            for (let i = 0; !r.ok && r.ms < 20000 && i < 3; i++) {
              if (player.exited || seq !== farSeekSeq) return; // a newer seek owns the player
              player.busy(true);
              await new Promise((res) => setTimeout(res, 700));
              if (player.exited || seq !== farSeekSeq) return;
              r = await attempt();
            }
            if (r.ok) {
              reportMark("client_seek_outcome", {
                outcome: "landed", target: Math.round(target),
                wallMs: Date.now() - seekStarted,
              });
            }
            if (!r.ok && seq === farSeekSeq && !player.exited) {
              reportMark("client_seek_outcome", {
                outcome: "refused", target: Math.round(target),
                wallMs: Date.now() - seekStarted,
              });
              player.seekPreview = null; // give the bar back to reality
              player.note("That part isn't ready yet. Try again in a moment");
              updateScrubber();
              // The seek is off, so the held stream is the stream again: rebuilt at this frame
              // if it died meanwhile (the ERROR handler left it alone), else it plays on.
              if (player.abandonedFatal) {
                player.abandonedFatal = false;
                startHls(transcodeUrl(player.streamOffset, player.currentV), resumeFrame);
              } else {
                player.stopTorrentOverlay();
                player.busy(false);
                if (wasPlaying) tryPlay();
              }
            }
          }
        })();
        return;
      }
    }
    const at = seekSnapped(target, click);
    player.lastNativeSeek = { target: at, at: Date.now() };
    video.currentTime = Math.max(0, at - player.clockBase);
    updateScrubber();
  };
  // PROTOTYPE, OFF, not decided yet (docs/qa/streaming-round-2/web.md); on with
  // localStorage["aurora-seek-snap"] = "1". A click outside the buffer lands on the start of
  // the segment that holds the spot (at most SEEK_SNAP_MAX_S earlier), so the first frame needs
  // only its head.
  // Always on: hls.js takes a position within 0.25 s of a fragment's end for the NEXT fragment,
  // then goes back for the whole previous one. A target that close to the end lands at the
  // start of the next segment.
  const seekSnapped = (target, click) => {
    try {
      if (!player.hls || !player.jitMode || party.current || seekBuffered(target)) return target;
      const lv = player.hls.levels && player.hls.levels[player.hls.currentLevel >= 0 ? player.hls.currentLevel : player.hls.loadLevel];
      const frags = lv && lv.details && lv.details.fragments;
      const t = target - player.clockBase;
      const k = frags ? frags.findIndex((x) => x.start <= t && x.start + x.duration > t) : -1;
      if (k < 0) return target;
      const f = frags[k];
      const next = frags[k + 1];
      if (next && f.start + f.duration - t < SEEK_EDGE_S) return next.start + player.clockBase + 0.02;
      if (click && ls.get("aurora-seek-snap") === "1" && t - f.start <= SEEK_SNAP_MAX_S) return f.start + player.clockBase + 0.05;
    } catch {}
    return target;
  };
  // A seek into what is already buffered costs no request: no debounce. A scrubber click or
  // release lands at once too. Not in a watch party (its seeks are timed against the others),
  // not on an offset transcode (its seeks restart a job).
  const seekBuffered = (target) => {
    try {
      const t = target - player.clockBase;
      const b = video.buffered;
      for (let i = 0; i < b.length; i++) if (b.start(i) <= t + 0.1 && b.end(i) >= t + 0.5) return true;
    } catch {}
    return false;
  };
  // The pointer rests on a spot of the line, or a finger holds it there: the server makes that
  // piece now, not after the press (&warm=line: nothing comes back, bounded by jit.warmSegment).
  const REST_MS = 150;
  let restTimer = null;
  let rested = null; // the last piece asked for
  let list = null; // { url, text }: an iPhone's player keeps its list to itself, so it is read here
  const pieceAt = async (t) => {
    if (player.hls) {
      const f = player.hls.levels[player.hls.loadLevel].details.fragments.find((x) => x.start <= t && x.start + x.duration > t);
      return f ? f.url : null;
    }
    const url = stall.url;
    if (!/\/jit\/index\.m3u8/.test(url || "")) return null;
    if (!list || list.url !== url) list = { url, text: fetch(url, { cache: "no-store", priority: "low" }).then((r) => (r.ok ? r.text() : "")) };
    const seg = segmentAt(await list.text, t);
    if (!seg) list = null; // (refused, or cut short: asked for again next time)
    return seg ? new URL(seg, new URL(url, location.href)).href : null;
  };
  player.restAt = (sec) => {
    clearTimeout(restTimer);
    const mine = restTimer = sec == null ? null : setTimeout(async () => {
      try {
        if (player.exited || !player.jitMode || isTorrent || seekLocked() || seekBuffered(sec)) return;
        const url = await pieceAt(sec - player.clockBase);
        if (!url || url === rested || mine !== restTimer) return;
        rested = url;
        const u = new URL(url, location.href);
        u.searchParams.set("warm", "line");
        fetch(u.href, { cache: "no-store", priority: "low" }).catch(() => {});
      } catch { list = null; }
    }, REST_MS);
  };
  // `party`: to where the others are, not a person's press
  const seekTo = player.seekTo = (sec, { viewer = false, click = false, party: toOthers = false } = {}) => {
    if (seekLocked()) return; // scrubber retargets wait for the landing too
    if (toOthers && !forParty && player.seekDebounce != null) return; // (a press is about to go out: they come to it)
    // (stall recovery) a seek is the viewer's own business: whatever was being
    // timed or held is void
    stall.userAt = Date.now();
    stall.hold = null;
    const total = totalDuration();
    const target = Math.max(0, Math.min(total ? total - 1 : sec, sec));
    // Debounced: a burst of skips moves the preview at once and touches the network once, after
    // the last press; every committed seek aborts the open stream.
    player.pendingSeek = target;
    forParty = toOthers;
    clearTimeout(player.seekDebounce);
    if (viewer && (!player.usingTranscode || player.jitMode) && !party.current && (click || seekBuffered(target))) { commitSeek(click); return "now"; }
    updateScrubber();
    // 250ms: long enough to coalesce a remote's auto-repeat burst, short
    // enough that a single deliberate click feels immediate (was 450 — part
    // of the answer to "why does a skip take so long", 2026-08-26).
    player.seekDebounce = setTimeout(commitSeek, 250);
  };
};
