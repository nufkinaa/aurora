// How the film sounds, one of three, as the player's panels offer it (the TV's and the phone's).
import {Sound, soundPrefs} from '../audioFx';
import type {Session} from './session';

export const SOUNDS: {id: Sound; uiId: string; words: string; sub: string | null}[] = [
  {id: 'normal', uiId: 'player.audio.normal', words: 'Normal', sub: null},
  {id: 'voices', uiId: 'player.audio.dialogue', words: 'Clear voices', sub: 'Speech stands out'},
  {id: 'night', uiId: 'player.audio.night', words: 'Quiet night', sub: 'Loud scenes are turned down'},
];
export const setSound = (p: Session, id: Sound) => {
  const {nightMode, dialogueBoost} = soundPrefs(id);
  p.setPref('nightMode', nightMode);
  p.setPref('dialogueBoost', dialogueBoost);
};
