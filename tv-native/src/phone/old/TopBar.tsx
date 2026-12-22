// The old bar on a tab, on the new one (../ui/Top.tsx).
import React from 'react';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import Top, {useTop} from '../ui/Top';

export const useBarTop = () => useSafeAreaInsets().top + 8;
const TopBar = ({solid}: {solid?: ReturnType<typeof useTop>}) => <Top bar={solid} />;
export default TopBar;
