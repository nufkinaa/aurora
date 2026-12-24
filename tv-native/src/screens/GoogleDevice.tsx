// Google on a TV: a code to type at Google on another screen. This page asks until Google has answered.
import React, {useEffect, useRef, useState} from 'react';
import Btn from '../components/Btn';
import {api, ApiError, GoogleOutcome} from '../api';
import {GoogleNext, googleNext, refusalWords} from '../authFlow';
import {CodePage, Tell} from './door';

export default function GoogleDevice({intent, onOutcome, onBack}: {
  intent: 'signin' | 'reset';
  // a finished answer (never 'wait' or 'error'); `raw` is the server's own, for a sign-in
  onOutcome: (next: GoogleNext, raw: GoogleOutcome) => void;
  onBack: () => void;
}) {
  const [code, setCode] = useState<{userCode: string; url: string} | null>(null);
  const [wrong, setWrong] = useState('');
  const [round, setRound] = useState(0);
  const outcome = useRef(onOutcome);
  outcome.current = onOutcome;

  useEffect(() => {
    let live = true;
    let poll: ReturnType<typeof setTimeout> | null = null;
    setCode(null);
    setWrong('');
    const words = (e: unknown) => refusalWords(e instanceof ApiError ? e : null, 'google').words;
    (async () => {
      let r: Awaited<ReturnType<typeof api.googleStartFor>>;
      try {
        r = await api.googleStartFor(intent);
      } catch (e) {
        if (live) setWrong(words(e));
        return;
      }
      if (!live) return;
      setCode({userCode: r.userCode, url: r.verificationUrl});
      // (the server puts it to Google in Google's own time, however often it is asked)
      const every = Math.max(1000, (r.interval || 0) * 1000);
      const tick = async () => {
        try {
          const p = await api.googlePollFor(r.pollId);
          if (!live) return;
          const next = googleNext(p, intent);
          if (next.next === 'error') return setWrong(next.words);
          if (next.next !== 'wait') return outcome.current(next, p);
        } catch (e) {
          if (!live) return;
          // no answer: keep asking; a refusal (ended, denied): say so
          if (e instanceof ApiError && e.status !== 0) return setWrong(words(e));
        }
        poll = setTimeout(tick, every);
      };
      poll = setTimeout(tick, every);
    })();
    return () => {
      live = false;
      if (poll) clearTimeout(poll);
    };
  }, [intent, round]);

  if (wrong) {
    return (
      <Tell title="Google didn't let you in" wrong={wrong}>
        <Btn uiId="signin.google.retry" primary label="Try again" hasTVPreferredFocus onPress={() => setRound(n => n + 1)} />
        <Btn uiId="signin.google.back" label="Back" onPress={onBack} />
      </Tell>
    );
  }
  return (
    <CodePage
      title="Type this code at Google"
      address={code ? code.url.replace(/^https?:\/\/(www\.)?/, '') : 'google.com/device'}
      qr={code ? `${code.url}${code.url.includes('?') ? '&' : '?'}user_code=${encodeURIComponent(code.userCode)}` : null}
      code={code ? code.userCode : null}
      waiting="This page goes on by itself">
      <Btn uiId="signin.google.back" label="Back" hasTVPreferredFocus onPress={onBack} />
    </CodePage>
  );
}
