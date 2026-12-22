// Home opens on ONE title: the newest thing you are in the middle of, else the first of the server's
// picks. The row below is what ELSE you are watching. While nobody touches the page it goes on to a few
// titles picked for you (turns.ts); from then on the row holds everything you are watching, so what you
// were in the middle of is never lost. Pure.
import type {HeroItem, Home, HomeRow} from '../api';
import {itemKey} from '../homeMerge';
import {picksOf} from '../turns';

export const CONTINUE = 'continue';
export type Opening = {lead: HeroItem | null; pick: HeroItem | null; /** the page's own title, whatever is on show */ own: HeroItem | null; rows: HomeRow[]};
/** `to`: the pick on show, by its key (null: the page's own title again). */
export type Turn = {to: string | null};

/** `keep`: the title that is on show; it stays while it can. `turn`: it has gone on since it opened. */
export function openOn(home: Home, keep: string | null = null, turn: Turn | null = null): Opening {
  const mine = home.rows.find(r => r.id === CONTINUE)?.items || [];
  const picks = picksOf(home);
  const stay = (list: HeroItem[]) => (keep && list.find(i => itemKey(i) === keep)) || list[0] || null;
  const to = (turn?.to && picks.find(i => itemKey(i) === turn.to)) || null;
  const lead = to ? null : stay(mine);
  return {
    lead,
    pick: lead ? null : to || stay(picks),
    own: mine[0] || picks[0] || null,
    rows: turn ? home.rows.filter(r => r.items.length > 0) : home.rows.map(r => (r.id === CONTINUE ? {...r, title: 'Also watching', items: r.items.filter(i => i !== lead)} : r)).filter(r => r.items.length > 0),
  };
}
