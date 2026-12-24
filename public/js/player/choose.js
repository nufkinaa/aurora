// "Subtitles and sound": one line for each language, the version of it that fits best, a tick
// on the one that is on. Under it another version in that language, if there is one, and "Not in time?".
// Beside it the sound.
import { el, icons } from "../ui.js";
import { pickOf, byLanguage } from "../lang.js";
import { AUDIO_FX_KEYS } from "../audiofx.js";
import { SUB_STYLE_CHOICES } from "../subStyle.js";
import { playerPrefs } from "../store.js";
import { rememberPick, audioTrackName } from "./picks.js";
import { styleNow } from "./cuelook.js";
import { choice, heading } from "./panels.js";

const VOICES = [["Normal", null, null], ["Clear voices", "dialogueBoost", "Speech stands out"], ["Quiet night", "nightMode", "Loud scenes are turned down"]];

export const addChoose = (player) => {
  const { item } = player;
  let timing = false; // "Not in time?" is unfolded
  let others = false; // so are the other languages
  let first = null; // the one that was on when the panel came up: a choice moves the tick, not the lines

  const pick = (i) => {
    const t = i >= 0 ? (item.subtitles || [])[i] : null;
    // A pick by hand is final: nothing switches it later. "Off" and a language of ours are
    // remembered for the next film; another language is for this one only.
    player.autoSubsApplied = true;
    player.subsPickedByHand = true;
    player.selectTrack(i);
    if (player.air) player.air.subtitle();
    const keep = i < 0 ? "off" : pickOf(t);
    if (keep) rememberPick("subPick", keep);
    player.paintPanel();
  };

  const small = (words, label, ui, run, off = false) =>
    el("button", { type: "button", "data-ui": ui, "data-key": label, class: "btn small focusable", "aria-label": label, disabled: off || null, onclick: run }, words);

  // (its own line, in sight: a poor translation is a reason to look for the next one as much as bad timing is)
  const another = (g) => {
    const n = g.at.indexOf(player.activeTrack);
    return g.at.length > 1 ? el("button", { type: "button", "data-ui": "player.subtitles.another", "data-key": "another", class: "panel-more focusable", onclick: () => pick(g.at[(n + 1) % g.at.length]) }, `Another version, ${n + 1} of ${g.at.length}`) : null;
  };

  const timingPart = () => {
    const at = player.activeTrack;
    const t = item.subtitles[at];
    const off = player.offsetFor(at);
    if (!timing) return el("button", { type: "button", "data-ui": "player.subtitles.timing", "data-key": "timing", class: "panel-more focusable", onclick: () => { timing = true; player.paintPanel(); } }, "Not in time?");
    const moved = t.timing && (t.timing.verdict === "moved" || t.timing.verdict === "parts");
    return el("div", { class: "panel-timing" },
      el("div", { class: "timing-row" },
        small("Earlier", "Subtitles earlier", "player.subtitles.nudge", () => player.nudgeSubs(-0.5)),
        el("span", { class: "timing-now", role: "status" }, off ? `${Math.abs(off).toFixed(1)} s ${off > 0 ? "later" : "earlier"}` : "As it came"),
        small("Later", "Subtitles later", "player.subtitles.nudge", () => player.nudgeSubs(0.5))), // data-ui
      player.timingSaid ? el("p", { class: "timing-said", role: "status" }, player.timingSaid.text)
        : item._local ? null
          : choice({ key: "match", words: player.resyncable(t) ? "Match them to the sound" : "Load them again", ui: "player.subtitles.resync", cls: "plain", run: () => player.resyncSubs() }),
      moved && !player.timingSaid ? choice({ key: "undo", words: "Back to how they came", ui: "player.subtitles.undo", cls: "plain", run: () => player.undoResync() }) : null);
  };

  const subtitles = () => {
    const tracks = item.subtitles || [];
    const groups = byLanguage(tracks);
    const on = player.activeTrack;
    // Yours first, in the order you asked for them; the rest behind one line.
    const mine = player.wantedSubs();
    if (first == null) first = on;
    const rank = (g) => { const i = mine.indexOf(g.code); return i >= 0 ? i : g.at.includes(first) ? 5 : g.ours ? 6 : 9; };
    groups.sort((a, b) => rank(a) - rank(b));
    const near = groups.length <= 4 ? groups : groups.filter((g) => rank(g) < 9);
    const far = groups.filter((g) => !near.includes(g));
    const lines = (list) => list.flatMap((g) => {
      const here = g.at.includes(on);
      return [
        choice({ key: g.name, words: g.name, small: tracks[here ? on : g.at[0]].ai ? "Translated by AI" : null, on: here, ui: "player.subtitles.pick", run: () => { if (!here) { timing = false; pick(g.at[0]); } } }),
        here ? another(g) : null,
        here ? timingPart() : null,
      ];
    });
    const sizes = SUB_STYLE_CHOICES.subSize;
    const size = sizes.indexOf(styleNow().subSize);
    return el("section", { "aria-label": "Subtitles" },
      heading("Subtitles"),
      el("div", { role: "group", "aria-label": "Subtitles" },
        choice({ key: "off", words: "Off", on: on < 0, ui: "player.subtitles.pick", run: () => { timing = false; pick(-1); } }),
        ...lines(near),
        far.length && !others ? choice({ key: "others", words: "Other languages", icon: icons.chevronDown, ui: "player.subtitles.others", run: () => { others = true; player.paintPanel(); } }) : null,
        ...(others ? lines(far) : [])),
      !tracks.length ? el("p", { class: "panel-said" }, "This one has no subtitles yet") : null,
      on >= 0 ? el("div", { class: "panel-row size" }, el("span", { class: "panel-label" }, "Size"),
        small("A", "Smaller subtitles", "player.subtitles.style", () => { player.setOption("subSize", sizes[size - 1]); player.paintPanel(); }, size <= 0),
        small("A", "Larger subtitles", "player.subtitles.style", () => { player.setOption("subSize", sizes[size + 1]); player.paintPanel(); }, size >= sizes.length - 1)) : null); // data-ui
  };

  const sound = () => {
    const tracks = item.audioTracks || [];
    const voices = !player.fx.blocked(); // (an iPhone, an iPad and Safari cannot)
    if (tracks.length < 2 && !voices) return null;
    const set = VOICES.map(([, key]) => key).filter((key) => key && playerPrefs.get(key, false) === true);
    const voice = set.includes("nightMode") ? "nightMode" : set[0] || null;
    return el("section", { "aria-label": "Sound" },
      heading("Sound"),
      tracks.length > 1 ? el("div", { role: "group", "aria-label": "Language" }, tracks.map((t, i) => {
        const id = t.index != null ? t.index : i;
        return choice({ key: `sound${id}`, words: audioTrackName(t, i), small: [t.original && !t.side ? "Original" : null, t.sound].filter(Boolean).join(" · ") || null, on: player.audioIdx === id, ui: "player.audio.pick", run: () => player.switchAudio(id) });
      })) : null,
      voices ? el("div", { class: "voices", role: "group", "aria-label": "Voices" }, VOICES.map(([words, key, note]) =>
        choice({
          key: words, words, small: note, on: voice === key,
          ui: key === "nightMode" ? "player.audio.night" : key ? "player.audio.dialogue" : "player.audio.normal", // data-ui
          run: () => {
            for (const k of AUDIO_FX_KEYS) if ((playerPrefs.get(k, false) === true) !== (k === key)) player.setOption(k, k === key);
            player.paintPanel();
          },
        }))) : null);
  };

  player.panels.sound = {
    label: "Subtitles and sound",
    start: () => { timing = false; others = false; if (player.activeTrack >= 0) first = player.activeTrack; },
    build: () => [subtitles(), sound()],
  };
};
