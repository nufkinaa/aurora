// The old sheet on the new one (../ui/Sheet.tsx): what it held brings its own room at the sides.
import React from 'react';
import {StyleProp, ViewStyle} from 'react-native';
import {Stack} from '../ui/Btn';
import Sheet from '../ui/Sheet';

const OldSheet = (p: Omit<React.ComponentProps<typeof Sheet>, 'pad'>) => <Sheet {...p} pad={0} />;
export default OldSheet;
export const SheetButtons = ({children, style}: {children?: React.ReactNode; style?: StyleProp<ViewStyle>}) => <Stack style={style}>{children}</Stack>;
