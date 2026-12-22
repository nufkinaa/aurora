// The old page's heading and its bar with Back, on the new ones (../ui/Head.tsx, ../ui/Top.tsx).
import React, {useState} from 'react';
import {NativeScrollEvent, NativeSyntheticEvent, useWindowDimensions} from 'react-native';
import Head from '../ui/Head';
import Top, {useBarBottom, useTop} from '../ui/Top';

export const usePageTop = () => useBarBottom() + 14;
/** A list page's body in a readable column on a wide window; null on a phone held upright. */
export function useColumn() {
  const {width, height} = useWindowDimensions();
  return width > height && width >= 700 ? ({width: '100%', maxWidth: 820, alignSelf: 'center'} as const) : null;
}

type Bar = ReturnType<typeof useTop>;
/** `solid` is what the bar needs to know of the scroll now; hand it on as it is. */
export function useSolidBar(_at = 12): {solid: Bar; onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => void} {
  const bar = useTop();
  const [both] = useState({solid: bar, onScroll: bar.onScroll});
  return both;
}

const PageHead = ({title, sub, children, right}: {title: string; sub?: string | null; children?: React.ReactNode; right?: React.ReactNode}) => (
  <Head title={title} sub={sub === null ? ' ' : sub} right={right}>
    {children}
  </Head>
);
export default PageHead;

export const BackBar = ({title, right, solid}: {title?: string; right?: React.ReactNode; solid?: Bar; noSettings?: boolean}) => <Top bar={solid} title={title} right={right} />;
