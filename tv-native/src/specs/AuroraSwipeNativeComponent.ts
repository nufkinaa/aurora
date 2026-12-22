// A card that follows the finger and is answered by where it goes (phone/SwipeView.kt). The children say
// who they are with `nativeID`: `card`, `under` (comes up as the card leaves), `before` (a finger pulls it
// back in from the left). Inside the card `mark-left`, `mark-right`, `mark-down` appear with the pull.
import {codegenNativeComponent} from 'react-native';
import type {CodegenTypes as CT, HostComponent, ViewProps} from 'react-native';

type AwayEvent = Readonly<{way: string}>;

interface NativeProps extends ViewProps {
  /** Which card lies on top; another one = that one, in its place. */
  card: string;
  /** Where it may go: any of `left right down back`. */
  ways: string;
  /** Degrees it turns for each dp it is pulled. */
  turn?: CT.WithDefault<CT.Float, 0>;
  /** The one beneath while the card rests on it. */
  restScale?: CT.WithDefault<CT.Float, 1>;
  restAlpha?: CT.WithDefault<CT.Float, 1>;
  /** The side the next card comes in from; empty: it lies there already. */
  from?: string;
  /** A button was pressed: `way number`, the card goes this way. The number tells two presses apart. */
  send?: string;
  /** It has left the screen. */
  onAway?: CT.DirectEventHandler<AwayEvent>;
}

export default codegenNativeComponent<NativeProps>('AuroraSwipe') as HostComponent<NativeProps>;
