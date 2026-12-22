// The old list row on the new line (../ui/Line.tsx).
import React from 'react';
import Icon, {IconName} from '../ui/Icon';
import Line from '../ui/Line';
import {colors, space} from '../theme';

type Props = {uiId?: string; icon?: IconName; title: string; detail?: string | null; right?: React.ReactNode; onPress?: () => void; danger?: boolean; chevron?: boolean; disabled?: boolean; testID?: string; titleLines?: number};

export default function ListRow({title, detail, right, chevron, titleLines: _t, ...b}: Props) {
  return (
    <Line
      {...b}
      label={title}
      sub={detail}
      right={
        chevron ? (
          <>
            {right}
            <Icon name="chevronRight" size={18} color={colors.textFaint} />
          </>
        ) : (
          right
        )
      }
      style={{paddingHorizontal: space.page}}
    />
  );
}
