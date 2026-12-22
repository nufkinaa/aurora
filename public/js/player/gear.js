// The gear: how good the picture is, how fast it goes, the small window, watching together, and
// what to do when something is wrong with this one.
import { el, icons, fmtClock } from "../ui.js";
import { track } from "../usage.js";
import { dataMode, setDataMode } from "../net.js";
import { canOfferReplace, openReplaceSheet, WRONG } from "../replaceCopy.js";
import { reportContext, showReportSheet } from "../report.js";
import { api } from "../api.js";
import { state } from "../state.js";
import { saveButton } from "../offlineButtons.js";
import { choice, heading, oneOf } from "./panels.js";

const SPEEDS = [[0.75, "0.75"], [1, "Normal"], [1.25, "1.25"], [1.5, "1.5"], [2, "2"]];
const QUALITY = [["auto", "Automatic"], ["best", "Best"], ["less", "Less data"]];

export const addGear = (player) => {
  const { item, isTorrent, isEpisode, video } = player;
  let wrong = false;
  let letGo = null; // the download line follows its download while it is seen

  // Three words for what the engine has in numbers: the levels of a stream that changes by
  // itself, or the file and its two lighter versions.
  const heights = () => (player.ladderOn ? player.ladderLevels().map((l) => l.h) : [0, 720, 480]);
  const quality = () => {
    const now = player.ladderOn ? player.ladderPick : player.autoQuality ? "auto" : player.capH;
    return now === "auto" ? "auto" : now === 0 ? "best" : "less";
  };
  // Best is for every film on this device from then on, until it is taken back (Settings, "Internet
  // use", says the same); less data is for this film.
  const setQuality = player.setQuality = (q) => {
    if (q === quality() || player.seekLocked()) return;
    if (q === "auto") {
      if (dataMode() === "full") setDataMode("auto");
      if (player.ladderOn) player.switchQuality("auto");
      else {
        if (player.capH) player.switchQuality(0);
        player.autoQuality = player.canCap;
      }
    } else if (q === "best") {
      if (dataMode() === "auto") {
        setDataMode("full");
        player.note("Best from now on, on this device");
      }
      if (player.ladderOn || player.capH) player.switchQuality(0);
      player.autoQuality = false;
    } else {
      const own = item.height || 1080;
      const lighter = heights().filter((h) => h && h < own).sort((a, b) => b - a);
      player.switchQuality(lighter[0] || 480);
    }
    player.paintPanel();
  };

  const act = (run) => () => { player.closePanel(); run(); };
  const name = isEpisode ? `${item.showTitle} · S${item.season} E${item.episode}` : item.title;

  // (all that has to be said is known: one press sends it)
  const wrongPlace = async () => {
    const at = player.activeIntro();
    try {
      await api.report(`Skip intro is at the wrong place: ${name}${at ? ` (${fmtClock(at.start)} to ${fmtClock(at.end)})` : ""}`, await reportContext(), state.profile ? state.profile.name : null);
      player.note("Sent. Thank you");
    } catch { player.note("That didn't work. Try again"); }
  };
  // The versions of a title stand on its own page: the film is left for it.
  const versionsAt = item._local || item._offline ? null
    : isEpisode ? `#/show/${encodeURIComponent(item.showId)}?s=${item.season}&e=${item.episode}&versions=1`
      : !isTorrent && item.id ? `#/movie/${encodeURIComponent(item.id)}?versions=1` : null;
  player.toVersions = () => player.goPage(versionsAt, isEpisode ? [item.showId, item.imdbId] : [item.id, item.imdbId, ...(item.versions || []).map((v) => v.id)]);

  // What is wrong, said once: a better one is looked for at that press.
  const wrongLines = () => [
    heading("What is wrong?"),
    ...(!isTorrent && !item._offline && item.id && canOfferReplace()
      ? WRONG.map((w) => choice({ words: w.label, cls: "plain", ui: "player.replace", run: act(() => openReplaceSheet({ libraryId: item.id, title: name, onAll: player.toVersions, why: w.id })) })) : []),
    player.activeIntro && player.activeIntro()
      ? choice({ words: "Skip intro is at the wrong place", cls: "plain", ui: "player.report", run: act(wrongPlace) }) : null,
    choice({ words: "Something else", cls: "plain", ui: "player.report", run: act(() => showReportSheet({ hint: "from the player" })) }),
  ];

  // One of the library's, onto this device. Here already or on its way: its small menu.
  const download = () => {
    if (isTorrent || item._local || item._offline || !item.id || !state.profile) return null;
    return saveButton(item, { variant: "menu", ui: "player.offline", onLeave: (off) => { letGo = off; }, onPress: (st) => { if (!st) player.closePanel(); } }); // (its data-ui)
  };
  const drop = () => { if (letGo) letGo(); letGo = null; };

  player.panels.gear = {
    label: "Settings",
    start: () => { wrong = false; },
    closed: drop,
    build: () => {
      drop();
      if (wrong) return wrongLines();
      const lines = [
        player.pipOk() ? choice({ words: "Small window", small: matchMedia("(hover: hover)").matches ? "Over your other windows" : "Over your other apps", icon: icons.pip, ui: "player.pip", run: act(() => player.togglePip()) }) : null,
        player.airInGear() ? choice({ words: "AirPlay", icon: icons.airplay, ui: "player.airplay", run: act(() => player.air.pick()) }) : null,
        player.skipsShow() ? choice({ words: "Skips the intros of this show", on: true, ui: "player.skipintro.always", run: () => { player.skipShow(false); player.paintPanel(); } }) : null,
        versionsAt && canOfferReplace() && !player.inParty() ? choice({ words: "Other versions", icon: icons.versions, ui: "player.versions", run: act(player.toVersions) }) : null,
        item._local || item._offline ? null : choice({ words: "Watch together", small: player.inParty() ? "You are watching together" : null, icon: icons.people, ui: "player.party", run: () => player.openPanel("together") }),
        download(),
        item._local ? null : choice({ words: "Something wrong with this one?", icon: icons.warn, ui: "player.wrong", run: () => { wrong = true; player.paintPanel(); } }),
      ].filter(Boolean);
      return [
        player.canCap ? oneOf("Quality", QUALITY, quality(), setQuality, "player.quality.pick") : null, // data-ui
        oneOf("Speed", SPEEDS, video.playbackRate, (s) => { video.playbackRate = s; track("feat", { f: "speed" }); player.paintPanel(); }, "player.speed.pick"), // data-ui
        lines.length ? el("hr") : null,
        ...lines,
      ];
    },
  };
};
