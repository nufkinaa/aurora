// The small pictures over the marker. The server cuts one every `interval` seconds and packs them into
// sheets of cols by rows (GET /api/scrub/:id): which tile of which sheet a second is, and which sheets
// to have ready.

export type ScrubIndex = {
  interval: number;
  w: number;
  h: number;
  cols: number;
  rows: number;
  count: number;
  sheets: string[];
};

type Tile = {
  /** which picture (0 … count-1) */
  i: number;
  /** which sheet it is on */
  sheet: number;
  /** its top-left corner on that sheet, in sheet pixels */
  x: number;
  y: number;
};

const posInt = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 && Math.floor(n) === n ? n : null;
};

/** The server's answer; null = no pictures, and the time stands alone. */
export const readScrubIndex = (answer: unknown): ScrubIndex | null => {
  if (!answer || typeof answer !== 'object') return null;
  const a = answer as Record<string, unknown>;
  if (a.ready !== true || Number(a.v) !== 1) return null;
  const interval = Number(a.interval);
  if (!Number.isFinite(interval) || interval <= 0) return null;
  const w = posInt(a.w);
  const h = posInt(a.h);
  const cols = posInt(a.cols);
  const rows = posInt(a.rows);
  const count = posInt(a.count);
  if (!w || !h || !cols || !rows || !count) return null;
  if (!Array.isArray(a.sheets) || !a.sheets.length) return null;
  const sheets = a.sheets.filter((s): s is string => typeof s === 'string' && s.length > 0);
  if (sheets.length !== a.sheets.length) return null;
  // every picture must be on a sheet that exists
  if (sheets.length < Math.ceil(count / (cols * rows))) return null;
  return {interval, w, h, cols, rows, count, sheets};
};

/** The picture for second `t`. */
export const tileAt = (index: ScrubIndex, t: number): Tile => {
  const raw = Math.round((Number.isFinite(t) ? t : 0) / index.interval);
  const i = Math.max(0, Math.min(index.count - 1, raw));
  const per = index.cols * index.rows;
  const sheet = Math.floor(i / per);
  const k = i % per;
  return {i, sheet, x: (k % index.cols) * index.w, y: Math.floor(k / index.cols) * index.h};
};

/** The box a picture is seen through at this width, and where the whole sheet stands behind it. */
export const tileLayout = (index: ScrubIndex, t: number, displayW: number) => {
  const tile = tileAt(index, t);
  const scale = displayW / index.w;
  return {
    tile,
    boxW: displayW,
    boxH: Math.round(index.h * scale),
    left: -tile.x * scale,
    top: -tile.y * scale,
    sheetW: index.cols * index.w * scale,
    sheetH: index.rows * index.h * scale,
  };
};

/** Its left edge: centred on the marker, kept inside the line. */
export const thumbLeft = (pct: number, trackW: number, boxW: number): number => {
  const p = Math.max(0, Math.min(1, Number.isFinite(pct) ? pct : 0));
  const want = p * trackW - boxW / 2;
  return Math.max(0, Math.min(Math.max(0, trackW - boxW), want));
};

/** Sheets had ready: each is 13 MB once decoded. */
export const WARM_SHEETS = 3;
export const WARM_SHEETS_LOW_RAM = 2;

/** The sheet of second `t` first, then the one it moves towards (forward when unknown), then the other. */
export const sheetsToWarm = (index: ScrubIndex, t: number, dir: number, max: number): number[] => {
  const here = tileAt(index, t).sheet;
  const ahead = dir < 0 ? -1 : 1;
  const order = [here, here + ahead, here - ahead, here + 2 * ahead, here - 2 * ahead];
  const out: number[] = [];
  for (const s of order) {
    if (out.length >= max) break;
    if (s >= 0 && s < index.sheets.length && !out.includes(s)) out.push(s);
  }
  return out;
};

/** Not ready at the start: asked once more after this long. */
export const SCRUB_REASK_MS = 60000;
