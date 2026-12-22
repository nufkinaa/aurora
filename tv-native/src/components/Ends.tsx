// "ends 22:41": when a film started now would be over. It follows the clock by itself.
import React, {useEffect, useState} from 'react';
import {StyleProp, Text, TextStyle} from 'react-native';
import {endsWords} from '../when';

const EVERY_MS = 20000;
export default function Ends({seconds, style}: {seconds: number; style?: StyleProp<TextStyle>}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), EVERY_MS);
    return () => clearInterval(t);
  }, []);
  return <Text style={style}>{endsWords(seconds, now)}</Text>;
}
