// Blur-up placeholders — the site's public/js/blur.js, for the TV.
//
// A GET that says `X-Blur: 1` (api.ts request) gets one extra top-level field
// beside its answer: `_blur`, a map of picture address → a 16-pixel-wide WebP
// of that picture as a data: URI, about 150 bytes each (src/lib/blurup.js on
// the server). They are kept here, by address, so anything that draws a
// picture can ask for its placeholder without being handed it.
//
// THE KEY IS THE ADDRESS AS THE SERVER WROTE IT in the JSON — item.cover,
// item.poster, item.backdrop — not the absolute URL imgSrc() makes of it.
const map = new Map<string, string>();
const MAX = 3000;

/** Takes `_blur` out of an answer (so no screen ever sees it) and keeps it. */
export const takeBlur = <T>(body: T): T => {
  const b = body as unknown as {_blur?: Record<string, unknown>} | null;
  if (!b || typeof b !== 'object' || !b._blur) return body;
  try {
    for (const [u, uri] of Object.entries(b._blur)) {
      if (typeof uri !== 'string' || !uri.startsWith('data:image/')) continue;
      map.delete(u); // (sent again: Home's, which came first of all, would be the first to go)
      map.set(u, uri);
    }
    // oldest out first: a Map keeps the order things were put in
    if (map.size > MAX) for (const k of [...map.keys()].slice(0, map.size - MAX)) map.delete(k);
  } catch {}
  delete b._blur;
  return body;
};

export const blurOf = (u: string | null | undefined): string | null => (u && map.get(u)) || null;

// The pictures drawn last, by absolute address. One of those is in the image
// pipeline's memory and appears within a frame, so a card that shows it again
// (rows mount their cards as they scroll) skips the placeholder, and nobody
// fetches it ahead. That memory is a quarter of what Android gives the app:
// some 120 posters. (It was "ever drawn in this run": after a long walk, or
// once the memory had been emptied for a film, cards came back as dark tiles.)
const HELD = 120;
const drawn = new Set<string>();
export const wasDrawn = (uri: string) => drawn.has(uri);
export const markDrawn = (uri: string) => {
  drawn.delete(uri); // (a Set keeps the order things were put in)
  drawn.add(uri);
  if (drawn.size > HELD) for (const oldest of drawn) return void drawn.delete(oldest);
};
/** The pipeline's memory has been emptied. */
export const forgetDrawn = () => drawn.clear();
