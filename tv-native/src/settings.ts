// What the TV's Settings and the phone's share: reading and saving the choices, whose recommendations
// come in, and the answers there are to each question about subtitles.
import {useCallback, useEffect, useRef, useState} from 'react';
import {api, HouseholdSettings} from './api';
import {hear, householdChanged, onHouseholdChanged} from './householdLive';
import {readPerson} from './personPrefs';
import {onPersonPrefs, personNow, refreshPerson, setPersonPrefs} from './personSync';
import {loadPrefs, Prefs, PREFS_DEFAULTS, savePrefs} from './storage';
import {SubStyle} from './subStyle';
import {showToast} from './toast';
import {setUsageEnabled} from './usage';

/** The choices now, and `save`: what follows the person goes to their profile, the rest stays on this device. */
export function usePrefs() {
  const [prefs, setPrefs] = useState<Prefs>(() => ({...PREFS_DEFAULTS, ...personNow()}));
  useEffect(() => {
    loadPrefs().then(setPrefs);
    // (a choice made on another device a moment ago is what this page shows, and one made meanwhile repaints it)
    refreshPerson();
    return onPersonPrefs(person => setPrefs(cur => ({...cur, ...person})));
  }, []);
  const save = useCallback((values: Partial<Prefs>) => {
    setPrefs(cur => ({...cur, ...values}));
    const theirs = readPerson(values);
    if (Object.keys(theirs).length) setPersonPrefs(theirs);
    if (Object.keys(values).some(k => !(k in theirs))) savePrefs(values);
    if (values.usageStats !== undefined) setUsageEnabled(values.usageStats);
  }, []);
  return {prefs, save};
}

/** Whose recommendations come in. `on`: false for a child, who has none. */
export function useHouse(profileId: string, on: boolean) {
  const [house, setHouse] = useState<HouseholdSettings | null>(null);
  const said = useRef(house); // by the server, last
  // (an answer that set out before the newest question or press is not what holds now)
  const newest = useRef(0);
  const read = useCallback(() => {
    const n = ++newest.current;
    api
      .householdSettings(profileId)
      .then(r => n === newest.current && setHouse((said.current = r)))
      .catch(() => {});
  }, [profileId]);
  useEffect(() => {
    if (!on) return;
    read();
    // (and again: somebody can be muted from a card while this page waits underneath)
    const off = onHouseholdChanged(() => read());
    return () => {
      off();
      newest.current++;
    };
  }, [read, on]);
  // (`write` tells householdChanged: it is read again, here and by Home's row)
  const tell = async (soon: HouseholdSettings, write: Promise<unknown>) => {
    newest.current++;
    setHouse(soon);
    try {
      await write;
    } catch {
      showToast("Couldn't save that. Try again.");
      setHouse(said.current);
      read();
    }
  };
  const muted = house ? house.people.filter(p => p.muted) : [];
  return {
    house,
    muted,
    recommend: (yes: boolean) => house && tell({...house, on: yes}, api.setHouseholdSettings(profileId, {on: yes}).then(() => householdChanged())),
    hearAgain: (id: string) => house && tell({...house, people: house.people.map(p => (p.id === id ? {...p, muted: false} : p))}, hear(profileId, id, true)),
  };
}

export type Option = {id: string; label: string; sub?: string};
export const LANGS: Option[] = [
  {id: 'he', label: 'Hebrew'},
  {id: 'en', label: 'English'},
  {id: 'ru', label: 'Russian'},
];
export const ANY_LANG: Option = {id: 'any', label: 'Whatever there is'};
export const SIZES: Option[] = [
  {id: 'S', label: 'Small'},
  {id: 'M', label: 'Medium'},
  {id: 'L', label: 'Large'},
  {id: 'XL', label: 'Extra large'},
];
export const COLOURS: Option[] = [
  {id: 'white', label: 'White'},
  {id: 'yellow', label: 'Yellow'},
  {id: 'cyan', label: 'Light blue'},
  {id: 'green', label: 'Green'},
];
// What is behind the words, and how dark it is: one question.
export const BEHIND: Option[] = [
  {id: 'none', label: 'Nothing'},
  {id: 'shadow', label: 'A soft shadow'},
  {id: 'outline', label: 'A dark outline'},
  {id: 'box-25', label: 'A faint box'},
  {id: 'box-50', label: 'A light box'},
  {id: 'box-75', label: 'A dark box'},
  {id: 'box-100', label: 'A black box'},
];
export const behindOf = (look: SubStyle) => (look.subBg === 'box' ? `box-${look.subOpacity}` : look.subBg);
export const behindPrefs = (id: string): Partial<SubStyle> => {
  const [subBg, dark] = id.split('-') as [SubStyle['subBg'], string?];
  return dark ? {subBg, subOpacity: Number(dark) as SubStyle['subOpacity']} : {subBg};
};
