package com.auroratv.ui.row

/**
 * Where a shelf rests: at the card that has the focus. The slots are recycled, so a view can be given the focus
 * a moment before it is laid out as another card (a film just begun comes in first, drawn by a slot that stood
 * further on): then the shelf goes to where the card is, not to where its view was.
 */
class RowAim {
  var step = 0.0
  var lead = 1
  var contentLeft = 0.0
  var count = 0
  var most = Int.MAX_VALUE
  private var at = -1

  /** The focus has come to the slot whose left edge stands at `left` (dp): the slide to it, or null without geometry. */
  fun focused(left: Double): Double? {
    if (!(step > 0)) return null
    at = RowMath.indexOfLeft(left, contentLeft, step, count)
    return RowMath.slideTarget(at, step, lead, most)
  }

  /** The slot with the focus is drawn at `left`: a slide only if it stands for another card by now. */
  fun drawn(left: Double): Double? = if (!(step > 0) || RowMath.indexOfLeft(left, contentLeft, step, count) == at) null else focused(left)

  fun reset() {
    step = 0.0
    lead = 1
    contentLeft = 0.0
    count = 0
    most = Int.MAX_VALUE
    at = -1
  }
}
