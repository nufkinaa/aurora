// The pages of "Choose together" that are more than one thing said large: the room before it starts, the
// pick on the horizon, what one is in the mood for, and what Aurora found.
import React, {useEffect, useRef, useState} from 'react';
import {ScrollView, StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import {Clock, FIRST, Said, Seats} from './Room';
import {getBaseUrl, HeroItem} from '../../api';
import {cardMeta, currentPick, forLine, GroupCard, GroupSession, GroupSettings, hasNextPick, joinedLine, joinUrl, playLabel, seenLine, toggleVibe} from '../../groupPick';
import {groupApi} from '../../groupPickApi';
import {isTie, pickSays} from '../../groupPickTv';
import {useCalm} from '../../play/anim';
import type {useGroup} from '../../useGroup';
import {phoneNative} from '../native';
import Bone from '../ui/Bone';
import Btn from '../ui/Btn';
import {useDockSpace} from '../ui/Dock';
import Field from '../ui/Field';
import Head from '../ui/Head';
import Hero, {useSideways} from '../ui/Hero';
import Icon from '../ui/Icon';
import Menu, {MenuLines} from '../ui/Menu';
import Pic from '../ui/Pic';
import Shelf from '../ui/Shelf';
import Tap from '../ui/Tap';
import {useBarBottom} from '../ui/Top';
import {colors, radius, size, space, type} from '../theme';

export type Group = ReturnType<typeof useGroup>;
type Colours = Record<string, string | undefined>;
const QR = 124;
// A press meant for the page before does not start a film for the whole room.
const ARM_MS = 700;
const useArmed = () => {
  const at = useRef(Date.now()).current;
  return (fn: () => void) => () => {
    if (Date.now() - at >= ARM_MS) fn();
  };
};

// ---------------------------------------------------------------- the code, and who is in
const WISH: {key: 'kind' | 'mood' | 'length'; list: 'kinds' | 'moods' | 'lengths'}[] = [
  {key: 'kind', list: 'kinds'},
  {key: 'mood', list: 'moods'},
  {key: 'length', list: 'lengths'},
];
const wishWord = (key: string, o?: {id: string; label: string}) => (!o ? '' : key === 'mood' && o.id === 'any' ? 'Any mood' : o.label);

/** What to look for, as words in a line; pressing one changes it for the room. */
function Wish({g, s, leads, beside}: {g: Group; s: GroupSession; leads: boolean; beside: boolean}) {
  const [open, setOpen] = useState<(typeof WISH)[number] | null>(null);
  const {options} = g;
  const line = [st.wish, beside && st.wishBeside];
  if (!options) return <View style={line} />;
  const all = (w: (typeof WISH)[number]) => options[w.list] as {id: string; label: string}[];
  return (
    <View style={line}>
      {WISH.map(w => {
        const now = wishWord(w.key, all(w).find(o => o.id === s.settings[w.key]) || all(w)[0]);
        return leads ? (
          <Tap key={w.key} uiId="group.option" accessibilityRole="button" accessibilityLabel={now} onPress={() => setOpen(w)} style={st.wishTap}>
            <Text style={type.name}>{now}</Text>
            <Icon name="chevronDown" size={17} color={colors.textFaint} />
          </Tap>
        ) : (
          <Text key={w.key} style={[type.name, st.wishSaid]}>
            {now}
          </Text>
        );
      })}
      {open ? (
        <Menu
          onClose={() => setOpen(null)}
          lines={all(open).map(o => ({
            label: wishWord(open.key, o),
            chosen: o.id === s.settings[open.key],
            onPress: () => g.run('option', c => groupApi.settings(c, {[open.key]: o.id} as Partial<GroupSettings>)),
          }))}
        />
      ) : null}
    </View>
  );
}

/** `s` null: the room is still being made; its page stands there already. */
export function Lobby({g, s, guest, colours, onCode, onMore}: {g: Group; s: GroupSession | null; guest: boolean; colours: Colours; onCode: () => void; onMore: () => void}) {
  const {busy, run, options} = g;
  const dock = useDockSpace();
  const top = useBarBottom();
  const {width, height, fontScale} = useWindowDimensions();
  const beside = width > height && !guest;
  const title = (
    <Text style={[type.page, st.centre]} accessibilityRole="header">
      {guest ? "You're in" : 'Choose together'}
    </Text>
  );
  const code = (
    <View style={[st.code, guest && st.codeGuest]}>
      {guest ? null : <View style={[st.qr, !s && st.qrWait]}>{s ? <QRCode value={joinUrl(getBaseUrl(), s.code)} size={QR} backgroundColor={colors.primary} color={colors.bg} /> : null}</View>}
      <View style={guest ? st.codeGuest : st.codeSay}>
        <Text style={st.letters} maxFontSizeMultiplier={1.1} numberOfLines={1} accessibilityLabel={s ? `Code ${s.code.split('').join(' ')}` : 'No code yet'}>
          {s?.code || ' '}
        </Text>
        <Text style={[type.small, st.dim, guest && st.centre]}>{guest ? 'The code, if somebody is still coming.' : 'Scan it with a phone, or type it there under Choose together.'}</Text>
      </View>
    </View>
  );
  return (
    <ScrollView contentContainerStyle={[st.lobby, {paddingTop: beside ? top - size.bar + 6 : top + 6, paddingBottom: dock, minHeight: height}]} showsVerticalScrollIndicator={false}>
      {beside ? null : (
        <>
          {title}
          <Text style={[type.body, st.centre, st.intro]} textBreakStrategy="balanced">
            {guest ? `${s?.host?.name || 'Whoever opened it'} starts when everybody is here.` : 'Everybody says yes or no to the same movies, each on their own phone. What you all like wins.'}
          </Text>
        </>
      )}
      <View style={beside ? st.halves : null}>
        {guest ? null : (
          <View style={beside ? st.half : null}>
            {beside ? title : null}
            {code}
          </View>
        )}
        <View style={beside ? st.half : null}>
          {s ? <Wish g={g} s={s} leads={!guest} beside={beside} /> : <View style={[st.wish, beside && st.wishBeside]} />}
          <View style={[st.people, beside && st.peopleBeside]}>{s ? <Seats s={s} colours={colours} /> : <Bone w={58} h={58} r={29} />}</View>
          {beside && s && s.members.length > 1 ? null : (
            <Text style={[type.body, st.centre, st.who]} textBreakStrategy="balanced" accessibilityLiveRegion="polite">
              {guest ? '' : s && s.members.length > 1 ? joinedLine(s) : 'Waiting for the others'}
            </Text>
          )}
          {s?.added.length ? <Text style={[type.body, st.centre]}>{`Added: ${s.added.map(a => a.title).join(', ')}`}</Text> : null}
          <View style={[st.acts, beside && st.actsBeside]}>
            {guest ? null : <Btn primary wide label="Start" uiId="group.deal" disabled={!s?.voters} busy={busy === 'start'} onPress={() => run('start', groupApi.start)} style={options?.ai && fontScale > 1.1 && FIRST} />}
            {!guest && options?.ai && s?.voters ? <Btn wide label="Let Aurora choose" uiId="group.ai" busy={busy === 'ai'} onPress={() => run('ai', groupApi.ai)} /> : null}
            <Btn icon="more" says="More" uiId="group.more" disabled={!s} onPress={onMore} />
          </View>
        </View>
      </View>
      {guest ? code : s && s.members.length > 1 ? null : <Btn quiet small label="Did somebody else start? Type their code" uiId="group.join" onPress={onCode} style={st.theirs} />}
    </ScrollView>
  );
}

// ---------------------------------------------------------------- the pick
const asItem = (c: GroupCard): HeroItem => ({id: c.id || c.imdbId || c.key, imdbId: c.imdbId, title: c.title, type: c.type, year: c.year || undefined, poster: c.poster || null, backdrop: c.backdrop || null}) as HeroItem;

export function Result({g, s, onMore}: {g: Group; s: GroupSession; onMore: (lines: MenuLines) => void}) {
  const armed = useArmed();
  const calm = useCalm();
  const dock = useDockSpace();
  const beside = useSideways(); // (then there is no height for all that can be said)
  const list = useRef<ScrollView>(null);
  // the light goes along the edge while the picture comes
  const [lit, setLit] = useState(0);
  useEffect(() => {
    phoneNative.haptic('confirm');
    const t = setTimeout(() => setLit(1), 260);
    return () => clearTimeout(t);
  }, []);
  const pick = currentPick(s)!;
  const c = pick.card;
  const r = s.result!;
  const next = hasNextPick(s);
  const rest = r.picks.map((p, i) => ({p, i})).filter(({i}) => i !== r.index);
  const seen = seenLine(c.seenBy);
  const note = isTie(r) ? 'It was a tie. The stars decided.' : seen && `${seen}.`;
  const label = playLabel(s);
  const again = () => g.run('again', groupApi.again);
  return (
    <ScrollView ref={list} contentContainerStyle={{paddingBottom: dock}} showsVerticalScrollIndicator={false}>
      <Hero
        item={asItem(c)}
        share={calm ? 1 : lit}
        small={beside ? null : 'Tonight'}
        big={pickSays(pick)}
        facts={[...cardMeta(c).split(' · '), c.lib && 'Ready to play']}
        story={beside ? null : c.line}
        after={note ? <Text style={[type.body, st.note]}>{note}</Text> : null}>
        <View style={st.pickActs}>
          <Btn primary wide icon="play" label={label} uiId="group.play" busy={g.busy === 'play'} onPress={armed(() => g.play(pick.key))} style={label.length > 6 && FIRST} />
          {next ? (
            <Btn wide label="Something else" uiId="group.next" busy={g.busy === 'next'} onPress={() => g.run('next', code => groupApi.pick(code, r.index + 1))} />
          ) : (
            <Btn wide label="More movies" uiId="group.again" busy={g.busy === 'again'} onPress={again} />
          )}
          <Btn
            icon="more"
            says="More"
            uiId="group.more"
            onPress={() =>
              onMore([
                next && {label: 'Answer more movies', icon: 'replay', uiId: 'group.again', onPress: again},
                !!g.options?.ai && {label: 'Let Aurora choose', icon: 'new', uiId: 'group.ai', onPress: () => g.run('ai', groupApi.ai)},
              ])
            }
          />
        </View>
      </Hero>
      {rest.length ? (
        <View style={st.also}>
          <Shelf
            title="You also liked"
            items={rest.map(({p}) => asItem(p.card))}
            onPress={it => {
              const at = rest.find(({p}) => asItem(p.card).id === it.id);
              if (!at) return;
              list.current?.scrollTo({y: 0, animated: !calm});
              g.run('next', code => groupApi.pick(code, at.i));
            }}
          />
        </View>
      ) : null}
    </ScrollView>
  );
}

// ---------------------------------------------------------------- let Aurora choose
export function Mood({g, s, colours, said, onMore}: {g: Group; s: GroupSession; colours: Colours; said: () => void; onMore: () => void}) {
  const [picked, setPicked] = useState<string[]>(s.ai?.mine?.moods || []);
  const [text, setText] = useState(s.ai?.mine?.text || '');
  const say = async (list: string[], words: string) => {
    if (await g.run('vibe', c => groupApi.vibe(c, list, words))) said();
  };
  return (
    <Said
      title="What are you in the mood for?"
      under={
        <View style={st.upTo}>
          <Text style={type.body}>Up to three.</Text>
          <Clock s={s} receivedAt={g.receivedAt} />
        </View>
      }
      foot={
        <>
          <Btn primary wide label="Done" uiId="group.vibe.done" busy={g.busy === 'vibe'} onPress={() => say(picked, text)} />
          <Btn wide label="Anything is fine" uiId="group.vibe.any" onPress={() => say([], '')} />
          <Btn icon="more" says="More" uiId="group.more" onPress={onMore} />
        </>
      }
      below={
        <View style={st.moodPeople}>
          <Seats s={s} colours={colours} />
        </View>
      }>
      <View style={st.moods}>
        {(g.options?.vibes || []).map(m => {
          const on = picked.includes(m.id);
          return (
            <Tap
              key={m.id}
              uiId="group.vibe"
              accessibilityRole="checkbox"
              accessibilityState={{checked: on}}
              accessibilityLabel={m.label}
              onPress={() => {
                phoneNative.haptic('tick');
                setPicked(l => toggleVibe(l, m.id));
              }}
              style={[st.mood, on && st.moodOn]}>
              <Text style={[type.button, !on && st.dim]}>{m.label}</Text>
            </Tap>
          );
        })}
      </View>
      <Field value={text} onChangeText={setText} maxLength={80} placeholder={'Something else? \u201cNot too long\u201d, say'} accessibilityLabel="Something else" returnKeyType="done" onSubmitEditing={() => say(picked, text)} style={st.moodField} />
    </Said>
  );
}

export function Found({g, s, onMore}: {g: Group; s: GroupSession; onMore: (films: boolean) => void}) {
  const armed = useArmed();
  const dock = useDockSpace();
  const picks = s.ai?.picks || [];
  const everybody = s.members.filter(m => m.role === 'voter').length;
  const mood = () => g.run('ai', groupApi.ai);
  if (!picks.length) {
    return (
      <Said
        title="Nothing this time"
        under={s.ai?.note}
        foot={
          <>
            <Btn primary wide label="Another mood" uiId="group.ai" busy={g.busy === 'ai'} onPress={mood} style={FIRST} />
            <Btn wide label="Answer movies instead" uiId="group.swipe" busy={g.busy === 'again'} onPress={() => g.run('again', groupApi.again)} />
            <Btn icon="more" says="More" uiId="group.more" onPress={() => onMore(false)} />
          </>
        }
      />
    );
  }
  return (
    <ScrollView contentContainerStyle={{paddingBottom: dock}} showsVerticalScrollIndicator={false}>
      <Head title="For tonight" sub={s.ai?.note} />
      <View style={st.found}>
        {picks.map((p, i) => (
          <View key={p.key} style={st.one}>
            <View style={st.onePic}>
              <Pic from={[p.card.poster]} width={112} name={p.card.title} radius={radius.picture} />
            </View>
            <View style={st.oneSay}>
              <Text style={type.row}>{p.card.title}</Text>
              <Text style={type.small}>{cardMeta(p.card)}</Text>
              {p.why ? <Text style={[type.body, st.oneWhy]}>{p.why}</Text> : null}
              {p.for.length && p.for.length < everybody ? <Text style={type.small}>{forLine(p.for)}</Text> : null}
              <Btn small primary={!i} icon="play" label={playLabel(s)} uiId="group.play" onPress={armed(() => g.play(p.key))} style={st.onePlay} />
            </View>
          </View>
        ))}
      </View>
      <View style={[st.acts, st.foundActs]}>
        <Btn wide label="Something else" uiId="group.ask" busy={g.busy === 'ask'} onPress={() => g.run('ask', groupApi.ask)} style={FIRST} />
        <Btn wide label="Another mood" uiId="group.ai" busy={g.busy === 'ai'} onPress={mood} />
        <Btn icon="more" says="More" uiId="group.more" onPress={() => onMore(true)} />
      </View>
    </ScrollView>
  );
}

const st = StyleSheet.create({
  centre: {textAlign: 'center'},
  dim: {color: colors.textDim},

  lobby: {paddingHorizontal: space.page},
  intro: {marginTop: 10, alignSelf: 'center', maxWidth: 440},
  halves: {flexDirection: 'row', justifyContent: 'space-between'},
  half: {width: '48%'},
  code: {flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 18, marginTop: 22},
  codeSay: {flexShrink: 1, maxWidth: 190},
  codeGuest: {flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2},
  qr: {width: QR + 24, height: QR + 24, padding: 12, borderRadius: radius.button, backgroundColor: colors.primary},
  qrWait: {backgroundColor: colors.fillStrong},
  letters: {color: colors.text, fontSize: 50, lineHeight: 58, fontWeight: '700', letterSpacing: 3},
  wish: {flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: 22, minHeight: size.tap, marginTop: 20},
  wishBeside: {marginTop: 0},
  wishTap: {flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: size.tap},
  wishSaid: {color: colors.textDim, lineHeight: size.tap},
  people: {alignItems: 'center', justifyContent: 'center', minHeight: 118, marginTop: 10},
  peopleBeside: {minHeight: 96, marginTop: 0},
  who: {minHeight: 24, marginTop: 8},
  acts: {flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 10, marginTop: 16},
  actsBeside: {marginTop: 8},
  theirs: {alignSelf: 'center', marginTop: 22},

  pickActs: {flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 10},
  note: {marginTop: 12, textAlign: 'center'},
  also: {marginTop: 22},

  upTo: {flexDirection: 'row', gap: 12},
  moods: {flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 10, marginTop: 30},
  mood: {minHeight: 48, justifyContent: 'center', paddingHorizontal: 18, borderRadius: radius.button, borderWidth: 1.5, borderColor: 'transparent', backgroundColor: colors.fill},
  moodOn: {backgroundColor: 'rgba(111,240,180,0.18)', borderColor: 'rgba(111,240,180,0.75)'},
  moodField: {alignSelf: 'stretch', marginTop: 18},
  moodPeople: {marginTop: 28},

  found: {gap: 26, paddingHorizontal: space.page, marginTop: 14},
  one: {flexDirection: 'row', gap: 16},
  onePic: {width: 112, height: 168, borderRadius: radius.picture, backgroundColor: colors.picture},
  oneSay: {flex: 1, minWidth: 0},
  oneWhy: {marginTop: 8, marginBottom: 2},
  onePlay: {alignSelf: 'flex-start', marginTop: 12},
  foundActs: {paddingHorizontal: space.page, marginTop: 34},
});
