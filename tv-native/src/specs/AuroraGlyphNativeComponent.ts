// An icon in one colour, 24 by 24 (AuroraGlyphView.kt). What `art` says: src/glyph.ts.
import {codegenNativeComponent} from 'react-native';
import type {ColorValue, HostComponent, ViewProps} from 'react-native';

interface NativeProps extends ViewProps {
  art?: string;
  ink?: ColorValue;
}

export default codegenNativeComponent<NativeProps>('AuroraGlyph') as HostComponent<NativeProps>;
