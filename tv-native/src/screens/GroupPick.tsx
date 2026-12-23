// Choose together: everybody says yes or no to the same films, each on their own phone, and what they all
// like wins. This TV is the room's screen: the code, how far everybody is, the pick; it plays it when
// somebody presses Play, here or on a phone. It can answer too, with the remote. The room is useGroup.ts.
// Back in a room with others asks first.
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Animated, BackHandler, Image, ScrollView, StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import QRCode from 'react-native-qrcode-svg';
import Btn from '../components/Btn';
import {AddSheet, CodeSheet} from '../components/GroupSheets';
import Focusable from '../components/Focusable';
import {HeroPicture, Name} from '../components/HomeHero';
import Icon from '../components/Icon';
import PageHead from '../components/Page';
import Pic from '../components/Pic';
import {Clock, Seats} from '../components/Room';
import {Empty, ErrorState} from '../components/States';
import VoteDeck from '../components/VoteDeck';
import {api, artSrc, getActiveProfile, getBaseUrl, HeroItem} from '../api';
import {artFirst} from '../artPrefetch';
import {heroArt, logoArt} from '../cardArt';
import {afterFocusLeaves, noteOwnFocusMove, useFocusFallback} from '../focus';
import {currentPick, forLine, GroupCard, GroupSession, GroupSettings, hasNextPick, joinedLine, joinUrl, playLabel, playsHere, screenOf, seenLine, toggleVibe} from '../groupPick';
import {groupApi, playTarget} from '../groupPickApi';
import {cardFacts, isTie, pickSays, routeFor, sessionLive, waitingFor} from '../groupPickTv';
import {ltr} from '../householdRecs';
import {RootStackParamList} from '../navigation';
import {ActionItem, closeOverlay, openActions, openChoose, overlayOpen} from '../overlay';
import {tween, useCalm, useValue} from '../play/anim';
import {warmStart} from '../playback/ahead';
import {warmTouch} from '../prefetch';
import {whenSettled} from '../settle';
import theme, {useTvMetrics} from '../theme';
import {showToast} from '../toast';
import {useGroup} from '../useGroup';
import {useRouteShown} from '../useRouteShown';

const {colors, fontSize, motion, radius, spacing} = theme;
const ARC = require('../assets/arc.png');
const QR = 184;
// An OK meant for what stood there before does not start a film, or new cards, for the whole room, and ends no
// round.
const ARM_MS = 700;

type Main = React.RefObject<{requestTVFocus?: () => void} | null>;
type Group = ReturnType<typeof useGroup>;

