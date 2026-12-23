// Choose together: everybody says yes or no to the same films, each on their own phone, and what they all like
// wins. The room is there the moment the page opens; the page draws the step the room is in (useGroup.ts has
// the talking, ../group the pages). Going back leaves the page, not the room: coming back lands in it.
import React, {useCallback, useEffect, useState} from 'react';
import {View} from 'react-native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import {screenOf, playsHere, GroupCard} from '../../groupPick';
import {groupApi, playTarget} from '../../groupPickApi';
import {routeFor, waitingFor} from '../../groupPickTv';
import {canNavigate} from '../../navLock';
import {showToast} from '../../toast';
import {useGroup} from '../../useGroup';
import {useRouteShown} from '../../useRouteShown';
import {Found, Lobby, Mood, Result} from '../group/Pages';
import {Clock, FIRST, Said, Seats, useColours} from '../group/Room';
import {AddSheet, CodeSheet} from '../group/Sheets';
import VoteDeck from '../group/VoteDeck';
import type {PhoneStackParamList} from '../navigation';
import Btn from '../ui/Btn';
import Empty from '../ui/Empty';
import Menu, {MenuLines} from '../ui/Menu';
import {useSideways} from '../ui/Hero';
import Top from '../ui/Top';

export default function GroupPick({navigation, route}: NativeStackScreenProps<PhoneStackParamList, 'GroupPick'>) {
  const start = useCallback(
    (card: GroupCard) => {
      const to = routeFor(playTarget(card), card);
      if (!to || !navigation.isFocused()) return;
      if (to.screen === 'Player') navigation.replace('Player', to.params);
      else navigation.replace('Detail', {item: to.params.item as never, save: true});
    },
    [navigation],
  );
  const g = useGroup(route.params?.code || undefined, start, 'voter');
  const {session: s, run, leave} = g;
  useRouteShown(!!s || !!g.failed);
  const colours = useColours();
  const [sheet, setSheet] = useState<null | 'add' | 'code'>(null);
  const [menu, setMenu] = useState<MenuLines | null>(null);
  const [again, setAgain] = useState<number | null>(null); // "Change my mood": the round it is said again for
  const host = !!s?.you?.host;
  const step = g.step === 'vibed' && again != null && again === s?.ai?.round ? 'vibe' : g.step;

  // the cards have the whole screen
  const stage = step === 'swipe' && !g.failed;
  const beside = useSideways();
  useEffect(() => navigation.setParams({stage}), [navigation, stage]);
  const notice = stage ? s?.notice : undefined;
  useEffect(() => {
    if (notice) showToast(notice);
  }, [notice]);

  const close = (all: boolean) => {
    leave(all);
    if (navigation.canGoBack()) navigation.goBack();
  };
  const more = (lines: MenuLines) =>
    setMenu([
      ...lines,
      {label: 'Leave', icon: 'out', uiId: 'group.leave', onPress: () => close(false)},
      host && (s?.members.length || 0) > 1 && {label: 'Close the room for everybody', icon: 'close', uiId: 'group.end', danger: true, onPress: () => close(true)},
    ]);
  const add: MenuLines[number] = {label: 'Add a title', icon: 'plus', uiId: 'group.add', onPress: () => setSheet('add')};
  const films: MenuLines[number] = {label: 'Answer movies instead', icon: 'film', uiId: 'group.swipe', onPress: () => run('again', groupApi.again)};
  const dots = (lines: MenuLines) => <Btn icon="more" says="More" uiId="group.more" onPress={() => more(lines)} />;
  const letAurora = () => run('ai', groupApi.ai);

  const page = () => {
    if (g.failed === 'closed') return <Empty title="That room is closed" text="Ask for a new code, or start your own." action={{label: 'Start one here', onPress: () => g.begin()}} style={MIDDLE} />;
    if (g.failed) return <Empty title="Can't reach Aurora" text="Check your connection, or give it a moment." action={{label: 'Try again', onPress: () => g.begin()}} style={MIDDLE} />;
    if (step === 'closed') return <Empty title="This room is closed" text={g.closedBecause} action={{label: 'Start a new one', onPress: () => g.begin()}} style={MIDDLE} />;
    if (step === 'lobby' || !s) return <Lobby g={g} s={s} guest={s ? !host : !!route.params?.code} colours={colours} onCode={() => setSheet('code')} onMore={() => more([add])} />;
    const people = <Seats s={s} colours={colours} />;
    const clock = <Clock s={s} receivedAt={g.receivedAt} />;
    switch (step) {
      case 'swipe':
        return <VoteDeck key={s.round} s={s} receivedAt={g.receivedAt} colours={colours} canUndo={g.canUndo} onVote={g.vote} onUndo={g.undo} onAdd={() => setSheet('add')} onLeave={() => close(false)} />;
      case 'waiting':
        return (
          <Said
            title={waitingFor(s, 'done')}
            under={clock}
            foot={
              <>
                {host ? <Btn primary wide label="Show it now" uiId="group.finish" busy={g.busy === 'finish'} onPress={() => run('finish', groupApi.finish)} style={FIRST} /> : null}
                {host ? <Btn wide label="One more minute" uiId="group.extend" busy={g.busy === 'extend'} onPress={() => run('extend', groupApi.extend)} /> : null}
                {!host && g.canUndo ? <Btn label="Undo" uiId="group.undo" onPress={g.undo} /> : null}
                {dots([host && g.canUndo && {label: 'Undo', icon: 'replay', uiId: 'group.undo', onPress: g.undo}, add])}
              </>
            }>
            <View style={PEOPLE}>{people}</View>
          </Said>
        );
      case 'result':
        return <Result g={g} s={s} onMore={more} />;
      case 'nomatch':
        return (
          <Said
            title="No match this time"
            under="Nobody said yes to the same one."
            foot={
              <>
                <Btn primary wide label="More movies" uiId="group.again" busy={g.busy === 'again'} onPress={() => run('again', groupApi.again)} style={g.options?.ai && FIRST} />
                {g.options?.ai ? <Btn wide label="Let Aurora choose" uiId="group.ai" busy={g.busy === 'ai'} onPress={letAurora} /> : null}
                {dots([])}
              </>
            }
          />
        );
      case 'vibe':
        return <Mood key={s.ai?.round} g={g} s={s} colours={colours} said={() => setAgain(null)} onMore={() => more([films])} />;
      case 'vibed':
        return (
          <Said
            title={waitingFor(s, 'vibed')}
            under={clock}
            foot={
              <>
                {host ? <Btn primary wide label="Don't wait" uiId="group.ask" busy={g.busy === 'ask'} onPress={() => run('ask', groupApi.ask)} style={FIRST} /> : null}
                <Btn wide label="Change my mood" uiId="group.vibe.change" onPress={() => setAgain(s.ai?.round ?? null)} />
                {dots([films])}
              </>
            }>
            <View style={PEOPLE}>{people}</View>
          </Said>
        );
      case 'thinking':
        return (
          <Said busy title="Aurora is choosing" under="From what each of you likes, and the mood you are in.">
            <View style={PEOPLE}>{people}</View>
          </Said>
        );
      case 'ai':
        return <Found g={g} s={s} onMore={all => more(all ? [films] : [])} />;
      case 'chosen': {
        const c = s.chosen!;
        if (playsHere(s, g.pressedHere() === c.key)) return <Said busy title={c.card.title} under="Starting" />;
        const there = screenOf(s);
        return (
          <Said
            title={c.card.title}
            under={`${c.by} pressed Play. ${there ? (there.app === 'tv' ? 'Look at the TV.' : 'Look at the big screen.') : 'Enjoy.'}`}
            foot={<Btn primary label="Done" uiId="group.leave" onPress={() => navigation.canGoBack() && navigation.goBack()} />}
          />
        );
      }
    }
  };
  return (
    <View style={FILL}>
      {page()}
      {stage ? null : <Top bare={beside} />}
      {menu ? <Menu lines={menu} onClose={() => setMenu(null)} /> : null}
      {sheet === 'code' ? <CodeSheet join={g.join} onParty={({party, ...to}) => canNavigate(navigation) && navigation.replace('Player', {...to, party} as never)} onClose={() => setSheet(null)} /> : null}
      {sheet === 'add' && s ? <AddSheet code={s.code} onAdded={g.refresh} onClose={() => setSheet(null)} /> : null}
    </View>
  );
}

const FILL = {flex: 1} as const;
const PEOPLE = {marginTop: 40} as const;
const MIDDLE = {flex: 1, justifyContent: 'center'} as const;
