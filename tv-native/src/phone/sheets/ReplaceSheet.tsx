// "Something wrong with this one?" on the phone (../../title/wrong.ts).
import React, {useCallback, useRef} from 'react';
import {ActivityIndicator, StyleSheet, Text, View} from 'react-native';
import {openPanel} from '../../overlay';
import {WRONG} from '../../replaceLogic';
import {useWrong, WRONG_TITLE} from '../../title/wrong';
import Btn, {Stack} from '../ui/Btn';
import Line from '../ui/Line';
import Sheet from '../ui/Sheet';
import Track from '../ui/Track';
import {colors, type} from '../theme';
import Hand, {Closer} from './Hand';
import {ReportSheet} from './SmallSheets';

type Props = {libraryId: string; title: string; context?: Record<string, unknown>; onClose: () => void; /** every file there is, when nothing better is found */ onAll?: () => void};

export default function ReplaceSheet({libraryId, title, context, onClose, onAll}: Props) {
  const hand: Closer = useRef(null);
  const close = useCallback(() => hand.current?.(), []);
  const {active, said, looking, pick, tell, stop, admin} = useWrong({libraryId, title, context}, 'phone', close);
  const words = active
    ? {
        title: 'Another one is on its way',
        foot: (
          <Stack>
            <Btn primary label="Close" onPress={close} />
            {active.mine ? <Btn label="Stop it" uiId="replace.cancel" onPress={stop} /> : null}
          </Stack>
        ),
      }
    : said
    ? {
        title: said.title,
        foot: said.reason ? (
          <Stack>
            <Btn primary label={`Tell ${admin}`} uiId="replace.other.send" onPress={tell} />
            {onAll ? <Btn label="See all files" uiId="replace.pick" onPress={() => hand.current?.(onAll)} /> : <Btn label="Close" onPress={close} />}
          </Stack>
        ) : (
          <Btn primary label="Close" onPress={close} />
        ),
      }
    : {title: looking ? 'Looking for a better one' : WRONG_TITLE, foot: null};
  return (
    <Sheet title={words.title} sub={title} footer={words.foot} onClose={onClose}>
      <Hand to={hand} />
      {active ? (
        <View style={s.words}>
          <Text style={type.body} accessibilityLiveRegion="polite">
            {active.words}
          </Text>
          <Track share={active.share} style={s.track} />
        </View>
      ) : said ? (
        <Text style={[type.body, s.words]}>{said.words}</Text>
      ) : looking ? (
        <View style={s.wait}>
          <ActivityIndicator color={colors.text} />
          <Text style={type.body}>One moment</Text>
        </View>
      ) : (
        <>
          {WRONG.map(w => (
            <Line key={w.id} label={w.label} uiId="replace.reason" onPress={() => pick(w.id, w.label)} />
          ))}
          <Line last label="Something else" uiId="replace.other" onPress={() => hand.current?.(() => openPanel(<ReportSheet of={{id: libraryId, title}} />))} />
        </>
      )}
    </Sheet>
  );
}

const s = StyleSheet.create({
  words: {paddingTop: 6, paddingBottom: 14},
  track: {marginTop: 18},
  wait: {flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 72},
});
