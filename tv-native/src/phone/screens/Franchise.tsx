// A series of films and shows in order: the next one not seen stands first with its Play, then every part
// as it goes. Where there are two orders, the words on top switch them; the server keeps the choice.
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {useIsFocused} from '@react-navigation/native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import {api, FranchiseEntry, FranchiseOrderId, FranchisePage, HeroItem} from '../../api';
import {useApp} from '../../AppContext';
import {entryItem, entryNumber, showOrderSwitch} from '../../franchiseRules';
import type {RootStackParamList} from '../../navigation';
import {openItem} from '../../openItem';
import {openPeek} from '../../overlay';
import {playFrom} from '../../playFrom';
import {pushScreen} from '../../rootNav';
import {showToast} from '../../toast';
import {track} from '../../usage';
import {useRouteShown} from '../../useRouteShown';
import {space} from '../theme';
import {BoneShelf} from '../ui/Bone';
import Empty from '../ui/Empty';
import Grid from '../ui/Grid';
import Head from '../ui/Head';
import Lead, {BoneLead} from '../ui/Lead';
import Top, {useTop} from '../ui/Top';
import Words from '../ui/Words';

type Part = HeroItem & {part: FranchiseEntry};
const partOf = (e: FranchiseEntry): Part => ({...entryItem(e), part: e});
const wordsOf = (i: HeroItem) => {
  const e = (i as Part).part;
  const n = entryNumber(e);
  return [n ? `Part ${n}` : null, e.optional ? 'Optional' : null, e.state === 'watched' ? 'Watched' : e.year].filter(Boolean).join(' · ');
};
const IDS = {play: 'franchise.next.play', list: 'franchise.next.mylist', more: 'franchise.next.more', open: 'franchise.next.open'}; // uiId

export default function Franchise({route, navigation}: NativeStackScreenProps<RootStackParamList, 'Franchise'>) {
  const {id, name} = route.params;
  const {profileId} = useApp();
  const me = profileId || '';
  const top = useTop();
  const [page, setPage] = useState<FranchisePage | null>(null);
  const [failed, setFailed] = useState<'gone' | 'away' | null>(null);
  const [want, setWant] = useState<FranchiseOrderId | null>(null); // null: the person's own
  const [tries, setTries] = useState(0);
  useRouteShown(!!page || !!failed);

  // Read each time it is looked at: a film seen from here is marked when one is back.
  const live = useIsFocused();
  useEffect(() => {
    if (!live) return;
    let on = true;
    setFailed(null);
    api.franchise(id, me, want).then(
      p => on && setPage(p),
      (e: {status?: number}) => on && setFailed(e?.status === 404 ? 'gone' : 'away'),
    );
    return () => {
      on = false;
    };
  }, [id, me, want, tries, live]);
  const order = (o: FranchiseOrderId) => {
    api.franchiseSetOrder(id, me, o).catch(() => showToast("That didn't work. Try again."));
    setWant(o);
    track('feat', {f: `franchise_order_${o}`});
  };

  const parts = useMemo(() => (page?.entries || []).map(partOf), [page]);
  const next = parts.find(p => p.part.state === 'started') || parts.find(p => p.part.state !== 'watched' && !p.part.optional);
  const open = useCallback((i: HeroItem) => openItem(navigation as never, i), [navigation]);
  const menu = useCallback((i: HeroItem) => openPeek(i), []);

  const title = failed === 'gone' && !page ? 'Not here' : page?.name || name || '';
  const words = page && showOrderSwitch(page.orders) ? <Words words={page.orders.map(o => ({key: o.id, label: o.label}))} value={want || page.order} onChange={order} uiId="franchise.order" style={s.orders} /> : null;
  return (
    <View style={s.root}>
      <Grid
        items={parts}
        words={wordsOf}
        onPress={open}
        onMenu={menu}
        onScroll={top.onScroll}
        header={
          <>
            <Head title={title} />
            {words}
            {next ? (
              <Lead
                item={next}
                profileId={me}
                small={[next.part.state === 'started' ? 'You started this one' : 'Next for you', entryNumber(next.part) && `Part ${entryNumber(next.part)}`].filter(Boolean).join(' · ')}
                onPlay={() => playFrom(navigation as never, me, next)}
                onOpen={() => open(next)}
                ids={IDS}
              />
            ) : null}
          </>
        }
        empty={
          page ? (
            <Empty small text="Nothing to show here." />
          ) : failed === 'gone' ? (
            <Empty title="This server does not know that one" action={{label: 'Search', uiId: 'nav.search', onPress: () => pushScreen('Search', undefined)}} />
          ) : failed ? (
            <Empty title="Can't reach Aurora" text="Check your connection, or give it a moment." action={{label: 'Try again', uiId: 'franchise.retry', onPress: () => setTries(n => n + 1)}} />
          ) : (
            <>
              <BoneLead />
              <BoneShelf />
            </>
          )
        }
      />
      <Top bar={top} title={title} />
    </View>
  );
}

const s = StyleSheet.create({
  root: {flex: 1},
  orders: {marginBottom: 14, marginTop: -space.gap},
});
