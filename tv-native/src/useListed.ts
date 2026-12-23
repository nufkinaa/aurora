// Is this title on My List, and the press that puts it there or takes it off again (with an Undo).
import {useCallback, useEffect, useRef, useState} from 'react';
import {HeroItem, LIST_ADDED} from './api';
import {listable, onListChanged, onMyList, sameTitle, setMyList} from './myList';
import {showToast} from './toast';

const FAILED = 'That did not work. Try again.';

export function useListed(profileId: string, item: HeroItem) {
  const [listed, setListed] = useState(false);
  useEffect(() => {
    if (!listable(item)) return;
    let live = true;
    let changed = false; // (a press that is quicker than the answer: the answer is from before it)
    onMyList(profileId, item).then(on => live && !changed && setListed(on), () => {});
    const off = onListChanged((i, on) => {
      if (!sameTitle(i, item)) return;
      changed = true;
      setListed(on);
    });
    return () => {
      live = false;
      off();
    };
  }, [profileId, item]);
  const busy = useRef(false);
  const toggle = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    const back = () => setMyList(profileId, item, true).catch(() => showToast(FAILED));
    try {
      await setMyList(profileId, item, !listed);
      if (listed) showToast('Removed from My List', 5200, {label: 'Undo', onPress: back});
      else showToast(LIST_ADDED);
    } catch {
      showToast(FAILED);
    }
    busy.current = false;
  }, [profileId, item, listed]);
  return {listed, toggle};
}
