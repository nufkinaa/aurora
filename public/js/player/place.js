// The person's place in the film: where it starts, what is saved while it plays, and what is
// told to the server about it.
import { api } from "../api.js";
import { state, progressFor, titleProgressFor } from "../state.js";
import { reportActivity } from "../ws.js";
import { createWatchClock } from "../watchclock.js";
import * as offline from "../offline.js";
import { saveLocalPosition } from "../localplay.js";
import { stepBack } from "./start.js";

export const addPlace = (player) => {
  const { restart, item, isTorrent, video, onAir, stall, remoteStart, resumeAt, activityLabel,
    autoTrackIndex, selectTrack, applyOffsetAll, totalDuration, effTime, updateScrubber,
    paintScrubMarks } = player;
  // ---------- progress persistence ----------
  // For torrent streams, send a trimmed play-item so Continue Watching can
  // render and resume it (torrent ids aren't in the server's library scanner).
  const streamMeta = player.streamMeta = () => {
    if (!isTorrent) return undefined;
    return {
      id: item.id,
      type: item.type,
      title: item.title,
      year: item.year,
      cover: item.cover,
      backdrop: item.backdrop,
      imdbId: item.imdbId,
      infoHash: item.infoHash,
      season: item.season,
      episode: item.episode,
      videoUrl: item.videoUrl,
      downloadUrl: item.downloadUrl,
      transcodeBase: item.transcodeBase,
      transcodeV: item.transcodeV,
      needsTranscode: item.needsTranscode,
      quality: item.quality,
      duration: item.duration,
      _isTorrent: true,
      returnHash: item.returnHash,
    };
  };

  // Nothing is saved until playback has MOVED from where it landed: opening a title and leaving
  // at once would walk its resume point back every time.
  let landedPos = null;
  let movedSinceLanding = false;
  video.addEventListener("timeupdate", () => {
    if (movedSinceLanding || video.seeking || !(video.readyState >= 1)) return;
    const t = effTime();
    if (landedPos == null) landedPos = t;
    else if (Math.abs(t - landedPos) > 2) movedSinceLanding = true;
  });
  let progressRetry = null; // (a refused save's one retry, below)
  let savedAt = null; // the place last sent
  const saveProgress = player.saveProgress = () => {
    if (!movedSinceLanding) return;
    // A file from this device: where it was left, kept on this device only.
    if (item._local) {
      const d = totalDuration();
      if (!d) return;
      const pos = effTime();
      saveLocalPosition(item.localKey, pos, d);
      state.progress[item.id] = { position: Math.floor(pos), duration: Math.floor(d), finished: pos / d > 0.95, updatedAt: Date.now() };
      return;
    }
    // Never write over a history we could not read (see where it is read).
    if (player.progressReadFailed) return;
    const d = totalDuration();
    // A saved copy played with no server from a cold start: the app may not
    // know the profile — the copy does (offline.js), and its minutes are
    // queued for that person instead of lost.
    if (!state.profile && item._offline && item.profileId && d) {
      const pos = effTime();
      state.progress[item.id] = { position: Math.floor(pos), duration: Math.floor(d), finished: pos / d > 0.95, updatedAt: Date.now() };
      offline.queueProgress(item.profileId, item.id, pos, d);
      return;
    }
    if (!state.profile || !d) return;
    // While a rebuilt stream is coming back the clock reads 0: saving now would move the resume
    // point there. The last good save stands until the picture is back.
    if (stall.hold && stall.hold.gen === player.hlsGen && (video.currentTime || 0) < stall.hold.pos - 2) return;
    // Save the EFFECTIVE content time (transcode offset + clock) so resume lands
    // where the viewer actually stopped, not where the transcode session began. A stream being
    // opened again after an error has no clock yet: where the film was last seen moving.
    const pos = video.readyState < 1 && (player.errorPausedAt || !player.usingTranscode) ? player.backTo() : effTime();
    savedAt = pos;
    // (left, and only now written down: a saved episode that is over may want the next one)
    const written = () => { if (player.exited) offline.smartNext.check().catch(() => {}); };
    api
      .saveProgress(state.profile.id, item.id, pos, d, streamMeta())
      .then(() => {
        player.going();
        // a good save also refreshes the local view, so the Saved screen and
        // resume points don't lag while the server is reachable
        state.progress[item.id] = { position: Math.floor(pos), duration: Math.floor(d), finished: d > 0 && pos / d > 0.95, updatedAt: Date.now() };
        written();
      })
      .catch(() => {
        // offline: keep it here, flushed when the server is back (main.js)
        state.progress[item.id] = { position: Math.floor(pos), duration: Math.floor(d), finished: d > 0 && pos / d > 0.95, updatedAt: Date.now() };
        const queued = offline.queueProgress(state.profile.id, item.id, pos, d);
        Promise.resolve(queued).then(written).catch(() => {});
        // ...and a save the SERVER refused while the line is up (a restart behind the proxy)
        // goes again a few seconds later, once. Its time rides with it, so a later save from
        // elsewhere still wins.
        if (navigator.onLine !== false && !progressRetry) {
          progressRetry = setTimeout(() => {
            progressRetry = null;
            Promise.resolve(queued).then(() => offline.flushProgress()).catch(() => {});
          }, 5000);
        }
      });
  };

  // ---------- video events ----------
  video.addEventListener("loadedmetadata", () => {
    // Fires on every (re)load — including transcode restarts that change
    // streamOffset (far seek / resume). Re-anchor all subtitle cues to the
    // new clock, or subs go out of sync the moment a seek restarts the stream.
    applyOffsetAll();
    paintScrubMarks();
    // The new stream's clock is valid from here, so the held seek target can
    // hand the scrubber back to it without the bar ever stepping backwards.
    player.seekPreview = null;
    const prog = progressFor(item.id) || titleProgressFor(item);
    // Transcoded streams resume through their start offset; direct playback seeks natively
    // here. A re-pointed stream (repoint) and AirPlay's come back where they were: no resume
    // point, no card.
    if (player.quietLoad || onAir()) {
      // nothing to resume
    } else if (!player.usingTranscode && !restart && remoteStart && remoteStart.position > 0) {
      // opened by a remote (Continue on this phone, Play on this
      // computer): the second it was at wins over this profile's saved spot
      video.currentTime = resumeAt;
    } else if (
      !player.usingTranscode &&
      !restart &&
      prog &&
      !prog.finished &&
      prog.position > 10 &&
      prog.position < totalDuration() - 20
    ) {
      // the same step back as resumeAt on the repackaged path
      const at = stepBack(prog);
      if (at > 0) {
        video.currentTime = at;
        if (!player.inParty()) player.resumed(at); // (in a party it stands where the others are)
      }
    } else if (player.usingTranscode && resumeAt > 0) {
      if (!player.inParty()) player.resumed(resumeAt);
    }
    // Put the chosen subtitle track back: a restart re-attaches the media element, which
    // disables every text track. selectTrack also anchors the cues to the new streamOffset.
    // Subtitles turned off stay off: only the FIRST load picks by itself.
    if (player.activeTrack >= 0) {
      selectTrack(player.activeTrack);
    } else if (!player.autoSubsApplied && (item.subtitles || []).length > 0) {
      player.autoSubsApplied = true;
      const auto = autoTrackIndex(0);
      if (auto >= 0) selectTrack(auto);
    }
    updateScrubber();
  });

  // Real watch time (docs/watch-time.md): the clock adds only what PLAYED, each report carries
  // it, and the server credits no more than that.
  const watchClock = createWatchClock();
  const reallyPlaying = () => !video.paused && !video.seeking && !video.ended && video.readyState >= 3;
  const playState = () => (video.ended ? "ended" : video.paused ? "paused" : reallyPlaying() ? "playing" : "buffering");
  video.addEventListener("timeupdate", () => watchClock.tick(effTime(), { playing: reallyPlaying(), rate: video.playbackRate || 1 }));
  video.addEventListener("seeking", () => watchClock.reset());
  const report = player.report = () => {
    if (item._local || player.exited) return;
    watchClock.tick(effTime(), { playing: reallyPlaying(), rate: video.playbackRate || 1 });
    // Keep the admin panel's live view honest: position/duration ride along,
    // paused or not (a paused player still holds the title open) — and what
    // played since the last report, which is all that counts as watch time.
    reportActivity("Watching", activityLabel, {
      position: effTime() || 0,
      duration: totalDuration() || 0,
      played: watchClock.take(),
      state: playState(),
      rate: video.playbackRate || 1,
      visible: document.visibilityState !== "hidden",
      // What THIS device's element believes, against the total we compute: on an iPhone the
      // native fullscreen player shows the element's value.
      streamDuration: isFinite(video.duration)
        ? Math.round(video.duration)
        : null,
      streamReady: video.readyState,
    });
  };
  // a pause, a resume, the page hidden: said now (the admin's playing/paused,
  // and the last seconds played before a tab goes to sleep), at most once a second
  let reportedAt = 0;
  const reportSoon = () => { if (performance.now() - reportedAt > 1000) { reportedAt = performance.now(); report(); } };
  for (const ev of ["pause", "playing", "ended"]) video.addEventListener(ev, reportSoon);
  // (and the place, when the film went on since it was last kept: a phone may never bring the page back.
  // A film that only stood still here may have been watched to its end on the TV meanwhile.)
  const onHidden = player.onHidden = () => {
    if (document.visibilityState !== "hidden") return;
    report();
    if (savedAt == null || Math.abs(effTime() - savedAt) > 1) saveProgress();
  };
  document.addEventListener("visibilitychange", onHidden);
  player.saveTimer = setInterval(() => {
    if (!video.paused) saveProgress();
    reportedAt = performance.now();
    report();
  }, 5000);
};
