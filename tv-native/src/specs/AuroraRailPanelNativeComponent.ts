// The nav rail's drawing and slide (AuroraRailPanelView.kt), mounted twice by NavRail.tsx:
//   part="strip"  always mounted; owns the slide, driven by `open` / `closing`.
//   part="panel"  made while the remote rests; follows the same slide through `link`. Shut, nothing in
//                 it can take the focus.
// The rail's key logic stays in NavRail.tsx.
import {codegenNativeComponent} from 'react-native';
import type {CodegenTypes as CT, HostComponent, ViewProps} from 'react-native';

export type SlideEndEvent = Readonly<{open: boolean}>;

interface NativeProps extends ViewProps {
  // 'strip' | 'panel'. Fixed for the life of the view.
  part?: CT.WithDefault<string, 'strip'>;
  // The same string on the strip and the panel of one NavRail.
  link?: string;
  // strip: false → the slide is 0 at once. panel: true → the focus may come in, and goes to `first`.
  open?: CT.WithDefault<boolean, false>;
  // strip: true → the slide runs to 0, then onSlideEnd. panel: true → the focus stays out.
  closing?: CT.WithDefault<boolean, false>;
  // panel: a slow box, the hue loops are not started.
  lite?: CT.WithDefault<boolean, false>;
  // panel: the row that gets the focus as it opens, counted from the top.
  first?: CT.WithDefault<CT.Int32, -1>;
  onSlideEnd?: CT.DirectEventHandler<SlideEndEvent>;
}

export default codegenNativeComponent<NativeProps>('AuroraRailPanel') as HostComponent<NativeProps>;