export default function GroupPick({navigation, route}: NativeStackScreenProps<RootStackParamList, 'GroupPick'>) {
  const start = useCallback(
    (card: GroupCard) => {
      const to = routeFor(playTarget(card), card);
      if (!to || !navigation.isFocused()) return;
      if (overlayOpen()) closeOverlay(); // (it would hold the remote over the film)
      if (to.screen === 'Player') navigation.replace('Player', to.params);
      else navigation.replace('Detail', {item: to.params.item as never});
    },
    [navigation],
  );
  const g = useGroup(route.params?.code, start);
  const {session: s, options, run, leave} = g;
  const [sheet, setSheet] = useState<null | 'add' | 'code'>(null);
  const [flying, setFlying] = useState(false);
  const [again, setAgain] = useState<number | null>(null); // "Change my mood": the round it is said again for
  const main: Main = useRef(null);
  useFocusFallback(main as never);
  useRouteShown(!!s || !!g.failed);

  const host = !!s?.you?.host;
  const voting = s?.you?.role === 'voter';
  const changing = g.step === 'vibed' && voting && again != null && again === s?.ai?.round;
  const step = changing
    ? 'vibe'
    : g.step === 'waiting' && flying && s?.phase === 'swiping'
      ? 'swipe' // (the last card is still on its way out)
      : g.step;
  const armed = useArmed(`${step} ${host}`);

  // ---------- leaving
  const close = useCallback(
    (all: boolean) => {
      if (!navigation.isFocused()) return; // (OK twice, see navLock.ts)
      leave(all);
      if (navigation.canGoBack()) navigation.goBack();
      else navigation.replace('Home');
    },
    [leave, navigation],
  );
  const leaving: ActionItem[] = [
    {label: 'Leave', uiId: 'group.leave', onPress: () => close(false)},
    ...(host && (s?.members.length || 0) > 1 ? [{label: 'Close the room for everybody', uiId: 'group.end', danger: true, onPress: () => close(true)}] : []),
  ];
  const more = (items: ActionItem[]) => openActions({title: 'Choose together', items: [...items, ...leaving]});
  const back = useRef<() => boolean>(() => false);
  back.current = () => {
    if (changing) {
      setAgain(null);
      return true;
    }
    if (!s || !sessionLive(s, g.step === 'closed' ? '' : null)) return false;
    if (s.members.length < 2) close(false);
    else openActions({title: 'Leave this room?', sub: 'The others can go on without this screen.', items: [{label: 'Stay', onPress: () => {}}, ...leaving]});
    return true;
  };
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => navigation.isFocused() && back.current());
    return () => sub.remove();
  }, [navigation]);

  // ---------- what the pages can do
  const swap = (role: 'voter' | 'screen') => run('role', c => groupApi.role(c, role));
  const add: ActionItem = {label: 'Add a title', uiId: 'group.add', onPress: () => afterFocusLeaves(() => setSheet('add'))};
  const theirs: ActionItem = {label: "Type somebody else's code", uiId: 'group.join', onPress: () => afterFocusLeaves(() => setSheet('code'))};
  const films: ActionItem = {label: 'Answer movies instead', uiId: 'group.swipe', onPress: () => run('again', groupApi.again)};
  const letAurora = () => run('ai', groupApi.ai);
  // (a page that changes under a panel leaves the focus in the panel)
  const quiet = !!sheet || overlayOpen();
  const mine = host ? undefined : (main as never); // the first button of somebody who did not open the room

  const page = () => {
    if (g.failed === 'closed') return <ErrorState message="That room is closed" detail="Ask for a new code, or start your own." actionLabel="Start one here" edgeLeft={false} onAction={() => g.begin()} />;
    if (g.failed) return <ErrorState message="Can't reach Aurora" detail="Check your connection, or give it a moment." edgeLeft={false} onAction={() => g.begin()} />;
    if (step === 'closed') return <Empty message="This room is closed" detail={ltr(g.closedBecause)} actionLabel="Start a new one" edgeLeft={false} onAction={() => g.begin()} />;
    if (step === 'lobby' || !s) {
      const guest = s ? !host : !!route.params?.code;
      return <Lobby g={g} s={s} main={main} quiet={quiet} guest={guest} voting={voting} swap={swap} letAurora={letAurora} onMore={() => more(!guest && s && s.members.length < 2 ? [add, theirs] : [add])} />;
    }
    const answerHere = (
      <Btn key="here" uiId="group.votehere" ref={mine} label="Answer here too" busy={g.busy === 'role'} hasTVPreferredFocus={!host && !quiet} onPress={() => swap('voter')} />
    );
    switch (step) {
      case 'swipe':
        return <VoteDeck key={s.round} s={s} receivedAt={g.receivedAt} canUndo={g.canUndo} quiet={quiet} onVote={g.vote} onUndo={g.undo} onAdd={() => setSheet('add')} onFlying={setFlying} />;
      case 'waiting': {
        const only = !host && voting && !g.canUndo; // (nothing else to press)
        return (
          <Said title={waitingFor(s, 'done')} under={<Clock s={s} receivedAt={g.receivedAt} />} s={s}>
            {host ? <Btn uiId="group.finish" ref={main as never} primary label="Show it now" busy={g.busy === 'finish'} hasTVPreferredFocus={!quiet} onPress={armed(() => run('finish', groupApi.finish))} /> : null}
            {host ? <Btn uiId="group.extend" label="One more minute" busy={g.busy === 'extend'} onPress={() => run('extend', groupApi.extend)} /> : null}
            {!voting ? answerHere : g.canUndo ? <Btn uiId="group.undo" ref={mine} label="Undo" hasTVPreferredFocus={!host && !quiet} onPress={armed(g.undo)} /> : null}
            <Btn uiId="group.more" ref={only ? mine : undefined} label="" icon="more" hasTVPreferredFocus={only && !quiet} onPress={() => more(voting ? [add] : [])} />
          </Said>
        );
      }
      case 'result':
        return <Result g={g} s={s} main={main} quiet={quiet} onMore={more} letAurora={options?.ai ? letAurora : null} />;
      case 'nomatch':
        return (
          <Said title="No match this time" under="Nobody said yes to the same one.">
            <Btn uiId="group.again" ref={main as never} primary label="More movies" busy={g.busy === 'again'} hasTVPreferredFocus={!quiet} onPress={armed(() => run('again', groupApi.again))} />
            {options?.ai ? <Btn uiId="group.ai" label="Let Aurora choose" busy={g.busy === 'ai'} onPress={letAurora} /> : null}
            <Btn uiId="group.more" label="" icon="more" onPress={() => more([])} />
          </Said>
        );
      case 'vibe':
        return <Mood key={s.ai?.round} g={g} s={s} main={main} quiet={quiet} moods={options?.vibes || []} said={() => setAgain(null)} onMore={() => more([films])} />;
      case 'vibed':
        return (
          <Said title={waitingFor(s, 'vibed')} under={<Clock s={s} receivedAt={g.receivedAt} />} s={s}>
            {host ? <Btn uiId="group.ask" ref={main as never} primary label="Don't wait" busy={g.busy === 'ask'} hasTVPreferredFocus={!quiet} onPress={armed(() => run('ask', groupApi.ask))} /> : null}
            {!voting ? answerHere : <Btn uiId="group.vibe.change" ref={mine} label="Change my mood" hasTVPreferredFocus={!host && !quiet} onPress={armed(() => setAgain(s.ai?.round ?? null))} />}
            <Btn uiId="group.more" label="" icon="more" onPress={() => more([films])} />
          </Said>
        );
      case 'thinking':
        // (nothing to press while the one question is out: an OK on the way here must not undo it)
        return <Said arc title="Aurora is choosing" under="From what each of you likes, and the mood you are in." s={s} />;
      case 'ai':
        return <Found g={g} s={s} main={main} quiet={quiet} letAurora={letAurora} onMore={() => more([films])} />;
      case 'chosen': {
        const c = s.chosen!;
        const here = playsHere(s, g.pressedHere() === c.key);
        const there = screenOf(s);
        return (
          <Said arc={here} title={c.card.title} under={here ? 'Starting' : ltr(`${c.by} pressed Play. ${there ? (there.app === 'tv' ? 'Look at the other TV.' : 'Look at the big screen.') : 'Enjoy.'}`)}>
            {here ? <Btn uiId="group.play" icon="play" label="Play" onPress={() => start(c.card)} /> : null}
            <Btn uiId="group.leave" ref={main as never} label="Done" hasTVPreferredFocus={!quiet} onPress={() => close(false)} />
          </Said>
        );
      }
    }
  };
  const alone = !!g.failed || step === 'closed';
  return (
    <View style={styles.root}>
      {alone ? <View style={styles.middle}>{page()}</View> : page()}
      {sheet === 'code' ? <CodeSheet join={g.join} onClose={() => setSheet(null)} /> : null}
      {sheet === 'add' && s ? <AddSheet code={s.code} onAdded={g.refresh} onClose={() => setSheet(null)} /> : null}
    </View>
  );
}

