// The ground a phone's sheet stands on (phone/SheetView.kt): the page dimmed behind it, the panel that
// rises, follows the finger and goes. Its one child is the panel, laid out against the foot.
import {codegenNativeComponent} from 'react-native';
import type {CodegenTypes as CT, ColorValue, HostComponent, ViewProps} from 'react-native';

type GoneEvent = Readonly<{}>;

interface NativeProps extends ViewProps {
  /** False: it slides away, then says `onGone`. */
  open: boolean;
  /** What lies over the page while it is fully up. */
  scrim?: ColorValue;
  /** Off the screen: dragged down, tapped beside, or told to go. */
  onGone?: CT.DirectEventHandler<GoneEvent>;
}

export default codegenNativeComponent<NativeProps>('AuroraSheet') as HostComponent<NativeProps>;
