// Reading a subtitle file, and what is on screen at a moment. What arrives is not always clean WebVTT:
// headers, ids, notes, times without hours or fractions, .srt files whose blank lines went missing, a
// line of ASS. A line that is not read is one nobody sees, so all of those are.

export type Cue = {start: number; end: number; text: string};

const TS = /(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?/;
export const parseTs = (s: string): number | null => {
  const m = TS.exec(s);
  if (!m) return null;
  const mins = parseInt(m[2], 10);
  const secs = parseInt(m[3], 10);
  if (secs > 59 || (m[1] && mins > 59)) return null;
  return (
    (m[1] ? parseInt(m[1], 10) : 0) * 3600 +
    mins * 60 +
    secs +
    (m[4] ? parseInt(m[4].padEnd(3, '0'), 10) / 1000 : 0)
  );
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

// The words alone, without the marks of either format.
const cleanCueText = (raw: string): string =>
  decodeEntities(
    raw
      .replace(/<[^>]*>/g, '')
      .replace(/\{\\[^}]*\}/g, '')
      .replace(/\\[Nn]/g, '\n')
      .replace(/\\h/g, ' '),
  )
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean)
    .join('\n');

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

export const parseVtt = (raw: string): Cue[] => {
  const out: Cue[] = [];
  if (typeof raw !== 'string' || !raw) return out;
  const lines = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  let cur: {start: number; end: number} | null = null;
  let body: string[] = [];
  const close = () => {
    if (cur) {
      const text = cleanCueText(body.join('\n'));
      if (text && cur.end > cur.start) out.push({start: cur.start, end: cur.end, text});
    }
    cur = null;
    body = [];
  };
  for (const rawLine of lines) {
    const line = rawLine.replace(/^\uFEFF/, '');
    const t = timing(line);
    if (t) {
      // (the blank line before it went missing: the number just above is the next one's)
      if (cur && body.length && /^\s*\d+\s*$/.test(body[body.length - 1])) body.pop();
      close();
      cur = t;
      continue;
    }
    if (!line.trim()) {
      close();
      continue;
    }
    if (cur) {
      body.push(line);
      continue;
    }
    const d = assDialogue(line);
    if (d) out.push(d);
  }
  close();
  out.sort((x, y) => x.start - y.start || x.end - y.end);
  return out;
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