// One thing said large, what it is about, the people, and what can be done.
function Said({title, under, s, arc, children}: {title: string; under?: React.ReactNode; s?: GroupSession; arc?: boolean; children?: React.ReactNode}) {
  return (
    <View style={styles.middle}>
      {arc ? <Image source={ARC} style={styles.arc} fadeDuration={0} /> : null}
      <Text style={[styles.title, styles.titleMiddle]} numberOfLines={2} accessibilityRole="header">
        {title}
      </Text>
      {typeof under === 'string' ? <Text style={styles.sub}>{under}</Text> : under}
      {s ? (
        <View style={styles.people}>
          <Seats s={s} centre />
        </View>
      ) : null}
      {children ? (
        <TVFocusGuideView autoFocus style={[styles.actions, styles.actionsMiddle]}>
          {children}
        </TVFocusGuideView>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------- the code, and who is in
const WISH: {key: 'kind' | 'mood' | 'length'; list: 'kinds' | 'moods' | 'lengths'; title: string}[] = [
  {key: 'kind', list: 'kinds', title: 'Movies or shows'},
  {key: 'mood', list: 'moods', title: 'Mood'},
  {key: 'length', list: 'lengths', title: 'Length'},
];
const wishWord = (key: string, o?: {id: string; label: string}) => (!o ? '' : key === 'mood' && o.id === 'any' ? 'Any mood' : o.label);

// `s` null: the room is still being made; its page stands there already.
function Lobby({g, s, main, quiet, guest, voting, swap, letAurora, onMore}: {
  g: Group;
  s: GroupSession | null;
  main: Main;
  quiet: boolean;
  guest: boolean;
  voting: boolean;
  swap: (role: 'voter' | 'screen') => void;
  letAurora: () => void;
  onMore: () => void;
}) {
  const {options, busy, run} = g;
  const begin = () => {
    if (!s) return;
    if (!s.voters) showToast('Somebody has to join first. Or answer here, with the remote.');
    else run('start', groupApi.start);
  };
  // this TV answers too: what comes next is Start
  const was = useRef(voting);
  useEffect(() => {
    if (voting && !was.current && !guest && main.current?.requestTVFocus) {
      noteOwnFocusMove();
      main.current.requestTVFocus();
    }
    was.current = voting;
  }, [voting, guest, main]);
  return (
    <View style={styles.lobby}>
      <View style={styles.root}>
        <Text style={[styles.title, styles.titleLobby]} accessibilityRole="header">
          {guest ? "You're in" : 'Choose together'}
        </Text>
        <Text style={styles.sub}>
          {guest ? ltr(`${s?.host?.name || 'Whoever opened it'} starts when everybody is here.`) : 'Everybody says yes or no to the same movies, each on their own phone. What you all like wins.'}
        </Text>
        <TVFocusGuideView autoFocus style={styles.wish}>
          {options && s
            ? WISH.map(({key, list, title}) => {
                const all = options[list] as {id: string; label: string}[];
                const now = wishWord(key, all.find(o => o.id === s.settings[key]) || all[0]);
                const pick = (id: string) => run('option', c => groupApi.settings(c, {[key]: id} as Partial<GroupSettings>));
                return guest ? (
                  <Text key={key} style={styles.wishWord}>
                    {now}
                  </Text>
                ) : (
                  <Btn key={key} small uiId="group.option" label={now} onPress={() => openChoose({title, options: all.map(o => ({id: o.id, label: wishWord(key, o)})), value: s.settings[key], onPick: pick})} />
                );
              })
            : null}
        </TVFocusGuideView>
        <Seats s={s} />
        <Text style={styles.who} numberOfLines={1} accessibilityLiveRegion="polite">
          {s && s.members.length > 1 ? ltr(joinedLine(s)) : 'Waiting for the others'}
        </Text>
        {s?.added.length ? (
          <Text style={styles.who} numberOfLines={1}>
            {`Added: ${s.added.map(a => a.title).join(', ')}`}
          </Text>
        ) : null}
        <TVFocusGuideView autoFocus style={styles.actions}>
          {guest ? null : <Btn uiId="group.deal" ref={main as never} primary label="Start" dim={!s?.voters} busy={busy === 'start'} onPress={begin} />}
          {/* (the focus starts here and stays: an OK on its way must not start the room because somebody just joined) */}
          <Btn uiId="group.votehere" ref={guest ? (main as never) : undefined} label={voting ? 'Only show the pick here' : 'Answer here too'} busy={busy === 'role'} hasTVPreferredFocus={!quiet} onPress={() => swap(voting ? 'screen' : 'voter')} />
          {!guest && options?.ai && s?.voters ? <Btn uiId="group.ai" label="Let Aurora choose" busy={busy === 'ai'} onPress={letAurora} /> : null}
          <Btn uiId="group.more" label="" icon="more" onPress={() => s && onMore()} />
        </TVFocusGuideView>
      </View>
      <View style={styles.lobbyCode}>
        <View style={[styles.qr, !s && styles.qrWait]}>{s ? <QRCode value={joinUrl(getBaseUrl(), s.code)} size={QR} backgroundColor={colors.white} color={colors.bg} /> : null}</View>
        <Text style={styles.code} accessibilityLabel={s ? `Code ${s.code.split('').join(' ')}` : 'No code yet'}>
          {s ? s.code : ' '}
        </Text>
        <Text style={styles.codeSay}>Scan it with a phone, or type it there under Choose together.</Text>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- the pick
const asItem = (c: GroupCard): HeroItem => ({id: c.id || c.imdbId || c.key, imdbId: c.imdbId, title: c.title, type: c.type, year: c.year || undefined, poster: c.poster || null, backdrop: c.backdrop || null}) as HeroItem;
const useArmed = (what?: boolean | string) => {
  const since = useRef({what, at: Date.now()});
  if (since.current.what !== what) since.current = {what, at: Date.now()};
  return (fn: () => void) => () => {
    if (Date.now() - since.current.at >= ARM_MS) fn();
  };
};

// What Play opens here is read while they look at the pick: a phone's Play starts it on this TV too.
const useReady = (s: GroupSession, c?: GroupCard) => {
  const to = c && playsHere(s, true) ? routeFor(playTarget(c), c) : null;
  useEffect(() => {
    if (!to) return;
    return whenSettled(() => {
      if (to.screen === 'Detail') return warmTouch(to.params.item as HeroItem);
      const me = getActiveProfile();
      const {id} = to.params;
      if (me) api.state(me).then(st => warmStart(id, me, st.progress?.[id]), () => {});
    });
  }, [to && c?.key]); // eslint-disable-line react-hooks/exhaustive-deps
};

function Result({g, s, main, quiet, onMore, letAurora}: {g: Group; s: GroupSession; main: Main; quiet: boolean; onMore: (items: ActionItem[]) => void; letAurora: (() => void) | null}) {
  const {heroH} = useTvMetrics();
  const calm = useCalm();
  const come = useValue(0);
  useEffect(() => {
    tween(come, 1, calm ? motion.fast : motion.horizon, {delay: calm ? 0 : 240}).start();
  }, [come, calm]);
  const pick = currentPick(s)!;
  const c = pick.card;
  const armed = useArmed(pick.key); // (a phone may turn to another one just as Play is pressed)
  const r = s.result!;
  const next = hasNextPick(s);
  const armedLast = useArmed(next); // (at the last pick "Something else" turns into "More movies" under the finger)
  useReady(s, c);
  // ("Something else" shows this one)
  const after = next ? r.picks[r.index + 1].card : null;
  useEffect(() => {
    if (after) return whenSettled(() => artFirst([heroArt(asItem(after)), logoArt(after.imdbId || null)]));
  }, [after?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  const rest = r.picks.map((p, i) => ({p, i})).filter(({i}) => i !== r.index);
  const note = isTie(r) ? 'It was a tie. The stars decided.' : seenLine(c.seenBy);
  const again = () => g.run('again', groupApi.again);
  const others: ActionItem[] = [
    ...(next ? [{label: 'Answer more movies', uiId: 'group.again', onPress: again}] : []),
    ...(letAurora ? [{label: 'Let Aurora choose', uiId: 'group.ai', onPress: letAurora}] : []),
  ];
  return (
    <View style={styles.root}>
      <HeroPicture item={asItem(c)} share={1} />
      <Animated.View style={[styles.pick, {height: heroH, opacity: come, transform: [{translateY: come.interpolate({inputRange: [0, 1], outputRange: [14, 0]})}]}]}>
        <Text style={styles.tonight}>Tonight</Text>
        <Name name={c.title} imdb={c.imdbId || null} />
        <Text style={styles.says}>{pickSays(pick)}</Text>
        <Text style={styles.facts} numberOfLines={1}>
          {[cardFacts(c), c.lib && 'Ready to play'].filter(Boolean).join(', ')}
          {note ? `. ${note}` : ''}
        </Text>
        <TVFocusGuideView autoFocus style={styles.actions}>
          <Btn uiId="group.play" ref={main as never} primary icon="play" label={playLabel(s)} busy={g.busy === 'play'} hasTVPreferredFocus={!quiet} onPress={armed(() => g.play(pick.key))} />
          {next ? (
            <Btn uiId="group.next" label="Something else" busy={g.busy === 'next'} onPress={() => g.run('next', code => groupApi.pick(code, r.index + 1))} />
          ) : (
            <Btn uiId="group.again" label="More movies" busy={g.busy === 'again'} onPress={armedLast(again)} />
          )}
          <Btn uiId="group.more" label="" icon="more" onPress={() => onMore(others)} />
        </TVFocusGuideView>
      </Animated.View>
      {rest.length ? (
        <TVFocusGuideView autoFocus style={styles.also}>
          <Text style={styles.alsoTitle}>You also liked</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.alsoRow}>
            {rest.map(({p, i}) => (
              <Pic key={p.key} uiId="group.also" title={p.card.title} uri={p.card.poster} width={78} onPress={() => g.run('next', code => groupApi.pick(code, i))} />
            ))}
          </ScrollView>
        </TVFocusGuideView>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------- let Aurora choose
function Mood({g, s, main, quiet, moods, said, onMore}: {g: Group; s: GroupSession; main: Main; quiet: boolean; moods: {id: string; label: string}[]; said: () => void; onMore: () => void}) {
  const [picked, setPicked] = useState<string[]>(s.ai?.mine?.moods || []);
  const say = async (list: string[]) => {
    if (await g.run('vibe', c => groupApi.vibe(c, list, ''))) said();
  };
  return (
    <View style={styles.middle}>
      <Text style={[styles.title, styles.titleMiddle]} accessibilityRole="header">
        What are you in the mood for?
      </Text>
      <View style={styles.upTo}>
        <Text style={styles.sub}>Up to three.</Text>
        <Clock s={s} receivedAt={g.receivedAt} />
      </View>
      <View style={styles.moods}>
        {moods.map((m, i) => {
          const on = picked.includes(m.id);
          return (
            <Focusable
              key={m.id}
              uiId="group.vibe"
              scaleTo={1.04}
              hasTVPreferredFocus={i === 0 && !quiet}
              accessibilityLabel={on ? `${m.label}, chosen` : m.label}
              onPress={() => setPicked(l => toggleVibe(l, m.id))}
              style={[styles.mood, on && styles.moodOn]}
              invert={ink => (
                <>
                  <Text style={[styles.moodWord, {color: ink}]}>{m.label}</Text>
                  {/* (its place is kept: the others do not move) */}
                  <View style={!on && styles.hidden}>
                    <Icon name="check" size={17} color={ink} />
                  </View>
                </>
              )}
            />
          );
        })}
      </View>
      <TVFocusGuideView autoFocus style={[styles.actions, styles.actionsMiddle]}>
        <Btn uiId="group.vibe.done" ref={main as never} primary label="Done" busy={g.busy === 'vibe'} onPress={() => say(picked)} />
        <Btn uiId="group.vibe.any" label="Anything is fine" onPress={() => say([])} />
        <Btn uiId="group.more" label="" icon="more" onPress={onMore} />
      </TVFocusGuideView>
    </View>
  );
}

function Found({g, s, main, quiet, letAurora, onMore}: {g: Group; s: GroupSession; main: Main; quiet: boolean; letAurora: () => void; onMore: () => void}) {
  const armed = useArmed();
  const picks = (s.ai?.picks || []).slice(0, 3);
  const none = !picks.length;
  const [on, setOn] = useState(0); // (the pick whose Play is in focus)
  useReady(s, picks[on]?.card);
  const everybody = s.members.filter(m => m.role === 'voter').length;
  const other = (
    <>
      <Btn uiId="group.ask" ref={none ? (main as never) : undefined} primary={none} label="Something else" busy={g.busy === 'ask'} hasTVPreferredFocus={none && !quiet} onPress={() => g.run('ask', groupApi.ask)} />
      <Btn uiId="group.ai" label="Another mood" busy={g.busy === 'ai'} onPress={letAurora} />
      <Btn uiId="group.more" label="" icon="more" onPress={onMore} />
    </>
  );
  if (none) {
    return (
      <Said title="Nothing this time" under={s.ai?.note}>
        {other}
      </Said>
    );
  }
  return (
    <View style={styles.root}>
      <PageHead rail={false} title="For tonight" fact={s.ai?.note} />
      <TVFocusGuideView autoFocus style={styles.found}>
        {picks.map((p, i) => {
          const src = artSrc(p.card.poster, 124).src;
          return (
            <View key={p.key} style={styles.root}>
              <View style={styles.oneTop}>
                <View style={styles.onePic}>{src ? <Image source={src} style={styles.oneImage} fadeDuration={0} /> : null}</View>
                <View style={styles.oneSay}>
                  <Text style={styles.oneName} numberOfLines={3}>
                    {p.card.title}
                  </Text>
                  <Text style={styles.oneFacts} numberOfLines={2}>
                    {cardFacts(p.card)}
                  </Text>
                  {p.for.length && p.for.length < everybody ? (
                    <Text style={styles.oneFacts} numberOfLines={2}>
                      {forLine(p.for)}
                    </Text>
                  ) : null}
                </View>
              </View>
              <Text style={styles.oneWhy} numberOfLines={3}>
                {ltr(p.why)}
              </Text>
              <View style={styles.onePlay}>
                <Btn uiId="group.play" ref={i ? undefined : (main as never)} primary={!i} icon="play" label={playLabel(s)} hasTVPreferredFocus={!i && !quiet} onFocusChange={f => f && setOn(i)} onPress={armed(() => g.play(p.key))} />
              </View>
            </View>
          );
        })}
      </TVFocusGuideView>
      <TVFocusGuideView autoFocus style={styles.foundFoot}>
        {other}
      </TVFocusGuideView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1},
  hidden: {opacity: 0},
  title: {color: colors.text, fontSize: 36, lineHeight: 42, fontWeight: '700', letterSpacing: -1},
  sub: {color: colors.textDim, fontSize: 17, lineHeight: 24, maxWidth: 620},
  actions: {flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 18},

  middle: {flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.pageX, paddingVertical: spacing.pageY},
  arc: {width: 320, height: 40, marginBottom: 18},
  titleLobby: {marginBottom: 6},
  titleMiddle: {textAlign: 'center', maxWidth: 760, marginBottom: 6},
  people: {marginTop: 26, maxWidth: 760},
  actionsMiddle: {justifyContent: 'center', marginTop: 24},

  lobby: {flex: 1, flexDirection: 'row', alignItems: 'center', gap: 48, paddingHorizontal: spacing.pageX},
  wish: {flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 38, marginTop: 16, marginBottom: 20},
  wishWord: {color: colors.text, fontSize: 17, lineHeight: 24, fontWeight: '600', marginRight: 14},
  who: {color: colors.textDim, fontSize: fontSize.body, lineHeight: 22, marginTop: 12},
  lobbyCode: {width: 250, alignItems: 'center'},
  qr: {width: QR + 28, height: QR + 28, padding: 14, borderRadius: 22, backgroundColor: colors.white},
  qrWait: {backgroundColor: colors.surface},
  code: {color: colors.text, fontSize: 54, lineHeight: 64, fontWeight: '700', marginTop: 8},
  codeSay: {color: colors.textDim, fontSize: 15, lineHeight: 21, textAlign: 'center'},

  pick: {justifyContent: 'flex-end', paddingHorizontal: spacing.pageX, paddingBottom: 26},
  tonight: {color: colors.text, fontSize: fontSize.body, lineHeight: 22, fontWeight: '600', marginBottom: 6},
  says: {color: colors.text, fontSize: 24, lineHeight: 31, fontWeight: '700', letterSpacing: -0.5, marginTop: 14},
  facts: {color: colors.textDim, fontSize: fontSize.body, lineHeight: 22, maxWidth: 560},
  also: {marginTop: 10},
  alsoTitle: {color: colors.text, fontSize: fontSize.row, lineHeight: 26, fontWeight: '700', marginLeft: spacing.pageX},
  alsoRow: {gap: 12, paddingHorizontal: spacing.pageX, paddingTop: 9, paddingBottom: 27},

  upTo: {flexDirection: 'row', gap: 12},
  moods: {flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 10, maxWidth: 760, marginTop: 26},
  mood: {flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 46, paddingLeft: 18, paddingRight: 11, borderRadius: 14, backgroundColor: colors.surface},
  moodOn: {backgroundColor: colors.chosen},
  moodWord: {fontSize: 17, lineHeight: 23, fontWeight: '600'},

  found: {flexDirection: 'row', gap: 26, paddingHorizontal: spacing.pageX, marginTop: 22},
  foundFoot: {flexDirection: 'row', gap: 10, paddingHorizontal: spacing.pageX, marginTop: 34},
  oneTop: {flexDirection: 'row', gap: 14},
  onePic: {width: 124, height: 186, borderRadius: radius.m, overflow: 'hidden', backgroundColor: colors.picture},
  oneImage: {width: 124, height: 186},
  oneSay: {flex: 1, justifyContent: 'flex-end', gap: 3},
  oneName: {color: colors.text, fontSize: 19, lineHeight: 24, fontWeight: '700', letterSpacing: -0.2},
  oneFacts: {color: colors.textDim, fontSize: 15, lineHeight: 20},
  oneWhy: {color: colors.text, fontSize: fontSize.body, lineHeight: 22, minHeight: 66, marginTop: 10},
  onePlay: {flexDirection: 'row', marginTop: 12},
});
