// Home's sliding column (AuroraSlideColumnView.kt). When focus moves onto a descendant, the view
// finds the marked child it lives in (homeLayout.ts COL_TOP_ID, colRowId) and springs its own
// translationY to 0 or `targets[i]` in the same call; `onRowFocus` tells JS afterwards.
// `slideTo` is for a slide the view could not start itself: a shelf measured after the targets were
// committed, or the column growing.
import {codegenNativeCommands, codegenNativeComponent} from 'react-native';
import type {CodegenTypes as CT, HostComponent, ViewProps} from 'react-native';
import type * as React from 'react';

/** `index` is the shelf, or -1 when focus landed in the hero block. */
export type RowFocusEvent = Readonly<{index: CT.Int32}>;

export interface NativeProps extends ViewProps {
  // The column's resting translateY (dp, <= 0) with shelf i focused. A value > 0 means
  // "not measured yet": focus landing there does not slide.
  targets?: ReadonlyArray<CT.Double>;
  // The same string on the AuroraHeroArt that follows this column.
  link?: string;
  onRowFocus?: CT.DirectEventHandler<RowFocusEvent>;
}

type ComponentType = HostComponent<NativeProps>;

interface NativeCommands {
  slideTo: (viewRef: React.ElementRef<ComponentType>, to: CT.Double) => void;
}

export const Commands: NativeCommands = codegenNativeCommands<NativeCommands>({
  supportedCommands: ['slideTo'],
});

export default codegenNativeComponent<NativeProps>('AuroraSlideColumn') as ComponentType;
