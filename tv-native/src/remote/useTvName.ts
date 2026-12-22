// This TV's name, kept current: the household can give it one here, and a phone can too.
import {useEffect, useState} from 'react';
import {loadDevice, onTvName, tvName} from './identity';

export const useTvName = () => {
  const [name, setName] = useState<string | null>(tvName());
  useEffect(() => {
    let live = true;
    loadDevice().then(d => live && setName(d.name));
    const off = onTvName(n => setName(n));
    return () => {
      live = false;
      off();
    };
  }, []);
  return name;
};
