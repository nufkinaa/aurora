// Where things stand at the foot of the film, in dp from its lower edge (960 x 540, safe inset 48 / 27),
// and how each control says that it has the focus.
import {useCallback, useEffect} from 'react';
import theme from '../../theme';
import type {Session} from '../session';

const {spacing} = theme;

export const LINE = 6; // the light, and with the focus on it
export const LINE_ON = 8;
export const REACH = 30; // the height that takes the focus around it
const BUTTONS = 38;
const GAP = 12;

export const BAR_FOOT = spacing.pageY;
export const LINE_AT = BAR_FOOT + BUTTONS + GAP; // the foot of the line's reach
export const NAMES_AT = LINE_AT + REACH + 8;
const BAR_TOP = NAMES_AT + 52; // the sub line and the name over it
export const LOW = 40; // a button or a line of news with no bar under it
export const HIGH = BAR_TOP + 14;
export const NEWS_H = 60; // that button, and room above it
// a card at the foot, with its buttons
export const CARD_TOP = 176;

export const SHADE = 'linear-gradient(0deg, rgba(5,5,10,0.94) 0%, rgba(5,5,10,0.66) 48%, rgba(5,5,10,0) 100%)';

type Zone = NonNullable<Session['zone']>;
export const useZone = (p: Session, zone: Zone) => {
  useEffect(
    () => () => {
      if (p.zone === zone) p.zone = null;
    },
    [p, zone],
  );
  return useCallback(
    (on: boolean) => {
      if (on) p.zone = zone;
      else if (p.zone === zone) p.zone = null;
    },
    [p, zone],
  );
};
