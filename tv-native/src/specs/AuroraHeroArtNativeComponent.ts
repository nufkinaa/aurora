// Home's billboard art (AuroraHeroArtView.kt): the REST picture, the SCROLLED picture, its React
// children (the trailer), the dim and the scrim. The cross-fade and the fade with the scroll come
// from the AuroraSlideColumn that shares `link`, on the UI thread. Addresses arrive resolved.
import {codegenNativeComponent} from 'react-native';
import type {CodegenTypes as CT, HostComponent, ViewProps} from 'react-native';

export interface NativeProps extends ViewProps {
  // The AuroraSlideColumn this art follows (same string on both).
  link?: string;
  // The picture at rest, its headers as JSON, and the on-box blur in dp (0 when the server blurred
  // it, or for a sharp still).
  restUri?: string;
  restHeadersJson?: string;
  restBlur?: CT.WithDefault<CT.Float, 0>;
  // '' until focus first reaches the shelves.
  scrolledUri?: string;
  scrolledHeadersJson?: string;
  scrolledBlur?: CT.WithDefault<CT.Float, 0>;
  // The black scrim's alpha at rest / scrolled.
  restDim?: CT.WithDefault<CT.Double, 0>;
  scrolledDim?: CT.WithDefault<CT.Double, 0>;
  // Column offset (dp) at which the art is gone, and from which it is whole. Both 0 = never fades.
  fadeOutAt?: CT.WithDefault<CT.Double, 0>;
  fadeInAt?: CT.WithDefault<CT.Double, 0>;
}

export default codegenNativeComponent<NativeProps>('AuroraHeroArt') as HostComponent<NativeProps>;
