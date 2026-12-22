// The nav rail's drawing and slide (AuroraRailPanelView.kt), mounted twice by NavRail.tsx:
//   part="strip"  always mounted; owns the slide, driven by `open` / `closing`.
//   part="panel"  only while the rail is open; follows the same slide through `link`.
// The rail's key logic stays in NavRail.tsx.
import {codegenNativeComponent} from 'react-native';
import type {CodegenTypes as CT, HostComponent, ViewProps} from 'react-native';

export type SlideEndEvent = Readonly<{open: boolean}>;

export interface NativeProps extends ViewProps {
  // 'strip' | 'panel'. Fixed for the life of the view.
  part?: CT.WithDefault<string, 'strip'>;
  // The same string on the strip and the panel of one NavRail.
  link?: string;
  // strip: false → the slide is 0 at once.
  open?: CT.WithDefault<boolean, false>;
  // strip: true → the slide runs to 0, then onSlideEnd.
  closing?: CT.WithDefault<boolean, false>;
  // panel: a slow box, the hue loops are not started.
  lite?: CT.WithDefault<boolean, false>;
  onSlideEnd?: CT.DirectEventHandler<SlideEndEvent>;
}

export default codegenNativeComponent<NativeProps>('AuroraRailPanel') as HostComponent<NativeProps>;
