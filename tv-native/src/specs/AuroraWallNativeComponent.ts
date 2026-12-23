// The rows of a wall of posters (AuroraWallView.kt): painted from the top down, in whatever order the
// slots stand.
import {codegenNativeComponent} from 'react-native';
import type {HostComponent, ViewProps} from 'react-native';

interface NativeProps extends ViewProps {}

export default codegenNativeComponent<NativeProps>('AuroraWall') as HostComponent<NativeProps>;
