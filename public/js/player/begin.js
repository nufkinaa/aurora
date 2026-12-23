// Which way in: the file as it is, its own picture as a stream, or an encode, and every later
// restart at another second (startTranscodeAt, tryJitSwitch).
import { api } from "../api.js";
import { track } from "../usage.js";
import { netTier, dataMode, slowNoteDue, slowNoteShown, slowNoteDismissed } from "../net.js";
import { FILM_PEAK_RATIO, easyStart } from "../playstart.js";
import { preparedFor, lineKbps, resumePoint, jitUrlFor, wholeUrlFor, ladderMixedOk, streamBeatsFile, copyBeatsFile } from "./start.js";
import { preflight } from "./hls.js";

// A start the server answers "busy, ask again" (503 + Retry-After): how many
// times it is asked again, and the longest one wait may be (see tryJitSwitch).
const BUSY_RETRIES = 3;
const BUSY_WAIT_MAX_S = 5;

export const addBegin = (player) => {
  const { restart, entryHash, item, isTorrent, mark, video, audioNeedsRemux, videoNeedsTranscode,
    nativeHlsOnly, codecCopyable, onAir, stall, startDirect, startHls, ladderNative,
    remoteStart, canCap, fileKbps, transcodeUrl, startTranscode, fileDirectOk, backToFile,
    clockFromHeaders } = player;
  // (Try again opens the film afresh: every choice of the start is made anew)
  player.noStart = () => player.showErrorCard("Can't reach Aurora. It keeps trying, and you can try now too.",
    () => window.dispatchEvent(new HashChangeEvent("hashchange")), { title: "It doesn't start" });
  let probeToken = 0; // (which question about a new stream is the latest)
  // An encode on an iPhone comes as the whole film's playlist (jit: each piece made when it is
  // asked for, at any height). The offset job's list has no end while ffmpeg runs, and Apple's
  // player takes that for a live stream: once it stops growing (the encoder sleeps when it is
  // well ahead) the player stops asking, plays out what it holds and stands still for good. A
  // complete list cannot run dry, gives the phone the whole film to seek in, and survives a
  // restart and a locked phone. The offset job stays for a file with no usable index, and for a
  // server that refuses.
  const wholeRefused = player.wholeRefused = new Set(); // the heights this file has no such playlist for (0: the full encode)
  const noSuchHeight = () => player.capH > 0 && item.height > 0 && item.height <= player.capH; // (no 480p of a film 360 lines high)
  const nativeWhole = (v) => nativeHlsOnly && !isTorrent && !!item.id && !item._local && !item._offline && !noSuchHeight() && !wholeRefused.has(player.capH || 0) && (v === "h264" || player.capH > 0);
  const wholeUrl = () => wholeUrlFor(item, player);
  // The piece of that playlist that holds `sec`, once the server has made it
  // (HEAD: nothing is downloaded twice on what may be a thin line).
  const wholePiece = async (text, url, sec, ms) => {
    let t = 0;
    let dur = 0;
    for (const line of text.split("\n")) {
      const m = /^#EXTINF:([\d.]+)/.exec(line);
      if (m) { dur = parseFloat(m[1]) || 0; continue; }
      if (!line || line[0] === "#") continue;
      if (t + dur > sec) {
        try { await fetch(new URL(line, new URL(url, location.href)), { method: "HEAD", signal: AbortSignal.timeout(ms) }); } catch {}
        return;
      }
      t += dur;
    }
  };
  // true: the encode is on its way from `target` (or the player moved on
  // meanwhile); false: not to be had this way, nothing was changed.
  // `live`: the film plays on while the first piece of the new stream is made. `ahead`: this is
  // the start, and its list was asked for at the press (prestart).
  const wholeAt = async (target, { live = false, ahead = false } = {}) => {
    const token = ++probeToken;
    player.probing = true;
    player.seekWait = { at: Date.now(), target };
    try {
      const url = wholeUrl();
      const r = await preflight(url, { fresh: !ahead, hint: `at=${Math.max(0, Math.round(target))}` });
      if (player.exited || token !== probeToken) return true;
      if (!r.ok) {
        if (r.status === 404) wholeRefused.add(player.capH || 0); // (not asked again)
        return false;
      }
      const moving = live && !video.paused && !video.seeking && video.readyState >= 3;
      if (moving) {
        await wholePiece(r.text, url, target + 1, 8000);
        if (player.exited || token !== probeToken) return true;
      }
      const at = moving ? player.effTime() : target;
      if (live) player.holdNext = true;
      mark("path", { path: "jit", v: `h264${player.capH ? `-${player.capH}` : ""}`, from: Math.round(at) });
      player.usingTranscode = true;
      player.jitMode = true;
      player.jitFallback = null;
      player.currentV = "h264";
      player.streamOffset = 0;
      player.clockBase = 0;
      player.windowStart = 0;
      startHls(url, Math.max(0, at));
      return true;
    } finally {
      if (token === probeToken) {
        player.probing = false;
        player.seekWait = null;
      }
    }
  };

  // Restarts the transcode at a content time, but probes the playlist first: a point the server
  // cannot serve yet leaves the current playback alone. -> true when it switched.
  const startTranscodeAt = player.startTranscodeAt = async (
    target,
    v,
    { fallbackToZero = false, quiet = false, live = false } = {},
  ) => {
    if (onAir()) return false; // the TV plays its own stream (see `air`)
    if (nativeWhole(v || player.currentV)) {
      if (!quiet) player.busy(true);
      if (await wholeAt(target, { live })) return true;
    }
    // `live`: a quality change onto an encode. The film plays on; the new stream begins three
    // seconds AHEAD and takes over when the playhead gets there. A paused or stalled film
    // changes on the spot.
    const liveMode = live && v === "h264";
    const moving = liveMode && !video.paused && !video.seeking && video.readyState >= 3;
    const ss = liveMode
      ? Math.max(0, moving ? Math.ceil(target + 3) : Math.floor(target))
      : Math.max(0, Math.floor(target) - 2);
    const token = ++probeToken;
    if (!quiet) player.busy(true);
    // The CURRENT stream keeps loading while we probe: pausing it drained the buffer on a slow
    // seek. The server refuses to kill a job that was only just made, which covers the race.
    player.probing = true;
    player.seekWait = { at: Date.now(), target };
    let refused = false; // (not a 404: that is an answer)
    try {
      // &seek=1: the viewer moved, so the server may re-create an offset it just retired.
      // hls.js loads the URL without it.
      //
      // A library file has every offset on disk, so a refusal is the server for a moment
      // (restart, encoders busy): asked again a few times before the fall-back below would open
      // the film at 0:00. A torrent's refusal means the spot is not downloaded: asked once.
      const tries = isTorrent || !fallbackToZero ? [0] : [0, 2000, 4000, 8000];
      let res = null;
      for (const wait of tries) {
        if (wait) await new Promise((r) => setTimeout(r, wait));
        if (player.exited || token !== probeToken) return true;
        try { res = await fetch(`${transcodeUrl(ss, v || player.currentV)}&seek=1`); } catch { res = null; }
        if (player.exited || token !== probeToken) return true;
        if (res && (res.ok || res.status === 404)) break; // (404: this file cannot be served that way — no point asking again)
      }
      refused = !res || (!res.ok && res.status !== 404);
      // (nothing of it is served: its file may have gone since this page read about it)
      if (res && res.status === 404 && !isTorrent) import("../gone.js").then((m) => m.askStillHere(player));
      if (!res || !res.ok) throw new Error("not ready");
      // The probe above was the claim; a PTS-honest copy playlist's clock
      // rides its response headers.
      const clock = clockFromHeaders(res);
      let startAt = 0;
      if (liveMode) {
        // The claim has retired the old job on the server: stop the old
        // stream asking for more (it would only collect errors) and let it
        // play out what it already holds until the hand-over point.
        try { if (player.hls) player.hls.stopLoad(); } catch {}
        const t0 = Date.now();
        while (
          !player.exited && token === probeToken && !video.paused && !video.seeking &&
          video.readyState >= 3 && player.effTime() < ss - 0.05 && Date.now() - t0 < 6000
        ) await new Promise((r) => setTimeout(r, 50));
        if (player.exited || token !== probeToken) return true;
        // late to the hand-over (a slow probe): begin that far into the new stream
        startAt = player.effTime() - ss;
        if (!(startAt > 0 && startAt < 30)) startAt = 0;
        player.holdNext = true;
      }
      startTranscode(ss, v, { claimed: true, clock, startAt });
      return true;
    } catch {
      if (player.exited || token !== probeToken) return true;
      if (fallbackToZero) {
        // (a library film well into it is not sent back to 0:00 because the
        // server did not answer: the viewer is told, and Try again is there)
        if (!isTorrent && target > 30) {
          player.busy(false);
          player.holdNext = false;
          player.showErrorCard("Can't reach Aurora. Try again from the same spot.", () => { startTranscodeAt(target, v, { fallbackToZero: true }); });
          return true;
        }
        startTranscode(0, v);
        // Refused for a quarter of a minute, and hls.js now asks by itself for minutes without a
        // word: the viewer is told. (The card goes by itself the moment the film plays.)
        if (!isTorrent && refused && player.waiting()) player.noStart();
        return true;
      }
      player.holdNext = false;
      player.busy(false);
      return false;
    } finally {
      if (token === probeToken) {
        player.probing = false;
        player.seekWait = null;
      }
    }
  };

  // Puts playback on the jit full-timeline stream at a content time: one complete playlist,
  // segments on demand, every later seek native. The video is copied, so only codecs this
  // device decodes qualify. false when jit cannot serve it and the caller keeps the offset
  // flow.
  //
  // A library title on hls.js asks for the MASTER playlist (see ladderOn), which can also carry
  // the full encode as top rung and the other audio tracks. `lad` says how it starts:
  //   { startH }  automatic, beginning on that height (a slow line)
  //   { pick }    pinned by the viewer: 0 = original, 720, 480
  //   { plain }   the single playlist, no ladder
  const ladderEligible = player.ladderEligible = () => canCap && !!item.id && (!nativeHlsOnly || ladderNative);
  let jitAsked = false; // the start has been through tryJitSwitch once
  const tryJitSwitch = player.tryJitSwitch = async (fromSec, lad = null) => {
    if (onAir()) return true; // nothing to switch while the TV plays (and nothing to fall back to)
    // What was asked ahead (prestart) is for the start. Any later switch — a
    // step down, a quality pick, another audio track — asks the server anew.
    const atStart = !jitAsked;
    jitAsked = true;
    const isHevc =
      (item.video && item.video.codec === "hevc") || item.videoCodecHint === "hevc";
    const undecodable = !isTorrent && !!item.video && videoNeedsTranscode() && !codecCopyable(item.video);
    // the top rung: the file's video, or the encode when that cannot play here
    const top = undecodable || player.copyRefused ? "h264" : "copy";
    let useLadder = ladderEligible() && !(lad && lad.plain);
    // a height the viewer pinned (0 = original), or null for automatic
    const startH = (lad && lad.startH) || 0;
    const always = !player.autoQuality && !startH && !(lad && lad.pick != null); // ("Best picture": theirs, for every film)
    const pinned = always ? 0 : lad && typeof lad.pick === "number" ? lad.pick : null;
    // native HLS does not adapt across codec families, and cannot be pinned
    if (useLadder && nativeHlsOnly && (top !== "copy" || isHevc || pinned != null || !player.autoQuality)) useLadder = false;
    // A copied HEVC top over H.264 rungs is a ladder of two codecs. hls.js
    // changes codec between levels where the browser's MediaSource can
    // (SourceBuffer.changeType); without it, the single stream as before.
    if (useLadder && top === "copy" && isHevc && !ladderMixedOk()) useLadder = false;
    if (!useLadder) {
      // the single jit playlist, exactly as before the ladder
      if (player.copyRefused) return false; // jit IS a copy stream — escalations are one-way
      if (player.audioIdx > 0) return false; // the single playlist carries the first audio track only
      if (player.capH) return false; // jit copies the file's own video — a capped stream can't be one
      if (pinned || startH) return false; // a lower quality needs the ladder (or the rebuild)
    }
    if (isTorrent) {
      // The probe normalizes ffprobe's "matroska,webm" to "mkv"; accept both.
      if (!/matroska|mkv/i.test(item.container || "")) return false;
      if (!codecCopyable(item.video || {})) return false;
    } else if (undecodable && !useLadder) {
      return false; // truly undecodable here — needs the real h264 encode
    }
    const jitUrl = jitUrlFor(item, { isTorrent, nativeHls: nativeHlsOnly, isHevc, top, useLadder, audioIdx: player.audioIdx });
    {
      // (asked ahead by prestart when this is the start; asked here otherwise.
      // A torrent's playlist is never kept: its answer depends on the swarm.)
      let r = isTorrent
        ? await fetch(jitUrl, { cache: "no-store" }).then(async (x) => ({ ok: x.ok, text: x.ok ? await x.text() : "" })).catch(() => ({ ok: false, text: "" }))
        : await preflight(jitUrl, { fresh: !atStart });
      // The server is busy (503 with Retry-After: no encoder free). At a start that is a wait,
      // not a reason to try the other ways in, which need the same encoder: ask again when told
      // to, a few times. A 503 without Retry-After is a file with no index: nothing to wait
      // for.
      for (let i = 0; atStart && !(lad && lad.noWait) && !isTorrent && !r.ok && r.status === 503 && r.retryAfter > 0 && i < BUSY_RETRIES; i++) {
        const wait = Math.min(BUSY_WAIT_MAX_S, Math.max(1, r.retryAfter));
        mark("busy-wait", { n: i + 1, s: wait });
        await new Promise((res) => setTimeout(res, wait * 1000));
        if (player.exited) return true;
        r = await preflight(jitUrl, { fresh: true });
      }
      if (!r.ok) {
        // no ladder for this file right now (no encoder free, no index): the
        // single playlist is still worth asking where it could play
        if (useLadder && !pinned && !startH) return tryJitSwitch(fromSec, { plain: true });
        return false;
      }
      // the pinned quality has to be one of the rungs offered
      if (useLadder && pinned && !r.text.includes(`v=h264-${pinned}`)) return false;
      // ...and the lighter rung a slow line asked for must be in it. A master without one
      // (encoders busy) is the same single stream again: the caller keeps what it has, instead
      // of restarting it every ten seconds.
      if (useLadder && startH && !r.text.includes(`v=h264-${startH}`)) return false;
      // (not where the second matters: a remote's, a watch party's)
      if (atStart && !remoteStart && !(player.inParty && player.inParty())) fromSec = easyStart(r.text, fromSec);
    }
    if (player.exited) return true; // switched-to-nothing: just don't start legacy
    mark("path", { path: useLadder ? "ladder" : "jit", from: fromSec || 0 });
    player.usingTranscode = true;
    player.jitMode = true;
    player.currentV = top === "h264" && useLadder ? "h264" : "copy";
    if (useLadder) player.capH = 0; // the ladder's levels are the quality now
    player.streamOffset = 0;
    player.clockBase = 0;
    player.windowStart = 0;
    // (refused later — see jitFallback: the file itself where it plays as it is,
    // else the offset stream this title took before the jit existed)
    player.jitFallback = {
      url: jitUrl,
      run: (at) => (fileDirectOk() ? backToFile(at) : startTranscodeAt(at, top === "h264" ? "h264" : "copy", { fallbackToZero: true, quiet: true, live: true })),
    };
    startHls(jitUrl, Math.max(0, fromSec || 0), useLadder ? { pick: pinned != null ? pinned : "auto", startH } : null);
    return true;
  };
  // Resume point: this exact file first, else the title's shared history. Baked into the
  // transcode's start for streams, a native seek for direct playback.
  const resumeAt = player.resumeAt = remoteStart && remoteStart.position > 0 ? Math.floor(remoteStart.position) : resumePoint(item, restart); // [phone-remote] a remote's position wins

  // What the probe found replaces the tag guess through the same fields library items carry, so
  // one set of rules decides for both. For torrents it is folded into
  // needsTranscode/transcodeV, which the torrent start below goes by.
  const applyProbe = player.applyProbe = (p) => {
    if (!p) return false;
    if (p.container) item.container = p.container;
    if (p.video) item.video = p.video;
    const a = (p.audioStreams || [])[0];
    if (a) item.audio = { codec: a.codec };
    // a choice of dubs: the settings menu lists them (one track = nothing to pick)
    if ((p.audioStreams || []).length > 1) item.audioTracks = p.audioStreams;
    return !!(p.video || a);
  };
  if (player.probeResult && isTorrent && applyProbe(player.probeResult)) {
    const needV = videoNeedsTranscode();
    const needA = audioNeedsRemux();
    item.needsTranscode = needV || needA;
    // Container-only problem with a decodable codec → COPY (repackage at
    // stream speed); the full encode only when the device truly can't decode.
    item.transcodeV = needV
      ? codecCopyable(item.video) ? "copy" : "h264"
      : needA ? "copy" : item.transcodeV;
  }

  player.begin = async () => {
    // The one time the viewer hears about the line: it changed what they
    // watch. Automatic only (Data saver is their own choice), once a session,
    // and not for a day after OK (net.js slowNoteDue).
    const tellSlowLine = () => {
      if (dataMode() !== "auto" || !slowNoteDue()) return;
      slowNoteShown();
      player.note("Your connection is slow, so the picture is lighter for now", { label: "OK", run: slowNoteDismissed });
    };
    // A slow line: try the capped stream first. The request below is the same
    // claim a seek makes; if the server can't do it (no ffmpeg, both encode
    // slots taken) the cap is dropped and the title plays the way it always did.
    let cappedStart = false;
    if (player.capH && ladderEligible() && !item._offline) {
      // The ladder first: the same stream, begun on the lighter level, and
      // free to climb when the line turns out better than it measured.
      const want = player.capH;
      let ok = false;
      try { ok = await tryJitSwitch(resumeAt, { startH: want }); } catch {}
      if (location.hash !== entryHash) return; // left while waiting
      if (ok && !player.exited) {
        mark("decision", { why: `slow line (${netTier()}) → ladder from ${want}p` });
        cappedStart = true;
        track("feat", { f: `quality_auto_${want}` });
        tellSlowLine();
      } else if (!ok) player.capH = want;
    }
    if (player.capH && !cappedStart) {
      const ss = Math.max(0, resumeAt - 2);
      // The server may take a few seconds to produce the first segment: given up
      // after 25 s (the server itself abandons a job that hasn't started in 20).
      const ctl = new AbortController();
      const giveUp = setTimeout(() => ctl.abort(), 25000);
      const capped = () => {
        mark("decision", { why: `slow line (${netTier()}) → ${player.capH}p` });
        cappedStart = true;
        track("feat", { f: `quality_auto_${player.capH}` });
        tellSlowLine();
      };
      // an iPhone: the whole film's playlist at that height (wholeAt)
      try { if (nativeWhole("h264") && await wholeAt(resumeAt, { ahead: true }) && !player.exited && location.hash === entryHash) capped(); } catch {}
      if (!cappedStart && !player.exited && location.hash === entryHash) try {
        const res = await fetch(`${transcodeUrl(ss, "h264")}&seek=1`, { cache: "no-store", signal: ctl.signal });
        if (location.hash !== entryHash) { clearTimeout(giveUp); return; }
        if (res.ok && !player.exited) {
          startTranscode(ss, "h264", { claimed: true });
          capped();
        }
      } catch {}
      clearTimeout(giveUp);
      if (location.hash !== entryHash) return; // left while waiting
      if (!cappedStart) player.capH = 0;
    }

    const usingRemux = audioNeedsRemux(); // library file with undecodable audio
    // The !isTorrent guards: torrents ALWAYS take their own branch below, also now that probe
    // data fills item.video/audio.
    if (cappedStart || player.exited) {
      // already playing the capped stream (or the player closed while asking)
    } else if (item._offline) {
      // The saved copy was made playable for this device (offline.js); play it.
      startDirect();
    } else if (!isTorrent && preparedFor(item, player.audioIdx)) {
      // Made overnight for a device like this one (preparedFor above): played as
      // the file — the decode-stall watchdog below still falls back to the live
      // conversion of the title's own file if this browser cannot after all.
      mark("decision", { why: `prepared overnight (${item.prepared.kind})` });
      item.videoUrl = item.prepared.url;
      startDirect();
    } else if (
      !isTorrent &&
      !nativeHlsOnly &&
      item.video && item.video.codec === "hevc" &&
      /mkv|matroska/i.test(item.container || "") &&
      codecCopyable(item.video)
    ) {
      mark("decision", { why: "hevc-in-mkv → copy first" });
      const jitOk = await tryJitSwitch(resumeAt);
      if (!jitOk) startTranscode(resumeAt, "copy");
    } else if (!isTorrent && videoNeedsTranscode()) {
      // A library file this device cannot play directly. When only the CONTAINER is the problem,
      // jit copies it onto the full timeline (fMP4 on an iPhone); the offset copy is the
      // fallback; what cannot be decoded gets the h264 encode.
      const copyOk = codecCopyable(item.video || {});
      const jitOk = copyOk ? await tryJitSwitch(resumeAt) : false;
      // About to encode live: is there a play-ready copy made at download time
      // (media/preconvert.js)? It starts at once and costs nothing. Anything but "ready" changes
      // nothing.
      let prepared = false;
      if (!jitOk && !copyOk) {
        try {
          const st = await api.offlineStatus(item.id, "1080");
          if (st && st.state === "ready" && st.url && !st.direct && !player.exited) {
            mark("decision", { why: "play-ready copy on the server" });
            item.videoUrl = st.url;
            prepared = true;
            startDirect();
          }
        } catch {}
      }
      // Still to be encoded live: as the top rung of a ladder when there can be
      // one (the whole film on one timeline, lighter rungs under it), else the
      // offset job as always.
      const ladOk = !jitOk && !prepared && !copyOk && ladderEligible() ? await tryJitSwitch(resumeAt) : false;
      const wholeOk = !jitOk && !prepared && !ladOk && !copyOk && nativeWhole("h264") ? await wholeAt(resumeAt, { ahead: true }) : false;
      if (!jitOk && !prepared && !ladOk && !wholeOk && !player.exited) startTranscode(resumeAt, copyOk ? "copy" : "h264");
    } else if (!isTorrent && usingRemux) {
      // Only the AUDIO cannot be decoded. Jit first (every seek native); a file without a usable
      // index (503) takes the offset copy, which also fixes the sound.
      const jitOk = await tryJitSwitch(resumeAt);
      if (!jitOk) {
        if (item.transcodeBase) startTranscode(resumeAt, "copy");
        else startHls(item.hlsUrl);
      }
    } else if (isTorrent && item.needsTranscode && item.transcodeBase) {
      // A torrent codec known not to decode here: resume at the saved position (prefetchRegion
      // warms the bytes), at 0 when the swarm cannot deliver in time. Jit first, for
      // probe-confirmed copy-safe MKVs only. A tick later, because it touches what is made
      // after this.
      const jitOk = await tryJitSwitch(resumeAt);
      if (jitOk && resumeAt > 0)
        // Deferred a tick: prefetchRegion is declared further down this
        // function (same reason the legacy branch defers).
        setTimeout(() => {
          if (!player.exited) player.prefetchRegion(resumeAt); // fire-and-forget warmup
        }, 0);
      if (!jitOk) {
        if (resumeAt > 0) {
          setTimeout(() => {
            if (player.exited) return;
            player.prefetchRegion(resumeAt); // fire-and-forget warmup
            startTranscodeAt(resumeAt, item.transcodeV, { fallbackToZero: true });
          }, 0);
        } else {
          startTranscode(0, item.transcodeV);
        }
      }
    } else if (!isTorrent && player.audioIdx === 0 && streamBeatsFile(item, nativeHlsOnly)) {
      // A long index on a thin line (streamBeatsFile): the stream, its video
      // untouched; the file itself if the stream cannot be had.
      mark("decision", { why: `index ${Math.round(item.index.bytes / 1e5) / 10} MB on ${lineKbps()} kbit/s → stream` });
      const jitOk = await tryJitSwitch(resumeAt, { plain: true });
      if (!jitOk) startDirect();
    } else if (!isTorrent && player.audioIdx === 0 && !player.capH && copyBeatsFile(item, nativeHlsOnly)) {
      // The film's own picture as the jit stream (copyBeatsFile): a deep buffer,
      // nothing encoded. The file itself when the server would rather not (no
      // index, busy): no waiting for it.
      mark("decision", { why: `line ${lineKbps() || "unknown"} kbit/s vs the film's busy stretches (~${Math.round((fileKbps || 0) * FILM_PEAK_RATIO)}) → its own picture as a stream` });
      const jitOk = await tryJitSwitch(resumeAt, { plain: true, noWait: true });
      if (jitOk) player.copyFirstUrl = stall.url;
      else startDirect();
    } else {
      startDirect();
    }
  };
};
