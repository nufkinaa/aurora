// When something happened, in plain words. Pure (the website's sinceWords, settings/lines.js).
const DAY = 86400000;
export const sinceWords = (at: number, now = Date.now()): string => {
  if (!at) return '';
  const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(now) - midnight(at)) / DAY);
  if (now - at < 5 * 60000) return 'just now';
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return `on ${new Date(at).toLocaleDateString('en', {weekday: 'long'})}`;
  if (days < 14) return 'last week';
  if (days < 60) return `${Math.round(days / 7)} weeks ago`;
  return `in ${new Date(at).toLocaleDateString('en', {month: 'long', year: 'numeric'})}`;
};
export const capital = (s: string) => s.replace(/^./, c => c.toUpperCase());
