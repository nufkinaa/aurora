// The old search box on the new field (../ui/Field.tsx).
import React, {forwardRef} from 'react';
import {StyleProp, TextInput, TextInputProps, ViewStyle} from 'react-native';
import {IconBtn} from '../ui/Btn';
import Field from '../ui/Field';
import {colors} from '../theme';

type Props = Omit<TextInputProps, 'style'> & {onClear?: () => void; onMic?: () => void; listening?: boolean; micLabel?: string; uiIdClear?: string; style?: StyleProp<ViewStyle>};

const SearchBox = forwardRef<TextInput, Props>(({onMic, listening, micLabel, uiIdClear = 'search.clear', ...rest}, ref) => (
  <Field
    ref={ref}
    icon="search"
    returnKeyType="search"
    autoCorrect={false}
    autoCapitalize="none"
    uiIdClear={uiIdClear}
    right={onMic ? <IconBtn icon="mic" says={micLabel || 'Search by voice'} uiId="search.voice" color={listening ? colors.good : colors.textDim} onPress={onMic} style={{marginRight: -13}} /> : undefined}
    {...rest}
  />
));
export default SearchBox;
