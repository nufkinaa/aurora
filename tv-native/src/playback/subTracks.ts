// Subtitle and sound tracks: their names, and which subtitles go on by themselves.
import {bestTrackIndex, langCode, langOf, Lang, normPick, SubPick, trackRank} from '../lang';

// (what is not here is shown as its code, in capitals)
const NAMES: Record<string, string> = {
  en: 'English', eng: 'English', he: 'Hebrew', heb: 'Hebrew', iw: 'Hebrew', fr: 'French', fre: 'French', fra: 'French',
  de: 'German', ger: 'German', deu: 'German', es: 'Spanish', spa: 'Spanish', it: 'Italian', ita: 'Italian',
  ja: 'Japanese', jpn: 'Japanese', ko: 'Korean', kor: 'Korean', ru: 'Russian', rus: 'Russian',
  pt: 'Portuguese', por: 'Portuguese', zh: 'Chinese', chi: 'Chinese', zho: 'Chinese', hi: 'Hindi', hin: 'Hindi',
  ar: 'Arabic', ara: 'Arabic', tr: 'Turkish', tur: 'Turkish', pl: 'Polish', pol: 'Polish', nl: 'Dutch',
  dut: 'Dutch', nld: 'Dutch', sv: 'Swedish', swe: 'Swedish', no: 'Norwegian', nor: 'Norwegian', nb: 'Norwegian',
  nob: 'Norwegian', nn: 'Norwegian', nno: 'Norwegian', da: 'Danish',
  dan: 'Danish', fi: 'Finnish', fin: 'Finnish', cs: 'Czech', cze: 'Czech', ces: 'Czech', hu: 'Hungarian',
  hun: 'Hungarian', el: 'Greek', gre: 'Greek', ell: 'Greek', th: 'Thai', tha: 'Thai', uk: 'Ukrainian',
  ukr: 'Ukrainian', ro: 'Romanian', rum: 'Romanian', ron: 'Romanian', fa: 'Persian', per: 'Persian', fas: 'Persian',
  id: 'Indonesian', ind: 'Indonesian', vi: 'Vietnamese', vie: 'Vietnamese', ta: 'Tamil', tam: 'Tamil',
  te: 'Telugu', tel: 'Telugu', ms: 'Malay', may: 'Malay', msa: 'Malay', tl: 'Filipino', fil: 'Filipino', tgl: 'Filipino',
  bg: 'Bulgarian', bul: 'Bulgarian', hr: 'Croatian', hrv: 'Croatian', sr: 'Serbian', srp: 'Serbian',
  sk: 'Slovak', slo: 'Slovak', slk: 'Slovak', sl: 'Slovenian', slv: 'Slovenian', et: 'Estonian', est: 'Estonian',
  lv: 'Latvian', lav: 'Latvian', lt: 'Lithuanian', lit: 'Lithuanian', is: 'Icelandic', ice: 'Icelandic', isl: 'Icelandic',
  ca: 'Catalan', cat: 'Catalan', eu: 'Basque', baq: 'Basque', eus: 'Basque', gl: 'Galician', glg: 'Galician',
  be: 'Belarusian', bel: 'Belarusian', ka: 'Georgian', geo: 'Georgian', kat: 'Georgian', hy: 'Armenian', arm: 'Armenian', hye: 'Armenian',
  ml: 'Malayalam', mal: 'Malayalam', kn: 'Kannada', kan: 'Kannada', mr: 'Marathi', mar: 'Marathi', pa: 'Punjabi', pan: 'Punjabi',
  km: 'Khmer', khm: 'Khmer', lo: 'Lao', lao: 'Lao', my: 'Burmese', bur: 'Burmese', mya: 'Burmese', ne: 'Nepali', nep: 'Nepali',
  si: 'Sinhala', sin: 'Sinhala', mn: 'Mongolian', mon: 'Mongolian', ku: 'Kurdish', kur: 'Kurdish', af: 'Afrikaans', afr: 'Afrikaans',
  sw: 'Swahili', swa: 'Swahili',
  bn: 'Bengali', ben: 'Bengali', ur: 'Urdu', urd: 'Urdu', yi: 'Yiddish', yid: 'Yiddish', am: 'Amharic', amh: 'Amharic',
  sq: 'Albanian', alb: 'Albanian', sqi: 'Albanian', mk: 'Macedonian', mac: 'Macedonian', mkd: 'Macedonian',
  bs: 'Bosnian', bos: 'Bosnian', kk: 'Kazakh', kaz: 'Kazakh', az: 'Azerbaijani', aze: 'Azerbaijani',
  uz: 'Uzbek', uzb: 'Uzbek', lat: 'Latin', la: 'Latin', cy: 'Welsh', wel: 'Welsh', cym: 'Welsh', ga: 'Irish', gle: 'Irish',
};
const NO_LANGUAGE = /^(und|mis|zxx|mul|unk|unknown|none|qaa)$/i;
const KNOWN_NAMES: readonly string[] = Object.values(NAMES).map(n => n.toLowerCase());

