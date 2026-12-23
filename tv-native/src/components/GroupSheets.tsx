// The two panels of "Choose together": somebody else's code, and a title one wants in.
import React, {useEffect, useRef, useState} from 'react';
import {Image, StyleSheet, View} from 'react-native';
import Field from './Field';
import Line from './Line';
import Sheet, {Say, Wrong} from './Sheet';
import {artSrc} from '../api';
import {codeOk, GroupSearchHit, tidyCode} from '../groupPick';
import {groupApi} from '../groupPickApi';
import theme from '../theme';
import {showToast} from '../toast';
import {NOBODY, wrongOf} from '../useGroup';

export function CodeSheet({join, onClose}: {join: (code: string) => Promise<string | null>; onClose: () => void}) {
  const [text, setText] = useState('');
  const [wrong, setWrong] = useState('');
  const asking = useRef(false);
  const now = useRef(''); // what stands there: it may be corrected while an answer is awaited
  const go = async (code: string) => {
    now.current = code;
    if (asking.current || code.length < 4) return;
    if (!codeOk(code)) return setWrong(NOBODY); // (an O or a 1: no code has them)
    asking.current = true;
    const no = await join(code);
    asking.current = false;
    if (!no) onClose();
    else if (now.current === code) setWrong(no);
    else go(now.current);
  };
  return (
    <Sheet title="Type their code" sub="The four letters on the other screen." onClose={onClose}>
      <Field
        value={text}
        accessibilityLabel="Code"
        placeholder="K7MQ"
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={4}
        returnKeyType="go"
        style={styles.code}
        onChangeText={v => {
          const code = tidyCode(v);
          setText(code);
          setWrong('');
          go(code);
        }}
        onSubmitEditing={() => go(text)}
      />
      {wrong ? <Wrong>{wrong}</Wrong> : null}
    </Sheet>
  );
}

export function AddSheet({code, onAdded, onClose}: {code: string; onAdded: () => void; onClose: () => void}) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<GroupSearchHit[] | null>(null);
  const [wrong, setWrong] = useState('');
  const [added, setAdded] = useState<Record<string, boolean>>({});
  const words = q.trim();
  useEffect(() => {
    setWrong('');
    // (what is there stays while more is typed; "Nothing" was said of the words before)
    setHits(h => (words && h?.length ? h : null));
    if (!words) return;
    let live = true;
    const t = setTimeout(() => {
      groupApi.search(code, words).then(
        r => live && setHits(r.results || []),
        e => {
          if (!live) return;
          setHits(null);
          setWrong(wrongOf(e));
        },
      );
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [words, code]);
  const add = async (h: GroupSearchHit) => {
    if (h.inDeck || added[h.key]) return;
    setAdded(a => ({...a, [h.key]: true}));
    try {
      await groupApi.add(code, {id: h.id, imdbId: h.imdbId, type: h.type, title: h.title, year: h.year, poster: h.poster});
      onAdded();
    } catch (e) {
      setAdded(a => ({...a, [h.key]: false}));
      showToast(wrongOf(e));
    }
  };
  return (
    <Sheet title="Add a title" sub="It counts as your yes." width={400} onClose={onClose}>
      <View style={styles.search}>
        <Field value={q} onChangeText={setQ} accessibilityLabel="A movie or a show" placeholder="A movie or a show" autoCorrect={false} returnKeyType="search" maxLength={80} />
      </View>
      {hits?.map(h => {
        const src = artSrc(h.poster, 34).src;
        return (
          <Line
            key={h.key}
            label={h.title}
            sub={[h.type === 'show' ? 'Show' : 'Movie', h.year].filter(Boolean).join(', ')}
            value={h.inDeck || added[h.key] ? 'In' : 'Add'}
            leading={<View style={styles.pic}>{src ? <Image source={src} style={styles.image} fadeDuration={0} /> : null}</View>}
            leadingW={34}
            onPress={() => add(h)}
          />
        );
      })}
      {hits && !hits.length ? <Say>{`Nothing called “${words}”.`}</Say> : null}
      {wrong ? <Wrong>{wrong}</Wrong> : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  code: {fontSize: 28, fontWeight: '700', textAlign: 'center'},
  search: {marginBottom: 6},
  pic: {width: 34, height: 46, borderRadius: 6, overflow: 'hidden', backgroundColor: theme.colors.picture},
  image: {width: 34, height: 51},
});
