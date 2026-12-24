// What stands on Search before a word is typed: what this house watches, and whether a sentence can be
// asked. When nobody answered (Aurora was starting again, the Wi-Fi was gone for a moment) it is asked
// once more as soon as the server says hello.
import {useEffect, useState} from 'react';
import {api, HeroItem} from './api';
import {onMessage} from './realtime';
import {canAsk} from './useSearch';

/** `popular`: null until there is an answer. */
export function useSearchStart(profileId: string): {popular: HeroItem[] | null; askable: boolean} {
  const [popular, setPopular] = useState<HeroItem[] | null>(null);
  const [askable, setAskable] = useState(false);
  useEffect(() => {
    let on = true;
    let lost = false;
    setPopular(null);
    const read = () => {
      lost = false;
      api.popular(profileId).then(
        r => on && setPopular((r.items || []).map(i => ({...i, source: 'downloaded' as const}))),
        () => {
          lost = true;
          if (on) setPopular([]);
        },
      );
      canAsk().then(yes => on && setAskable(yes));
    };
    read();
    const off = onMessage('welcome', () => void (lost && read()));
    return () => {
      on = false;
      off();
    };
  }, [profileId]);
  return {popular, askable};
}
