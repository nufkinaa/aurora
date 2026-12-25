// A title's page with no connection, of one that is not on this phone: it waits. (Of one that is, there is a
// page: ../title/here.)
import React from 'react';
import {StyleSheet, View} from 'react-native';
import {pushPhone} from '../nav';
import Empty from '../ui/Empty';
import Pic from '../ui/Pic';
import {colors, radius} from '../theme';

const W = 168;
type Props = {title: string; cover?: string | null; onRetry: () => void};
export default function RestTitle({title, cover, onRetry}: Props) {
  return (
    <View style={s.root}>
      <Empty
        picture={
          <View style={s.pic}>
            <Pic from={[cover]} width={W} name={title} radius={radius.picture} />
          </View>
        }
        title={title}
        text="It isn't on this device, so it waits for the connection."
        action={{label: "What's on this device", uiId: 'saved.rest.open', onPress: () => pushPhone('Downloads')}}
        other={{label: 'Try again', uiId: 'saved.rest.retry', onPress: onRetry}}
      />
    </View>
  );
}

const s = StyleSheet.create({
  root: {flex: 1, justifyContent: 'center'},
  pic: {width: W, height: W * 1.5, marginBottom: 14, borderRadius: radius.picture, backgroundColor: colors.picture},
});
