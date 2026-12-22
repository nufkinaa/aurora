// What Settings makes of the server's answers.

/** The upload's answer: {profile: {avatarImage}}, or the profile itself. */
export const photoAnswer = (text: string): string | null => {
  try {
    const r = JSON.parse(text);
    return (r?.profile || r)?.avatarImage || null;
  } catch {
    return null;
  }
};

export type SessionRow = {key: string; kind?: string; current?: boolean; lastSeenAt?: number; device?: {device?: string | null; os?: string | null; browser?: string | null} | string | null};
export type DeviceLine = {label: string; keys: string[]; at: number; current: boolean};
const real = (s?: string | null) => (s && s !== 'Other' ? s : '');
const nameOf = ({device: d, kind}: SessionRow): string => {
  const known = d && typeof d === 'object' ? d : {};
  const os = real(known.os);
  if (kind === 'tv') return 'Aurora on a TV';
  if (kind === 'phone') return `Aurora app${os ? ` on ${os}` : ''}`;
  const where = os || real(known.device);
  if (real(known.browser)) return `${known.browser}${where ? ` on ${where}` : ''}`;
  return where || (typeof d === 'string' && d) || 'Another device';
};
/** One line per device: one that signed in many times is one device to a person. This one first. */
export const groupDevices = (rows: SessionRow[]): DeviceLine[] => {
  const by = new Map<string, DeviceLine>();
  for (const r of rows) {
    const label = nameOf(r);
    const g = by.get(label) || {label, keys: [], at: 0, current: false};
    if (r.current) g.current = true;
    else g.keys.push(r.key);
    g.at = Math.max(g.at, r.lastSeenAt || 0);
    by.set(label, g);
  }
  return [...by.values()].sort((a, b) => Number(b.current) - Number(a.current) || b.at - a.at);
};
