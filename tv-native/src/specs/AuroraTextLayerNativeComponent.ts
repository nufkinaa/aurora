// A plain container for the billboard's words that holds ONE hardware layer while it is drawn whole
// (AuroraTextLayerView.kt), so their blurred text shadows are rendered once and not on every frame of
// the slide or the trailer.
import {codegenNativeComponent} from 'react-native';
import type {HostComponent, ViewProps} from 'react-native';

export interface NativeProps extends ViewProps {}

export default codegenNativeComponent<NativeProps>('AuroraTextLayer') as HostComponent<NativeProps>;
