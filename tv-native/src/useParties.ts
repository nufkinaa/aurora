// The parties this person is in or was asked into: read on arrival, then live.
import {useEffect, useState} from 'react';
import {api, PartySummary, sameParties} from './api';
import {onMessage} from './realtime';

export function useParties(live: boolean, profileId: string): PartySummary[] {
  const [parties, setParties] = useState<PartySummary[]>([]);
  useEffect(() => {
    if (!live) return;
    let on = true;
    const put = (next?: PartySummary[]) => on && setParties(prev => (sameParties(prev, next || []) ? prev : next || []));
    const load = () => api.parties(profileId).then(d => put(d.parties)).catch(() => {});
    load();
    const offs = [onMessage('party_list', d => put(d.parties as PartySummary[])), onMessage('welcome', load)];
    return () => {
      on = false;
      offs.forEach(off => off());
    };
  }, [live, profileId]);
  return parties;
}
