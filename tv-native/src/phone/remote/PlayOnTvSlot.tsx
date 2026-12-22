// "Play on TV" in the player, there only while a TV is on: what plays here goes on there.
import React from 'react';
import {activePlayer} from '../../remote/player';
import {PLAY_ON} from '../../remote/playOnWords';
import {useDevices} from './controller';
import {fromNow, sendToTv} from './playOnTv';

export default function PlayOnTvSlot({children}: {children: (onPress: () => void, label: string) => React.ReactNode}) {
  const tvs = useDevices().filter(d => d.caps?.playItem !== false);
  if (!tvs.length) return null;
  const onPress = () => {
    const p = activePlayer();
    const n = p?.now();
    if (!p || !n) return;
    const f = fromNow(n);
    sendToTv(tvs, f.item, {positionAt: () => p.position(), subLang: f.subLang, audioLang: f.audioLang, after: () => p.pause()});
  };
  return <>{children(onPress, tvs.length === 1 ? PLAY_ON.buttonFor(tvs[0].name) : PLAY_ON.button)}</>;
}
