// The sliding column of Home and of a title's page (AuroraSlideColumnView.kt). When focus moves onto a
// descendant, the view looks at the mark of the child it is in (homeLayout.ts COL_TOP_ID, colRowId) and
// springs its own translationY to 0 or `targets[i]` in the same call. It goes on to where that child belongs
// when it is measured only later, or comes to stand elsewhere. Nobody tells it to: what JS knows of focus is
// late, and under a held DOWN it sent the page to a shelf already passed.
import {codegenNativeComponent} from 'react-native';
import type {CodegenTypes as CT, HostComponent, ViewProps} from 'react-native';

interface NativeProps extends ViewProps {
  // The column's resting translateY (dp, <= 0) with shelf i focused. A value > 0 means
  // "not measured yet": focus landing there does not slide.
  targets?: ReadonlyArray<CT.Double>;
  // The same string on the AuroraHeroArt that follows this column.
  link?: string;
}

export default codegenNativeComponent<NativeProps>('AuroraSlideColumn') as HostComponent<NativeProps>;
