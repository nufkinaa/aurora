// The place of a card that is on its way: its shape, still. (A shimmer over a whole grid costs a frame
// on a TV box, and what it says is in the shape.)
import React from 'react';
import {View} from 'react-native';
import theme from '../theme';
import {CARD_H, CARD_W} from './Card';

export default function Skeleton({width = CARD_W, height = CARD_H, round = theme.radius.m}: {width?: number; height?: number; round?: number}) {
  return <View style={{width, height, borderRadius: round, backgroundColor: 'rgba(226,222,255,0.055)'}} />;
}
