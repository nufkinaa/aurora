// A show's episodes: the seasons as words, the season as landscape cards, and under them two lines about
// the one in focus. It opens at the episode Play stands for; those before it are one card. OK plays, a
// held OK opens the rest.
import React, {useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import {FRAME_H, FRAME_W, LYING_SCALE} from '../cardArt';
import Focusable from '../components/Focusable';
import {Lead, makeLead} from '../components/HomeHero';
import {styles as shelf} from '../components/Row';
import Strip, {CardProps, StripApi} from '../components/Strip';
import Words from '../components/Words';
import {artPath, artPx, imgSrc} from '../api';
import {shareOf, whenWords} from '../downloadsPage';
import AuroraCard from '../specs/AuroraCardNativeComponent';
import theme from '../theme';
import {Ep, epCards, EpCard, foldAt, Title} from './data';
import {jobOf} from './get';
import {openEpisode} from './More';
import type {TitlePage} from './usePage';

const {cardAura, colors, radius, spacing} = theme;
type Fold = {fold: true; from: number; to: number; seen: boolean};
type Card = EpCard | Fold;
const isFold = (c: Card): c is Fold => 'fold' in c;
const keyOf = (c: Card) => (isFold(c) ? 'fold' : `${c.ep.season}x${c.ep.episode}`);

/** A frame of the episode: the catalogue's, else one cut from the file, else the show's picture. */
const stillOf = (t: Title, ep: Ep) => {
  const own = ep.still || (ep.local ? null : t.backdrop);
  const cut = ep.local ? `/img/frame/${encodeURIComponent(ep.local.id)}?t=${Math.max(30, Math.floor((ep.local.duration || 600) * 0.12))}` : null;
  const size = own ? artPath(own, artPx(FRAME_W)) : null;
  return {src: imgSrc(size || own || cut), sized: !!size || !own, backup: own && cut ? imgSrc(cut) : null};
};
const headers = (s: {headers?: Record<string, string>} | null) => (s?.headers ? JSON.stringify(s.headers) : '');

const EpisodeCard = React.memo(function EpisodeCard({
  ep,
  title,
  sub,
  share,
  page,
  index,
  ref,
  focus,
  onFocus,
}: Pick<EpCard, 'ep' | 'title' | 'sub' | 'share'> & CardProps & {page: {current: TitlePage}}) {
  const {src, sized, backup} = stillOf(page.current.t, ep);
  return (
    <Focusable
      uiId="detail.episode.play"
      light
      scaleTo={LYING_SCALE}
      shadow={cardAura.shadow}
      ref={ref}
      hasTVPreferredFocus={focus}
      edgeLeft={!index}
      accessibilityLabel={[title, sub].filter(Boolean).join(', ')}
      onPress={() => page.current.play(ep)}
      onLongPress={() => openEpisode(page.current, ep)}
      onFocusChange={f => f && onFocus(index)}
      style={styles.card}>
      <AuroraCard
        style={styles.face}
        uri={src?.uri}
        headersJson={headers(src)}
        sized={sized}
        backupUri={backup?.uri}
        backupHeadersJson={headers(backup)}
        tile={!src}
        title={title}
        sub={sub || undefined}
        pct={share == null ? undefined : Math.round(share * 100)}
        tileTitle={[title, sub].filter(Boolean).join('\n')}
      />
    </Focusable>
  );
});

// Its own component: the episode in focus changes, no card is drawn again.
const About = ({lead}: {lead: Lead<Ep>}) => (
  <Text style={styles.about} numberOfLines={2}>
    {useSyncExternalStore(lead.subscribe, lead.get)?.story || ' '}
  </Text>
);

export default function Episodes({
  page,
  strip,
  onSeason,
  onFocus,
  holdsFocus,
}: {
  page: TitlePage;
  strip: React.Ref<StripApi>;
  onSeason: (n: number) => void;
  // Focus came to something here.
  onFocus: () => void;
  holdsFocus: () => boolean;
}) {
  const {t, state, season, place, jobs, admin, canGet} = page;
  const now = useRef(page);
  now.current = page;

  // While focus is here the fold stays as it is: no card may go from under it.
  const [open, setOpen] = useState<number | null>(null); // the season whose fold was opened
  const number = season ? season.number : -1;
  const kept = useRef({number: -1, n: 0});
  const fold = !season || open === number ? 0 : kept.current.number === number && holdsFocus() ? kept.current.n : foldAt(t, state, season, place);
  kept.current = {number, n: fold};

  const cards = useMemo((): Card[] => {
    if (!season) return [];
    const coming = (ep: Ep) => {
      const job = jobOf(t, jobs, ep);
      return job && {words: whenWords(job, admin), share: shareOf(job) || 0};
    };
    const all = epCards(t, state, season, coming, canGet);
    return fold ? [{fold: true, from: all[0].ep.episode, to: all[fold - 1].ep.episode, seen: all.slice(0, fold).every(c => c.seen)}, ...all.slice(fold)] : all;
  }, [t, state, season, jobs, admin, fold, canGet]);

  const lead = useRef<Lead<Ep> | null>(null);
  if (!lead.current) lead.current = makeLead<Ep>();
  const cardsNow = useRef(cards);
  cardsNow.current = cards;
  useLayoutEffect(() => {
    const c = cardsNow.current[fold ? 1 : 0];
    lead.current!.set(c && !isFold(c) ? c.ep : null);
  }, [number, fold]);
  const onCard = useCallback(
    (index: number) => {
      onFocus();
      const c = cardsNow.current[index];
      if (c && !isFold(c)) lead.current!.aim(c.ep);
    },
    [onFocus],
  );
  const render = useCallback(
    (c: Card, p: CardProps) => {
      if (!isFold(c)) return <EpisodeCard ep={c.ep} title={c.title} sub={c.sub} share={c.share} page={now} {...p} />;
      return (
        <Focusable
          uiId="detail.sources.fold"
          light
          scaleTo={LYING_SCALE}
          shadow={cardAura.shadow}
          ref={p.ref}
          edgeLeft
          onPress={() => setOpen(number)}
          onFocusChange={f => f && p.onFocus(p.index)}
          style={[styles.card, styles.fold]}>
          <Text style={styles.foldName}>{`Episodes ${c.from} to ${c.to}`}</Text>
          {c.seen ? <Text style={styles.foldSub}>Watched</Text> : null}
        </Focusable>
      );
    },
    [number],
  );

  const [chosen, setChosen] = useState<unknown>(null);
  const toChosen = useMemo(() => (chosen ? [chosen as never] : []), [chosen]);
  if (!season) return null;
  return (
    <View style={styles.block}>
      {t.seasons.length > 1 ? (
        // (focus comes to the chosen season, not to the nearest one)
        <TVFocusGuideView destinations={toChosen}>
          <Words
            uiId="detail.season.pick"
            words={t.seasons.map(s => ({id: String(s.number), label: s.number ? `Season ${s.number}` : 'Specials'}))}
            on={String(number)}
            onPick={id => {
              setOpen(null); // (an opened fold takes focus as it appears: not from the words)
              onSeason(+id);
            }}
            inset={spacing.contentLeft}
            chosenRef={setChosen}
            onFocusChange={f => f && onFocus()}
          />
        </TVFocusGuideView>
      ) : (
        <Text style={shelf.title}>Episodes</Text>
      )}
      <Strip key={`${number}:${fold}`} items={cards} keyOf={keyOf} render={render} cardW={FRAME_W} cardH={FRAME_H} aim={fold ? 1 : 0} claim={open === number} onFocus={onCard} api={strip} />
      <About lead={lead.current} />
    </View>
  );
}

const styles = StyleSheet.create({
  // (32: the feet of its letters are gone too when the next shelf rests at the top)
  block: {marginBottom: 32},
  card: {width: FRAME_W, height: FRAME_H, borderRadius: radius.m, borderWidth: 0, backgroundColor: colors.picture},
  face: {position: 'absolute', left: 0, top: 0, right: 0, bottom: 0},
  fold: {alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface},
  foldName: {color: colors.text, fontSize: 17, lineHeight: 23, fontWeight: '700'},
  foldSub: {color: colors.textDim, fontSize: 14, lineHeight: 19, fontWeight: '600', marginTop: 2},
  about: {color: colors.textDim, fontSize: 16, lineHeight: 22, minHeight: 44, marginTop: 8, paddingLeft: spacing.contentLeft, paddingRight: spacing.pageX, maxWidth: 760},
});
