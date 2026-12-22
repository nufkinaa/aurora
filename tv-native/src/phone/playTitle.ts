// Play from a list: what is here starts, what is not opens its page with Play pressed.
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {HeroItem} from '../api';
import type {RootStackParamList} from '../navigation';
import {canNavigate} from '../navLock';

export const playTitle = <R extends keyof RootStackParamList>(nav: NativeStackNavigationProp<RootStackParamList, R>, item: HeroItem) => {
  if (!canNavigate(nav as never)) return;
  const copy = item.type !== 'movie' ? null : item.inLibrary || (item.source !== 'stream' ? item.id : null);
  if (copy) nav.push('Player', {id: copy, title: item.title});
  else nav.push('Detail', {item, play: true, save: true});
};
