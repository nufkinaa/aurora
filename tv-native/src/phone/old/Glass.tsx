// The old panel in the page: a quiet box.
import React from 'react';
import {StyleProp, View, ViewStyle} from 'react-native';
import {colors, radius} from '../theme';

const BOX = {backgroundColor: 'rgba(226,222,255,0.04)', borderWidth: 1, borderColor: colors.line, borderRadius: radius.panel, overflow: 'hidden'} as const;
const Glass = ({style, children}: {style?: StyleProp<ViewStyle>; children?: React.ReactNode; strong?: boolean}) => <View style={[BOX, style]}>{children}</View>;
export default Glass;
