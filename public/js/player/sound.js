// Clear voices, Quiet night, and the look of subtitles: the person's own, on every device.
import { setPersonPref } from "../state.js";
import { audioFxFor } from "../audiofx.js";
import { playerPrefs } from "../store.js";
import { applyCueStyle } from "./cuelook.js";

export const addSound = (player) => {
  const { video, placeAllCues } = player;
  // Night mode, dialogue boost and the look of subtitles. They belong to the PERSON (state.js
  // setPersonPref, synced to every device); audiofx.js has the sound, subStyle.js the look.
  const fx = player.fx = audioFxFor(video);
  video.auroraFx = fx; // (for the browser tests: the graph and its live values)
  const fxNow = () => ({ nightMode: playerPrefs.get("nightMode", false) === true, dialogueBoost: playerPrefs.get("dialogueBoost", false) === true });
  fx.apply(fxNow());
  player.setOption = (key, value) => {
    playerPrefs.set(key, value);
    setPersonPref(key, value); // the profile carries it to every device
    applyPlayerOptions();
  };
  // a change from here, from Settings, or from another device (state.js
  // sends "aurora:player-options" after laying a profile's choices down)
  const applyPlayerOptions = player.applyPlayerOptions = () => {
    fx.apply(fxNow());
    applyCueStyle();
    placeAllCues();
  };
  window.addEventListener("aurora:player-options", applyPlayerOptions);
};
