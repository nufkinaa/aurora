// Playing straight from a torrent: how far the download is, said while the film waits for it.
import { fmtClock } from "../ui.js";
import { api } from "../api.js";
import { state } from "../state.js";
import { reportActivity } from "../ws.js";
import { deadSource } from "../playstart.js";

export const addTorrent = (player) => {
  const { goPlay, item, isTorrent, isEpisode, t0, mark, video, torrentStatus } = player;
  const activityLabel = player.activityLabel = isEpisode
    ? `${item.showTitle} S${item.season}E${item.episode}`
    : item.title;
  // (a file from this device is nobody's business on the server's live view)
  if (!item._local) reportActivity("Watching", activityLabel);

  // ---------- playback state ----------
  player.activeTrack = -1;
  // Whether the automatic "subtitles on by default" pick has already happened.
  // It must run once per title, not on every media (re)load, or a viewer who
  // turned subtitles off would have them switched back on by the next seek.
  player.autoSubsApplied = false;
  // A track chosen in the menu in this session: from then on nothing switches
  // tracks by itself (not even to a newly ★ one — subtitle_sync below).
  player.subsPickedByHand = false;
  player.saveTimer = null;
  player.upNextShown = false;
  player.torrentPoll = null;
  // Fraction of the FILE the server has (1 for library files on disk; for
  // torrents, the swarm download progress) — drives the "% loaded" label.
  player.serverLoaded = isTorrent ? null : 1;
  player.statusPoll = null;
  // Torrent buffering overlay controls — reused for the initial buffer AND any
  // mid-playback re-buffer, so peers/speed are always shown while waiting.
  player.startTorrentOverlay = () => {};
  player.stopTorrentOverlay = () => {};

  // ---------- torrent buffering feedback ----------
  const fmtSpeed = (bytesPerSec) => {
    if (!bytesPerSec) return "";
    const mb = bytesPerSec / 1024 / 1024;
    return mb >= 1
      ? `${mb.toFixed(1)} MB/s`
      : `${Math.round(bytesPerSec / 1024)} KB/s`;
  };

  if (isTorrent && item.infoHash) {
    const sub = torrentStatus.querySelector(".torrent-status-sub");
    const titleEl = torrentStatus.querySelector(".torrent-status-title");
    let everPlayed = false;
    let lastPolledTime = 0; // to detect real progress between polls
    // mini-pill ETA accounting (see the mini block below)
    let seekEtaAnchor = 0;
    let seekBytesSince = 0;
    let seekLastTick = 0;
    let readySecLast = 0;

    const refresh = async () => {
      if (player.exited) return;
      // Enough is decoded to play: this overlay must go, also when the film waits for the
      // VIEWER (autoplay blocked), or it covers the play button. But while a far seek holds the
      // picture it is the only thing telling the viewer anything, so then it stays.
      if (!player.seekWait) {
        if (video.readyState >= 3) {
          player.stopTorrentOverlay();
          return;
        }
        // …and if the picture is demonstrably MOVING, believe that over
        // readyState: it can under-report mid-rebuffer, which left this overlay
        // covering a film that was actually playing.
        if (!video.paused && video.currentTime > lastPolledTime + 0.2) {
          lastPolledTime = video.currentTime;
          player.stopTorrentOverlay();
          return;
        }
      }
      lastPolledTime = video.currentTime;
      torrentStatus.classList.remove("hidden");
      try {
        const st = await api.torrentStatus(item.infoHash);
        player.serverLoaded = st.progress || 0;
        // Nobody is sharing this source: the next one from the sources list,
        // by itself (playstart.js deadSource) — instead of a minute and a half
        // of "Connecting to peers…" for a source that was never going to play.
        if (!everPlayed && !player.seekWait && Array.isArray(item._alts) && item._alts.length && deadSource({ elapsedMs: performance.now() - t0, peers: st.peers, progress: st.progress, everPlayed })) {
          const [next, ...rest] = item._alts;
          if (next && next.id && next.id !== item.id) {
            next._alts = rest;
            mark("source-fallback", { from: String(item.infoHash || "").slice(0, 8), peers: st.peers || 0 });
            try { fetch(`/api/torrents/perf-mark/${item.infoHash}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "source_fallback", ms: Math.round(performance.now() - t0), to: next.infoHash }) }).catch(() => {}); } catch {}
            player.note("That copy isn't available right now. Trying another one");
            state.pendingItems[next.id] = next;
            goPlay(`#/play/${next.id}`);
            return;
          }
        }
        // Seconds of video actually ready to play — what the user cares about,
        // not the scattered whole-torrent download %.
        const readySec = video.buffered.length
          ? Math.max(
              0,
              Math.round(
                video.buffered.end(video.buffered.length - 1) -
                  video.currentTime,
              ),
            )
          : 0;
        // A far seek on a cold source can take a minute or more: say so, and for how long
        // already.
        const waiting = player.seekWait
          ? ` · skipping to ${fmtClock(player.seekWait.target)} (${fmtClock(Math.round((Date.now() - player.seekWait.at) / 1000))})`
          : "";
        titleEl.textContent = player.seekWait ? "Getting that part" : everPlayed ? "Loading" : "Getting it ready";
        readySecLast = readySec;
        sub.textContent = [st.downloadSpeed > 30000 ? fmtSpeed(st.downloadSpeed) : "", readySec > 0 ? `${readySec} s ready` : ""].filter(Boolean).join(" · ") + waiting;
        // Once the picture has shown, a small pill above the controls instead of the full
        // overlay: destination, speed, and a rough countdown (the download rate against ~24 MB
        // for the target region).
        torrentStatus.classList.toggle("mini", everPlayed);
        if (everPlayed) {
          const speed = st.downloadSpeed || 0;
          const now = Date.now();
          if (player.seekWait) {
            if (seekEtaAnchor !== player.seekWait.at) {
              seekEtaAnchor = player.seekWait.at;
              seekBytesSince = 0;
              seekLastTick = now;
            }
            seekBytesSince += speed * Math.max(0, (now - seekLastTick) / 1000);
            seekLastTick = now;
            const NEED = 24 * 1024 * 1024;
            const remaining = NEED - seekBytesSince;
            const eta =
              remaining <= 0 || !speed
                ? null
                : Math.min(120, Math.max(2, Math.round(remaining / speed)));
            const elapsed = Math.round((now - player.seekWait.at) / 1000);
            // The budget is spent and nothing landed (the bytes may be the wrong pieces): show
            // the elapsed wait instead of "starting…".
            const tail =
              eta ? ` · ~${eta}s`
              : elapsed <= 8 ? " · starting"
              : ` · still getting it (${elapsed}s)`;
            sub.textContent =
              `→ ${fmtClock(player.seekWait.target)} · ${speed > 30000 ? fmtSpeed(speed) : "…"}` + tail;
          } else {
            sub.textContent =
              (speed > 30000 ? `${fmtSpeed(speed)} · ` : "") +
              (readySecLast > 0 ? `${readySecLast}s ready` : "loading");
          }
        }
      } catch {}
    };

    player.startTorrentOverlay = () => {
      if (player.exited || player.torrentPoll) return;
      torrentStatus.classList.remove("hidden");
      refresh();
      player.torrentPoll = setInterval(refresh, 1000);
    };
    player.stopTorrentOverlay = () => {
      everPlayed = true;
      torrentStatus.classList.add("hidden");
      if (player.torrentPoll) {
        clearInterval(player.torrentPoll);
        player.torrentPoll = null;
      }
    };

    player.startTorrentOverlay(); // initial buffer

    // Keep the "% loaded" label fresh the whole session, not only while the
    // buffering overlay happens to be polling. Doubles as a torrent touch.
    player.statusPoll = setInterval(async () => {
      if (player.exited || document.hidden) return;
      try {
        const st = await api.torrentStatus(item.infoHash);
        player.serverLoaded = st.progress || 0;
      } catch {}
    }, 5000);

    // Give up gracefully if nothing ever plays within 60s — but never blame the
    // swarm when the browser is the one refusing to start playback.
    setTimeout(() => {
      if (!player.exited && !everPlayed && !player.playBlocked && video.currentTime === 0) {
        titleEl.textContent = "Still trying";
        sub.textContent = "Another version may start faster";
      }
    }, 60000);
  }
};
