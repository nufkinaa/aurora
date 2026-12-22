// The old poster and bar on the new ones (../ui/Card.tsx, ../ui/Track.tsx).
import React from 'react';
import {StyleProp, ViewStyle} from 'react-native';
import {HeroItem} from '../../api';
import Card from '../ui/Card';
import Track from '../ui/Track';

export {artSrc} from '../ui/Pic';
const nothing = () => {};
export const PosterCard = ({item, onPress = nothing, onLongPress, width = 120}: {item: HeroItem; onPress?: (i: HeroItem) => void; onLongPress?: (i: HeroItem) => void; width?: number; isNew?: boolean}) => (
  <Card item={item} width={width} onPress={onPress} onMenu={onLongPress} />
);
export const Bar = ({f, style}: {f: number; bead?: boolean; thin?: boolean; style?: StyleProp<ViewStyle>}) => <Track share={f} style={style} />;
