// "Something wrong with this one?" on the TV (title/wrong.ts).
import React, {useCallback} from 'react';
import {ActivityIndicator, StyleSheet, View} from 'react-native';
import Line from './Line';
import Sheet, {Say} from './Sheet';
import {afterFocusLeaves} from '../focus';
import {closeOverlay, openReport} from '../overlay';
import {WRONG} from '../replaceLogic';
import theme from '../theme';
import {useWrong, WRONG_TITLE} from '../title/wrong';

export default function WrongSheet({libraryId, title, context, onClose}: {libraryId: string; title: string; context?: Record<string, unknown>; onClose?: () => void}) {
  const close = useCallback(() => {
    closeOverlay();
    onClose?.();
  }, [onClose]);
  const {active, said, looking, pick, tell, stop} = useWrong({libraryId, title, context}, 'tv', close);
  if (active)
    return (
      <Sheet title="Another one is on its way" sub={title} onClose={close}>
        <Say>{active.words}</Say>
        <View style={styles.bar}>
          <View style={[styles.fill, {width: `${Math.round(Math.min(1, active.progress || 0) * 100)}%`}]} />
        </View>
        <Line key="ok" icon="check" label="All right" focus onPress={close} />
        {active.mine ? <Line key="stop" icon="close" label="Stop it" danger uiId="replace.cancel" onPress={stop} /> : null}
      </Sheet>
    );
  if (said)
    return (
      <Sheet title={said.title} sub={title} onClose={close}>
        <Say>{said.words}</Say>
        {said.reason ? <Line key="tell" icon="send" label="Tell whoever runs Aurora" focus uiId="replace.other.send" onPress={tell} /> : null}
        <Line key="close" icon="check" label="All right" focus={!said.reason} onPress={close} />
      </Sheet>
    );
  return (
    <Sheet title={WRONG_TITLE} sub={title} onClose={close}>
      {looking ? (
        <>
          <ActivityIndicator color={theme.colors.text} style={styles.wait} />
          <Line label="Looking for a better one" focus off />
        </>
      ) : (
        <>
          {WRONG.map((w, i) => (
            <Line key={w.id} label={w.label} focus={i === 0} uiId="replace.reason" onPress={() => pick(w.id, w.label)} />
          ))}
          <Line
            label="Something else"
            onPress={() => {
              close();
              afterFocusLeaves(() => openReport(title));
            }}
          />
        </>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  wait: {alignSelf: 'flex-start', marginVertical: 14},
  bar: {height: 5, borderRadius: 3, backgroundColor: 'rgba(226,222,255,0.16)', overflow: 'hidden', marginVertical: 14},
  fill: {height: 5, borderRadius: 3, backgroundColor: theme.track.colors[0]},
});
