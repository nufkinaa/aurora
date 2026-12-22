// Google where its own page cannot come back to this phone: a code to type there. This page asks until
// Google has answered.
import React, {useEffect, useRef, useState} from 'react';
import {Linking, StyleSheet, Text} from 'react-native';
import {api, ApiError, GoogleOutcome} from '../../api';
import {refusalWords} from '../../authFlow';
import {Code, Door, Tell, Wait} from './Door';
import {GoogleIntent} from './handoff';
import {colors} from '../theme';

type Props = {
  intent: GoogleIntent;
  /** true: it was an answer, so nothing more is asked */
  onAnswer: (o: GoogleOutcome, pollId: string) => boolean;
  onWrong: (words: string) => void;
  onBack: () => void;
};

/** Asks for a code and then, until Google has answered, whether it was typed. */
export function useGoogleCode(intent: GoogleIntent, onAnswer: Props['onAnswer'], onWrong: Props['onWrong']) {
  const [at, setAt] = useState<{code: string; url: string} | null>(null);
  const to = useRef({onAnswer, onWrong});
  to.current = {onAnswer, onWrong};
  useEffect(() => {
    let live = true;
    let poll: ReturnType<typeof setTimeout> | undefined;
    const no = (e: unknown) => live && to.current.onWrong(refusalWords(e instanceof ApiError ? e : null, 'google').words);
    (async () => {
      let r: Awaited<ReturnType<typeof api.googleStartFor>>;
      try {
        r = await api.googleStartFor(intent);
      } catch (e) {
        return no(e);
      }
      if (!live) return;
      setAt({code: r.userCode, url: r.verificationUrl});
      const every = Math.max(3000, (r.interval || 0) * 1000);
      const tick = async () => {
        try {
          const o = await api.googlePollFor(r.pollId);
          if (!live || to.current.onAnswer(o, r.pollId)) return;
        } catch (e) {
          // (no answer at all: keep asking; a refusal ends it)
          if (e instanceof ApiError && e.status && e.status !== 429) return no(e);
        }
        if (live) poll = setTimeout(tick, every);
      };
      poll = setTimeout(tick, every);
    })();
    return () => {
      live = false;
      clearTimeout(poll);
    };
  }, [intent]);
  return at;
}

export default function GoogleCode({intent, onAnswer, onWrong, onBack}: Props) {
  const at = useGoogleCode(intent, onAnswer, onWrong);
  return (
    <Door back={onBack}>
      <Tell
        title="Type this code at Google"
        sub={
          at ? (
            <>
              {'Open '}
              <Text style={s.link} accessibilityRole="link" onPress={() => Linking.openURL(at.url).catch(() => {})}>
                {at.url.replace(/^https?:\/\/(www\.)?/, '')}
              </Text>
            </>
          ) : null
        }>
        <Code>{at?.code || null}</Code>
        <Wait>{at ? 'This page goes on by itself' : 'One moment'}</Wait>
      </Tell>
    </Door>
  );
}

const s = StyleSheet.create({
  link: {color: colors.text, fontWeight: '600', textDecorationLine: 'underline'},
});
