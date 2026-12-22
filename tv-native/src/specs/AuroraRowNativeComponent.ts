// The shelf's sliding track (AuroraRowView.kt). Its children are the card slots; when focus moves
// onto a descendant the view springs its own translationX to `-max(0, min(index - lead, most)) * step` in the
// same call, so the slide never waits for JS. Geometry arrives as props (Row.tsx).
import {codegenNativeComponent} from 'react-native';
import type {CodegenTypes as CT, HostComponent, ViewProps} from 'react-native';

interface NativeProps extends ViewProps {
  // One card plus the gap after it, dp.
  step?: CT.WithDefault<CT.Double, 0>;
  // Cards left of the focused one once sliding.
  lead?: CT.WithDefault<CT.Int32, 1>;
  // Where card 0's slot starts inside the track, dp.
  contentLeft?: CT.WithDefault<CT.Double, 0>;
  // items.length: the focused index is clamped to it (0 = unknown).
  count?: CT.WithDefault<CT.Int32, 0>;
  // It slides no further than this many cards: the last one then stands at the right (rowWindow.ts).
  most?: CT.WithDefault<CT.Int32, 2147483647>;
}

export default codegenNativeComponent<NativeProps>('AuroraRow') as HostComponent<NativeProps>;
