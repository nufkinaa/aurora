// A title's page with no connection: what is on this phone of it plays; without that it waits.
import React from 'react';
import {StyleSheet, View} from 'react-native';
import {pushPhone} from '../nav';
import Empty from '../ui/Empty';
import Pic from '../ui/Pic';
import {colors, radius} from '../theme';
import {code, inOrder} from './hereRules';
import {isWatched} from './storage';
import type {Saved} from './store';

/** What there is on this phone of a title: the film, or the show's episodes; and the one that is next. */
export function copiesOfTitle(all: Saved[], ids: {id?: string | null; showId?: string | null}) {
  const done = all.filter(c => c.state === 'done');
  const film = done.find(c => c.id === ids.id && c.season == null) || null;
  const eps = film ? [] : done.filter(c => c.season != null && !!c.showId && (c.showId === ids.id || c.showId === ids.showId)).sort(inOrder);
  return {film, eps, next: film || eps.find(e => !isWatched(e)) || eps[0] || null};
}

const W = 168;
type Props = {title: string; cover?: string | null; copies: ReturnType<typeof copiesOfTitle>; onRetry: () => void};
export default function RestTitle({title, cover, copies: {film, eps, next}, onRetry}: Props) {
  const text = film ? "It's on this device, so it plays." : eps.length ? (eps.length === 1 ? 'One episode is on this device.' : `${eps.length} episodes are on this device.`) : "It isn't on this device, so it waits for the connection.";
  const retry = {label: 'Try again', uiId: 'saved.rest.retry', onPress: onRetry};
  return (
    <View style={s.root}>
      <Empty
        picture={
          <View style={s.pic}>
            <Pic from={[next?.coverFile && `file://${next.coverFile}`, cover, next?.cover]} width={W} name={title} radius={radius.picture} />
          </View>
        }
        title={title}
        text={text}
        action={next ? {label: film ? 'Play' : `Play ${code(next)}`, uiId: 'saved.rest.play', onPress: () => pushPhone('OfflinePlayer', {id: next.id})} : {label: "What's on this device", uiId: 'saved.rest.open', onPress: () => pushPhone('Downloads')}}
        other={retry}
      />
    </View>
  );
}

const s = StyleSheet.create({
  root: {flex: 1, justifyContent: 'center'},
  pic: {width: W, height: W * 1.5, marginBottom: 14, borderRadius: radius.picture, backgroundColor: colors.picture},
});
