// Where a scrolling page must stand so that the FOCUSED thing is not on the
// screen's edge. Pure: the numbers only (components/KeepInView.tsx does the
// measuring and the scrolling).
//
// Android brings a focused view "just into view": after a DOWN the row you
// landed on sits flush against the bottom of the panel, its ring on the last
// pixels (and off the picture on a set that overscans), and the row before it
// is sliced by the top edge on the way back up. A TV keeps what matters inside
// the safe area — 27dp top and bottom on a 540dp panel
// (developer.android.com/design/ui/tv/guides/styles/layouts).
//
//   cur        where the page is scrolled to now
//   y, h       the focused box, in the scrolling content
//   viewport   the height of the window onto the content
//   top        air to keep above the box (room for its section's heading too)
//   bottom     air to keep below it
//
// Returns the offset to scroll to, or null when the box already stands inside
// the margins (so a move inside the page scrolls nothing).
export function keepInViewTarget(cur: number, y: number, h: number, viewport: number, top: number, bottom: number): number | null {
  // the page may not be further up than this (or the box's foot is too low)…
  const least = Math.max(0, y + h + bottom - viewport);
  // …nor further down than this (or its head is too high)
  const most = Math.max(0, y - top);
  let to = cur;
  // A box taller than the room between the margins cannot satisfy both: its
  // head wins — what is read first is shown first.
  if (least > most) to = most;
  else if (cur < least) to = least;
  else if (cur > most) to = most;
  return to === cur ? null : to;
}
