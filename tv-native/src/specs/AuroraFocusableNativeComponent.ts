// The TV's Focusable (AuroraFocusableView.kt): ring, scale, lift, press and focus in one view.
// Colours are ColorValue and the ring's shadow arrives parsed by RN's processBoxShadow, so native
// has no style parser of its own.
import {codegenNativeCommands, codegenNativeComponent} from 'react-native';
import type {CodegenTypes as CT, ColorValue, HostComponent, ViewProps} from 'react-native';
import type * as React from 'react';

export type FocusChangeEvent = Readonly<{focused: boolean; edgeLeft: boolean; edgeRight: boolean}>;
export type PressEvent = Readonly<{}>;

export interface NativeProps extends ViewProps {
  // 'white' | 'violet' | 'none'
  ringKind?: CT.WithDefault<string, 'white'>;
  ringWidth?: CT.WithDefault<CT.Double, 3>;
  ringColor?: ColorValue;
  ringRadius?: CT.WithDefault<CT.Double, 12>;
  // The ring's drop shadow.
  shadowOffsetX?: CT.WithDefault<CT.Double, 0>;
  shadowOffsetY?: CT.WithDefault<CT.Double, 10>;
  shadowBlur?: CT.WithDefault<CT.Double, 24>;
  shadowSpread?: CT.WithDefault<CT.Double, 0>;
  shadowColor?: ColorValue;
  // A 3dp gap and a 4dp ring outside the box, for elements that are white themselves.
  light?: CT.WithDefault<boolean, false>;
  lightRingColor?: ColorValue;
  lightGapColor?: ColorValue;
  // Whether there is a handler (event props do not reach native): a long press only arms its timer,
  // and a press only plays the key sound, when there is one.
  hasPress?: CT.WithDefault<boolean, true>;
  hasLongPress?: CT.WithDefault<boolean, false>;
  // Wash whose opacity rides the ring value, drawn under the children.
  highlightColor?: ColorValue;
  scaleTo?: CT.WithDefault<CT.Double, 1.055>;
  noScale?: CT.WithDefault<boolean, false>;
  lift?: CT.WithDefault<CT.Double, 0>;
  edgeLeft?: CT.WithDefault<boolean, false>;
  edgeRight?: CT.WithDefault<boolean, false>;
  // nextFocusLeft = self.
  holdLeft?: CT.WithDefault<boolean, false>;
  // focusable=false + descendants blocked.
  focusDisabled?: CT.WithDefault<boolean, false>;
  // hasTVPreferredFocus, disarmed natively after 600 ms or the first focus.
  preferredFocus?: CT.WithDefault<boolean, false>;
  onFocusChange?: CT.DirectEventHandler<FocusChangeEvent>;
  onPress?: CT.DirectEventHandler<PressEvent>;
  onLongPress?: CT.DirectEventHandler<PressEvent>;
}

type ComponentType = HostComponent<NativeProps>;

interface NativeCommands {
  requestTVFocus: (viewRef: React.ElementRef<ComponentType>) => void;
}

export const Commands: NativeCommands = codegenNativeCommands<NativeCommands>({
  supportedCommands: ['requestTVFocus'],
});

export default codegenNativeComponent<NativeProps>('AuroraFocusable') as ComponentType;
