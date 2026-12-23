// Reading a subtitle file, and what is on screen at a moment. What arrives is not always clean WebVTT:
// headers, ids, notes, times without hours or fractions, .srt files whose blank lines went missing, a
// line of ASS. A line that is not read is one nobody sees, so all of those are.

export type Cue = {start: number; end: number; text: string};

const TS = /(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?/;
export const parseTs = (s: string): number | null => {
  const m = TS.exec(s);
  if (!m) return null;
  const mins = +m[2];
  const secs = +m[3];
  if (secs > 59 || (m[1] && mins > 59)) return null;
  return (m[1] ? +m[1] : 0) * 3600 + mins * 60 + secs + (m[4] ? +(m[4].length === 3 ? m[4] : m[4].padEnd(3, '0')) / 1000 : 0);
};

const timing = (line: string): {start: number; end: number} | null => {
  const at = line.indexOf('-->');
  if (at < 0) return null;
  const start = parseTs(line.slice(0, at));
  const end = parseTs(line.slice(at + 3));
  if (start == null || end == null) return null;
  return {start, end};
};

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  lrm: '\u200E',
  rlm: '\u200F',
};
const decodeEntities = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, name: string) => {
    if (name[0] === '#') {
      const n = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : all;
    }
    const v = ENTITIES[name.toLowerCase()];
    return v == null ? all : v;
  });

// The words alone, without the marks of either format. (Most lines have none, and a file has thousands.)
const MARKS = /[<{\\&]/;
const cleanCueText = (raw: string): string => {
  const text = MARKS.test(raw) ? withoutMarks(raw) : raw;
  if (text.indexOf('\n') < 0) return text.trim();
  return text
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean)
    .join('\n');
};
const withoutMarks = (raw: string): string =>
  decodeEntities(
    raw
      .replace(/<[^>]*>/g, '')
      .replace(/\{\\[^}]*\}/g, '')
      .replace(/\\[Nn]/g, '\n')
      .replace(/\\h/g, ' '),
  );

// ASS: the words are everything after the ninth comma.
const assDialogue = (line: string): Cue | null => {
  const m = /^Dialogue:\s*[^,]*,([^,]+),([^,]+),(?:[^,]*,){6}(.*)$/i.exec(line);
  if (!m) return null;
  const start = parseTs(m[1]);
  const end = parseTs(m[2]);
  if (start == null || end == null) return null;
  const text = cleanCueText(m[3]);
  return text ? {start, end, text} : null;
};

// Android lays a line out by the first letter in it: a Hebrew one that begins with "FBI" would go left to
// right, its parts in the wrong order. In a file of such a language a mark in front says which way.
const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/;
const LATIN_FIRST = /^[^A-Za-z\u00C0-\u052F\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC\u200E\u200F]*[A-Za-z\u00C0-\u052F]/;
const markRtl = (cues: Cue[]) => {
  const rtl = cues.filter(c => RTL.test(c.text));
  if (rtl.length * 2 <= cues.length) return;
  for (const c of rtl) {
    if (/[A-Za-z\u00C0-\u052F]/.test(c.text)) c.text = c.text.split('\n').map(l => (RTL.test(l) && LATIN_FIRST.test(l) ? `\u200F${l}` : l)).join('\n');
  }
};

// The signs of a cartoon, taken out of the film by the server: the shapes under them come as the pen's
// moves ("m 0 0 l 1280 0 1280 720"), and each layer of one says its words again.
const DRAWN = /^m(?:\s+-?[\d.]+){2}(?:\s+(?:[mnlbspc]|-?[\d.]+))+$/;
const once = (c: Cue, i: number, all: Cue[]) => {
  for (let j = i - 1; j >= 0 && all[j].start === c.start && all[j].end === c.end; j--) if (all[j].text === c.text) return false;
  return true;
};

const NUMBER = /^\s*\d+\s*$/;
// What begins after an empty line and is nobody's words: the number of the next ones, a note, a time that is none.
const NEXT = /^(?:\s*\d+\s*|(?:WEBVTT|NOTE|STYLE|REGION)(?:\s.*)?|.*-->.*)$/;

export const parseVtt = (raw: string): Cue[] => {
  const out: Cue[] = [];
  if (typeof raw !== 'string' || !raw) return out;
  const lines = (raw.indexOf('\r') < 0 ? raw : raw.replace(/\r\n?/g, '\n')).split('\n');
  let cur: {start: number; end: number} | null = null;
  let body: string[] = [];
  const close = () => {
    if (cur) {
      if (!body[body.length - 1]) body.pop();
      const text = cleanCueText(body.join('\n'));
      if (text && !DRAWN.test(text) && cur.end > cur.start) out.push({start: cur.start, end: cur.end, text});
    }
    cur = null;
    body = [];
  };
  // An empty line does not end the words, what comes next does: a colour can stand alone on its line, above
  // them or between two who speak, and the server takes it out.
  for (const rawLine of lines) {
    const line = rawLine.charCodeAt(0) === 0xfeff ? rawLine.slice(1) : rawLine;
    const above = body[body.length - 1];
    const t = line ? timing(line) : null;
    if (t) {
      // (just above it, after an empty line or a number: its own name)
      if (above && (body[body.length - 2] === '' || NUMBER.test(above))) body.pop();
      close();
      cur = t;
    } else if (!cur) {
      const d = assDialogue(line);
      if (d) out.push(d);
    } else if (!line.trim()) {
      if (above !== '') body.push('');
    } else if (above === '' && body.length > 1 && NEXT.test(line)) close();
    else body.push(line);
  }
  close();
  out.sort((x, y) => x.start - y.start || x.end - y.end);
  markRtl(out);
  return out.filter(once);
};

// (two speakers at once, a sign held over what is said)
const OVERLAP_LOOKBACK = 64;

/** What is on screen at `t` (the person's own shift already taken off), one line each, '' for nothing;
 *  and till when. */
export const cuesAt = (cues: Cue[] | null | undefined, t: number): {text: string; till: number} => {
  if (!cues || !cues.length || !Number.isFinite(t)) return {text: '', till: Infinity};
  let lo = 0;
  let hi = cues.length - 1;
  let last = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].start <= t) {
      last = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  let till = cues[last + 1]?.start ?? Infinity;
  const on: string[] = [];
  for (let i = last; i >= 0 && i > last - OVERLAP_LOOKBACK; i--) {
    const c = cues[i];
    if (t >= c.end) continue;
    till = Math.min(till, c.end);
    if (on[0] !== c.text) on.unshift(c.text);
  }
  return {text: on.join('\n'), till};
};
