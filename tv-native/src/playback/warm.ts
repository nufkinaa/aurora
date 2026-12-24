// The rest of the player, evaluated before the first film. An import is evaluated where it is first used,
// so with only the screen itself ready (navigation.tsx) the first film of a run still evaluated forty of
// the player's files between the press on Play and its picture.
import {PHONE} from './session';

export const warmPlayer = () => {
  require('./recovery');
  require('./scrubAccel');
  require('./scrubPreview');
  require('./subTracks');
  require('./subDelay');
  require('./cues');
  require('./clock');
  require('./lineRoom');
  require('./ahead');
  require('./keyframes');
  require('./way');
  require('./liveValue');
  require('./parts/load');
  require('./parts/arm');
  require('./parts/source');
  require('./parts/keys');
  require('./parts/pictures');
  require('./parts/remote');
  require('../audioFx');
  require('../avCaps');
  require('../partySync');
  require('../playerOptions');
  require('../playerRules');
  require('../remote/player');
  require('../startline');
  require('../watchClock');
  if (PHONE) return;
  require('./face/Face');
  require('./face/over');
};
