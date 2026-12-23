// The five tools of a title, always the same and in the same order. They stand there from the first
// frame: what is not known yet only changes a word, and one pressed too early is carried out once it can be.
import React, {useEffect, useRef} from 'react';
import {StyleSheet, View} from 'react-native';
import {closeOverlay, openPanel, openRecommend} from '../../overlay';
import {titleKey} from '../../householdRecs';
import {listable} from '../../myList';
import {asCard} from '../../title/data';
import type {TitlePage} from '../../title/usePage';
import {useOffline} from '../offline/store';
import {copyLines} from '../offline/lines';
import {useWishes} from '../offline/wishes';
import {phoneNative} from '../native';
import {Tool} from '../ui/Btn';
import {useSideways} from '../ui/Hero';
import Menu from '../ui/Menu';
import {canDownload, chooseEpisodes, copyOf, download, isHere, movingOf, pressLater, shortly, wishFor} from './device';
import {openMore, openRate, RATE_ICONS} from './More';

type Props = {page: TitlePage; listed: boolean; onList: () => void};

export default function Tools({page, listed, onList}: Props) {
  const {t, ready, liked, rate, canGet, kids, place} = page;
  const card = asCard(t);
  const saved = useOffline();
  const copy = copyOf(saved, t, null);
  const moving = movingOf(saved, t);
  useWishes();
  const wished = !t.isShow && !t.lib && ready && !!wishFor(t, null);

  const down = () => {
    if (t.isShow) return chooseEpisodes(t, place.ep, id => !!page.state?.progress?.[id]?.finished);
    if (copy) return openPanel(<Menu title={t.name} lines={copyLines(copy)} onClose={closeOverlay} />);
    if (t.lib) return download(t, null);
    pressLater(t, null, () => page.bring(null));
  };
  const acts = {
    list: () => {
      phoneNative.haptic('tick');
      onList();
    },
    down,
    rate: () => openRate(page),
    share: () => openRecommend(card, t.imdbId),
    more: () => openMore(page),
  };
  const early = useRef<keyof typeof acts | null>(null);
  const press = (k: keyof typeof acts) => () => (ready ? acts[k]() : (early.current = k));
  useEffect(() => {
    const k = early.current;
    if (!ready || !k) return;
    early.current = null;
    acts[k]();
  });

  const beside = useSideways();
  return (
    <View style={[s.row, beside && s.level]}>
      <Tool icon={listed ? 'check' : 'plus'} label="My List" on={listed} disabled={ready && !listable(card)} uiId="detail.mylist" onPress={press('list')} style={s.tool} />
      {canDownload() && !kids ? (
        <Tool
          icon={isHere(copy) ? 'check' : 'download'}
          label={wished ? 'When ready' : shortly(t.isShow ? moving : copy)}
          on={isHere(copy)}
          says={wished ? "Downloads when it's ready" : copy ? undefined : 'Download to this device'}
          disabled={ready && !t.lib && !canGet}
          uiId="detail.offline"
          onPress={press('down')}
          style={s.tool}
        />
      ) : null}
      <Tool icon={liked ? RATE_ICONS[liked.stars] : 'thumb'} solid={!!liked} label={liked?.label || 'Rate'} disabled={ready && !rate} uiId="detail.rate" onPress={press('rate')} style={s.tool} />
      <Tool icon="recommend" label="Share" disabled={ready && !titleKey(card, t.imdbId)} uiId="detail.recommend" onPress={press('share')} style={s.tool} />
      <Tool icon="more" label="More" uiId="detail.more" onPress={press('more')} style={s.tool} />
    </View>
  );
}

const s = StyleSheet.create({
  row: {alignSelf: 'stretch', flexDirection: 'row', marginTop: 12},
  level: {marginTop: 0},
  tool: {flex: 1, minWidth: 0, paddingHorizontal: 0},
});
