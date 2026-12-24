// The parties this person is in or was asked into: read on arrival, then live.
import {useEffect, useState} from 'react';
import {api, PartySummary, sameParties} from './api';
import {onMessage} from './realtime';

export function useParties(live: boolean, profileId: string): PartySummary[] {
  const [parties, setParties] = useState<PartySummary[]>([]);
  useEffect(() => {
    if (!live) return;
    let on = true;
    // (an answer that set out before the server told of a party, or before a later question, is not what is on now:
    // Home asks in the same moment as this TV leaves its party)
    let newest = 0;
    const put = (next?: PartySummary[]) => on && setParties(prev => (sameParties(prev, next || []) ? prev : next || []));
    const load = () => {
      const n = ++newest;
      api.parties(profileId).then(d => n === newest && put(d.parties)).catch(() => {});
    };
    load();
    const offs = [
      onMessage('party_list', d => {
        newest++;
        put(d.parties as PartySummary[]);
      }),
      onMessage('welcome', load),
    ];
    return () => {
      on = false;
      offs.forEach(off => off());
    };
  }, [live, profileId]);
  return parties;
}
