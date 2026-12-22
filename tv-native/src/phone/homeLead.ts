// Home opens on ONE title: the newest thing you are in the middle of, else the first of the server's
// picks. The row below is what ELSE you are watching. Pure.
import type {HeroItem, Home, HomeRow} from '../api';
import {itemKey} from '../homeMerge';

export const CONTINUE = 'continue';
export type Opening = {lead: HeroItem | null; pick: HeroItem | null; rows: HomeRow[]};

/** `keep`: the title that is on show; it stays while it can. */
export function openOn(home: Home, keep: string | null = null): Opening {
  const mine = home.rows.find(r => r.id === CONTINUE)?.items || [];
  const picks = home.hero || [];
  const stay = (list: HeroItem[]) => (keep && list.find(i => itemKey(i) === keep)) || list[0] || null;
  const lead = stay(mine);
  return {
    lead,
    pick: lead ? null : stay(picks),
    rows: home.rows.map(r => (r.id === CONTINUE ? {...r, title: 'Also watching', items: r.items.filter(i => i !== lead)} : r)).filter(r => r.items.length > 0),
  };
}