export const langName = (tag: unknown): string => {
  if (typeof tag !== 'string') return '';
  const raw = tag.trim();
  if (!raw || NO_LANGUAGE.test(raw)) return '';
  const code = raw.toLowerCase().split(/[-_]/)[0];
  if (Object.prototype.hasOwnProperty.call(NAMES, code)) return NAMES[code];
  if (/^[a-z]{2,3}$/.test(code)) return NO_LANGUAGE.test(code) ? '' : code.toUpperCase();
  if (KNOWN_NAMES.includes(raw.toLowerCase())) return raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase();
  return '';
};

// Words in the name of a sound track that say nothing to a viewer, and capitals that do (a dub's kind).
const TECH = /^(?:stereo|mono|surround|dual|\d(?:\.\d)?(?:ch)?|\d+ch|ch|channels?|aac(?:-?lc)?|he-?aac|ac-?3|e-?ac-?3|ddp?\+?(?:\d(?:\.\d)?)?|dolby|digital|plus|dts(?:-?hd)?|hd|ma|hra|es|x|truehd|true|atmos|flac|pcm|lpcm|opus|vorbis|mp[23]|lossless|\d+\s*kbps|kbps|\d+k|audio|track|sound|stream|default|main|#?\d+)$/i;
const KEEP_CAPS = /^(?:AD|SDH|MVO|DVO|AVO|VO|DUB|DUBBED|ORIGINAL)$/;
const allTech = (s: string) => {
  const words = s.split(/[\s,/|·:;()[\]{}_]+/).filter(Boolean);
  // "DTS-HD" and "E-AC-3" are one word to TECH; "AC3-5.1" is two
  const techWord = (w: string) => TECH.test(w) || (w.includes('-') && w.split('-').every(p => !p || TECH.test(p)));
  return words.length > 0 && words.every(techWord);
};
// The mark of whoever made the file.
const releaseTag = (s: string) => {
  if (/\s/.test(s)) return false;
  if (/^[[(].*[\])]$/.test(s)) return true;
  if (/^[A-Za-z0-9]+(?:[._-][A-Za-z0-9]+)+$/.test(s) && !/^\d+(?:\.\d+)?$/.test(s)) return true;
  return /^[A-Z0-9]{2,10}$/.test(s) && !KEEP_CAPS.test(s) && /[A-Z]/.test(s);
};

/** What a track's own title adds to its language: "Commentary", but not "Stereo" or "English". */
export const audioTitleExtra = (title: unknown, lang: string, tag?: unknown): string => {
  const t = typeof title === 'string' ? title.trim() : '';
  if (!t || allTech(t) || releaseTag(t)) return '';
  // the language said again, alone or with technical words ("English 5.1")
  let rest = t;
  const names = [lang, typeof tag === 'string' ? tag.trim() : ''].filter(Boolean);
  for (const n of names) rest = rest.replace(new RegExp(`(^|[^a-z])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[^a-z]|$)`, 'gi'), '$1');
  rest = rest.replace(/^[\s\-–—·:,|/()[\]]+|[\s\-–—·:,|/()[\]]+$/g, '');
  if (!rest || allTech(rest)) return '';
  return t;
};

type AudioLike = {index: number; language?: string | null; title?: string | null; label?: string | null; original?: boolean; side?: boolean; sound?: string};

export const audioLabel = (t: AudioLike): string => {
  const lang = langName(t.language);
  const extra = audioTitleExtra(t.title, lang, t.language);
  if (lang && extra) return extra.toLowerCase().includes(lang.toLowerCase()) ? extra : `${lang} · ${extra}`;
  return lang || extra || `Track ${t.index + 1}`;
};
/** A dub's name: the server's when it sends one. */
export const audioName = (t: AudioLike): string => {
  const l = typeof t.label === 'string' ? t.label.trim() : '';
  return l || audioLabel(t);
};
/** Beside its name: whether it is the film's own language, where there are others, and how good it is. */
export const audioSub = (t: AudioLike, all: AudioLike[]): string | null =>
  t.side ? null : [t.original && all.some(x => !x.original) ? 'Original' : '', t.sound || ''].filter(Boolean).join(' · ') || null;
/** Its name where nothing stands beside it: told from the others of that name by its sound. */
export const audioFull = (t: AudioLike, all: AudioLike[]): string => {
  const name = audioName(t);
  return t.sound && all.some(x => x.index !== t.index && audioName(x) === name) ? `${name} · ${t.sound}` : name;
};

type SubLike = {
  label: string;
  url: string;
  lang?: string;
  embedded?: boolean;
  forced?: boolean;
  sdh?: boolean;
  // (made for this very file)
  star?: boolean;
};
export type Track<T extends SubLike = SubLike> = T & {key: string};

const GENERIC_LABEL = /^(?:track\s*\d*|subtitles?|subs?|text\s*\d*|\d+)$/i;

/** The server's name, except where that names no language and the track does. */
export const subLabel = (t: SubLike, i: number): string => {
  const label = typeof t.label === 'string' ? t.label.trim() : '';
  if (label && !GENERIC_LABEL.test(label)) return label;
  const name = langName(t.lang);
  if (name) return `${name}${t.forced ? ' (Forced)' : t.sdh ? ' (SDH)' : ''}`;
  return label || `Track ${i + 1}`;
};

/** Within one language: whole ones, then those for the deaf, then signs only; of equals the one that is timed for
 *  this very file. (lang.ts bestTrackIndex, for every language.) */
export const byBest = (a: SubLike, b: SubLike): number => trackRank(a) - trackRank(b) || Number(!!b.star) - Number(!!a.star);

/** One for each file, with a `key` of its own that never changes when more tracks arrive: what is on
 *  is known by it. */
export const buildTracks = <T extends SubLike>(subs: T[]): Track<T>[] => {
  const seen = new Map<string, number>();
  const out: Track<T>[] = [];
  const urls = new Set<string>();
  for (const [i, t] of subs.entries()) {
    if (!t || !t.url || urls.has(t.url)) continue;
    urls.add(t.url);
    const base = subLabel(t, i);
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    const shown = n > 1 ? `${base} (${n})` : base;
    out.push({...t, label: shown, key: shown});
  }
  return out;
};

// The person's settings, and this device's memory of a choice made by hand.
export type PickPrefs = {
  subsDefault: boolean;
  subLang: string;
  // the language after it ('none': any)
  subLang2?: string;
  lastSubSet: boolean;
  lastSubLang: string | null;
  lastSubLabel: string | null;
  lastSubProfile: string | null;
};

/** The last choice made by hand, as a language or "off"; null for none. The profile's own memory first;
 *  this device's only when it was made by the person who is watching, or one person's "Off" would
 *  switch the subtitles off for everyone. */
export const rememberedPick = (prefs: PickPrefs, profileId: string | null | undefined, profileSub?: string | null): SubPick | null => {
  const fromProfile = normPick(profileSub);
  if (fromProfile) return fromProfile;
  if (!prefs.lastSubSet || !profileId || prefs.lastSubProfile !== profileId) return null;
  if (!prefs.lastSubLang && !prefs.lastSubLabel) return 'off';
  return langOf({lang: prefs.lastSubLang, label: prefs.lastSubLabel});
};

type AutoPick = {
  /** the track to switch on, -1 for none */
  index: number;
  /** a language that would win if a track in it arrived: they keep arriving after the start, and the
   *  pick follows them until someone picks by hand */
  upgradeTo: Lang | null;
  why: 'off' | 'remembered' | 'setting' | 'first' | 'none' | 'subs-off';
};

/** Which one goes on by itself: the last choice made by hand ("off" stays off; a language finds its best
 *  track again), else the settings (the language chosen, then the one after it), else the first there is. */
export const autoPick = (
  tracks: SubLike[],
  prefs: PickPrefs,
  profileId: string | null | undefined,
  profileSub?: string | null,
): AutoPick => {
  const last = rememberedPick(prefs, profileId, profileSub);
  if (last === 'off') return {index: -1, upgradeTo: null, why: 'off'};
  let upgradeTo: Lang | null = null;
  if (last) {
    const i = bestTrackIndex(tracks, last);
    if (i >= 0) return {index: i, upgradeTo: null, why: 'remembered'};
    upgradeTo = last;
  }
  if (!prefs.subsDefault) return {index: -1, upgradeTo, why: 'subs-off'};
  const want = langCode(prefs.subLang);
  if (want) {
    const i = bestTrackIndex(tracks, want);
    if (i >= 0) return {index: i, upgradeTo, why: 'setting'};
    upgradeTo = upgradeTo || want;
    const next = bestTrackIndex(tracks, langCode(prefs.subLang2));
    if (next >= 0) return {index: next, upgradeTo, why: 'setting'};
  }
  if (!tracks.length) return {index: -1, upgradeTo, why: 'none'};
  // (the best track of the first one's language, not simply the first)
  const firstLang = langOf(tracks[0]);
  const name = langName(tracks[0].lang);
  const best = firstLang
    ? bestTrackIndex(tracks, firstLang)
    : tracks.reduce((b, t, i) => (name && langName(t.lang) === name && byBest(t, tracks[b]) < 0 ? i : b), 0);
  return {index: best, upgradeTo, why: 'first'};
};

/** What a fresh pick changes: the first one everything, a later one only ever on, or to a better track;
 *  never off by itself, except away from a track that failed (`curUsable`). */
export const followPick = (o: {first: boolean; cur: string | null; curUsable: boolean; pickKey: string | null}): {
  change: boolean;
  key: string | null;
  announce: boolean;
} => {
  if (o.first) return {change: true, key: o.pickKey, announce: false};
  if (o.pickKey === o.cur) return {change: false, key: o.cur, announce: false};
  const curBad = !!o.cur && !o.curUsable;
  if (!o.pickKey) return curBad ? {change: true, key: null, announce: false} : {change: false, key: o.cur, announce: false};
  return {change: true, key: o.pickKey, announce: !curBad};
};

export const hasLang = (tracks: SubLike[] | null | undefined, lang: string | null | undefined): boolean =>
  bestTrackIndex(tracks || [], lang) >= 0;
