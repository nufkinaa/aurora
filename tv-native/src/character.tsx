// Aurora's own faces (tools/faces), each known by the one emoji a profile stores. With `alive` it blinks now and then.
import React, {useEffect, useRef, useState} from 'react';
import {Animated, Image, ImageSourcePropType, PixelRatio} from 'react-native';
import {Character, FACES} from './faceList';
import {useCalm} from './play/anim';

const plain = (s?: string | null) => String(s || '').replace(/\uFE0F/g, '');
const byId = new Map(FACES.map(f => [plain(f.id), f]));
export const characterOf = (emoji?: string | null): Character | null => byId.get(plain(emoji)) || null;

// (React Native looks an asset up again for every picture that is drawn)
const pictures = new Map<number, ImageSourcePropType>();
const pictureOf = (asset: number) => {
  let p = pictures.get(asset);
  if (!p) pictures.set(asset, (p = Image.resolveAssetSource(asset)));
  return p;
};

type Pic = {of: Character; size: number};
const boxOf = (size: number) => ({position: 'absolute', width: size, height: size}) as const;
const Still = ({of, size}: Pic) => <Image source={pictureOf(size * PixelRatio.get() > 140 ? of.art : of.small)} style={boxOf(size)} fadeDuration={0} />;

export default function CharacterPic({of, size, alive = false}: Pic & {alive?: boolean}) {
  return alive ? <Alive of={of} size={size} /> : <Still of={of} size={size} />;
}
// (only one that would move asks the system whether it may)
const Alive = (p: Pic) => (useCalm() ? <Still {...p} /> : <Living key={p.of.name} {...p} />);

function Living({of, size}: Pic) {
  const box = boxOf(size);
  const lid = useRef(new Animated.Value(0)).current;
  const [ready, setReady] = useState(false); // (the closed eyes are there)
  useEffect(() => {
    if (!ready) return;
    let next: ReturnType<typeof setTimeout>;
    const to = (toValue: number, delay: number) => Animated.timing(lid, {toValue, delay, duration: 1, useNativeDriver: true, isInteraction: false});
    const blink = () => {
      const once = [to(1, 0), to(0, 130)];
      Animated.sequence(Math.random() < 0.25 ? [...once, to(1, 140), to(0, 130)] : once).start();
      next = setTimeout(blink, 2200 + Math.random() * 3600);
    };
    next = setTimeout(blink, 350); // (hello)
    return () => {
      clearTimeout(next);
      lid.stopAnimation();
    };
  }, [ready, lid]);
  return (
    <>
      <Image source={of.art} style={box} fadeDuration={0} />
      <Animated.Image source={of.shut} style={[box, {opacity: lid}]} fadeDuration={0} onLoad={() => setReady(true)} />
    </>
  );
}
