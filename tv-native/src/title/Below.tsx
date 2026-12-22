// Under a title: who is in it, what is like it, and the films it belongs with. Asked for once the page
// is at rest; a shelf with nothing in it is not there.
import React, {useCallback, useEffect, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import Face from '../components/Face';
import Focusable from '../components/Focusable';
import {ALL_IN_ORDER} from '../components/Card';
import {PersonSheet} from '../components/People';
import {styles as shelf} from '../components/Row';
import Strip, {CardProps} from '../components/Strip';
import {api, HeroItem, XrayPerson} from '../api';
import {entryItem, isImdbId} from '../franchiseRules';
import {closeOverlay, openPanel} from '../overlay';
import {whenSettled} from '../settle';
import theme from '../theme';
import {seriesWords, Title} from './data';

const {colors, spacing} = theme;
const REST_MS = 300;
const MOST_FACES = 24;

export type Series = {title: string; items: HeroItem[]; id: string | null};
type Below = {people: XrayPerson[]; similar: HeroItem[]; series: Series | null};
const NOTHING: Below = {people: [], similar: [], series: null};

// Up to eight films stand there whole; of more, the ones around this one.
const near = <T,>(list: T[], at: number) => (list.length <= 9 ? list : list.slice(Math.max(0, at - 1), at + 11)).filter(x => x !== list[at]);

async function seriesOf(t: Title, profileId: string): Promise<Series | null> {
  const {franchise: f} = await api.franchiseFor(t.imdbId!, t.isShow ? 'series' : 'movie', profileId);
  if (f) {
    const all = (await api.franchise(f.id, profileId)).entries || [];
    const main = all.filter(e => e.position);
    const list = f.position ? main : all;
    const at = list.findIndex(e => e.imdbId === t.imdbId);
    const title = f.position ? seriesWords(f.position, f.total, main[at - 1]?.title, main[at + 1]?.title) : f.line;
    return {id: f.id, title, items: [...near(list, at).map(entryItem), {id: ALL_IN_ORDER, title: 'All of them, in order', cta: true} as HeroItem]};
  }
  if (t.isShow) return null;
  const {collection} = await api.collection(t.imdbId!);
  const films = (collection?.items || []).filter(x => x.imdbId && x.year).sort((a, b) => a.year! - b.year!);
  const at = films.findIndex(x => x.imdbId === t.imdbId);
  if (at < 0 || films.length < 2) return null;
  return {
    id: null,
    title: seriesWords(at + 1, films.length, films[at - 1]?.title, films[at + 1]?.title),
    items: near(films, at).map(x => ({...x, source: 'stream' as const, cover: x.cover || x.poster})),
  };
}

export function useBelow(t: Title, ready: boolean, profileId: string): Below {
  const [got, setGot] = useState(NOTHING);
  const {imdbId, isShow} = t;
  useEffect(() => {
    if (!ready || !isImdbId(imdbId)) return;
    let on = true;
    const type = isShow ? 'series' : 'movie';
    const add = (more: Partial<Below>) => on && setGot(g => ({...g, ...more}));
    const off = whenSettled(() => {
      api.xray({type, imdbId}).then(x => {
        // (whoever made it comes first: a film's director, a show's maker)
        const makers = (x.crew || []).filter(c => /^(director|creator)$/i.test(c.job || '')).map(c => ({...c, role: c.job}));
        const seen = new Set<string>();
        add({people: [...makers, ...(x.cast || [])].filter(p => p.name && !seen.has(p.name) && !!seen.add(p.name)).slice(0, MOST_FACES)});
      }, () => {});
      api.similar(type, imdbId, profileId).then(
        r => add({similar: (r.items || []).filter(m => m.imdbId && m.poster && m.imdbId !== imdbId).map(m => ({...m, source: 'stream' as const, cover: m.poster}))}),
        () => {},
      );
      seriesOf(t, profileId).then(series => add({series}), () => {});
    }, REST_MS);
    return () => {
      on = false;
      off();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, imdbId, isShow, profileId]);
  return got;
}

// ---- the faces ------------------------------------------------------------------------------------------
// (under the picture there is room for a face, a name on two lines and the part, to the last dp)
const FACE = 74;
const CELL = 112;
// The words are narrower than the column: two names beside each other never read as one.
const WORDS = CELL - 6;
const longWord = (name: string) => /\S{13}/.test(name);
const nameOf = (p: XrayPerson) => p.name;

const Actor = React.memo(function Actor({p, of, type, index, ref, focus, onFocus}: CardProps & {p: XrayPerson; of: string | null; type: 'movie' | 'series'}) {
  return (
    <View style={styles.cell}>
      <Focusable
        uiId="detail.xray"
        round
        light
        scaleTo={1.03}
        ref={ref}
        hasTVPreferredFocus={focus}
        edgeLeft={!index}
        accessibilityLabel={[p.name, p.role].filter(Boolean).join(', ')}
        onPress={() => openPanel(<PersonSheet who={p} of={of} type={type} onClose={closeOverlay} />)}
        onFocusChange={f => f && onFocus(index)}
        style={styles.face}>
        <Face name={p.name} uri={p.photo} size={FACE} />
      </Focusable>
      <Text style={[styles.name, longWord(p.name) && styles.longName]} numberOfLines={2}>
        {p.name}
      </Text>
      {p.role ? (
        <Text style={styles.role} numberOfLines={1}>
          {p.role}
        </Text>
      ) : null}
    </View>
  );
});

export function People({people, t, onFocus}: {people: XrayPerson[]; t: Title; onFocus: () => void}) {
  const {imdbId, isShow} = t;
  const render = useCallback((p: XrayPerson, c: CardProps) => <Actor p={p} of={imdbId} type={isShow ? 'series' : 'movie'} {...c} />, [imdbId, isShow]);
  return (
    <View style={shelf.row}>
      <Text style={shelf.title}>Who is in it</Text>
      <Strip items={people} keyOf={nameOf} render={render} cardW={CELL} cardH={FACE + 68} gap={spacing.md} onFocus={onFocus} />
    </View>
  );
}

const styles = StyleSheet.create({
  cell: {width: CELL},
  face: {width: FACE, height: FACE, borderRadius: FACE / 2, borderWidth: 0},
  name: {width: WORDS, color: colors.text, fontSize: 15, lineHeight: 19, fontWeight: '600', marginTop: 10},
  // ("Schwarzenegger" is whole)
  longName: {width: CELL + 3, fontSize: 14},
  role: {width: WORDS, color: colors.textDim, fontSize: 14, lineHeight: 18, marginTop: 1},
});
