// What the TV's Settings and the phone's share: reading and saving the choices, whose recommendations
// come in, and the answers there are to each question about subtitles.
import {useCallback, useEffect, useRef, useState} from 'react';
import {api, HouseholdSettings} from './api';
import {householdChanged} from './householdLive';
import {PERSON_KEYS, PersonKey} from './personPrefs';
import {onPersonPrefs, personNow, refreshPerson, setPersonPref} from './personSync';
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
  const now = useRef(prefs);
  now.current = prefs;
  const save = useCallback((values: Partial<Prefs>) => {
    const next = {...now.current, ...values};
    now.current = next;
    setPrefs(next);
    const keys = Object.keys(values) as (keyof Prefs)[];
    for (const k of keys) if ((PERSON_KEYS as string[]).includes(k)) setPersonPref(k as PersonKey, values[k] as never);
    if (keys.some(k => !(PERSON_KEYS as string[]).includes(k))) savePrefs(next);
    if (values.usageStats !== undefined) setUsageEnabled(values.usageStats);
  }, []);
  return {prefs, save};
}

/** Whose recommendations come in. `on`: false for a child, who has none. */
export function useHouse(profileId: string, on: boolean) {
  const [house, setHouse] = useState<HouseholdSettings | null>(null);
  useEffect(() => {
    let live = true;
    if (on) {
      api
        .householdSettings(profileId)
        .then(r => live && setHouse(r))
        .catch(() => {});
    }
    return () => {
      live = false;
    };
  }, [profileId, on]);
  const tell = async (body: {on?: boolean; muted?: string[]}, soon: HouseholdSettings) => {
    const before = house!;
    setHouse(soon);
    try {
      setHouse(await api.setHouseholdSettings(profileId, body));
      householdChanged(); // Home's row follows
    } catch {
      setHouse(before);
      showToast("Couldn't save that. Try again.");
    }
  };
  const muted = house ? house.people.filter(p => p.muted) : [];
  return {
    house,
    muted,
    recommend: (yes: boolean) => house && tell({on: yes}, {...house, on: yes}),
    hearAgain: (id: string) => house && tell({muted: muted.filter(p => p.id !== id).map(p => p.id)}, {...house, people: house.people.map(p => (p.id === id ? {...p, muted: false} : p))}),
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
