package com.auroratv.ui.row

/** The shelf's arithmetic, in dp. */
object RowMath {
  /** Where the track rests with card `index` focused, `lead` cards left of it, and never past `most` cards. */
  fun slideTarget(index: Int, step: Double, lead: Int, most: Int): Double = -Math.max(0, Math.min(index - lead, most)) * step

  /** How much of a card is left to see when its left edge stands at `x`: all of it from the row's start on,
   *  nothing once it has gone most of a card past it. It melts into whatever is behind the row. */
  fun passed(x: Double, contentLeft: Double, step: Double): Float {
    if (!(step > 0) || x >= contentLeft - 1) return 1f
    val t = Math.max(0.0, 1 - (contentLeft - x) / (step * GONE))
    return (t * t * (3 - 2 * t)).toFloat()
  }

  private const val GONE = 0.8

  /** Which card a slot shows, from its laid-out left edge; clamped to `[0, count)` when count is known (> 0). */
  fun indexOfLeft(left: Double, contentLeft: Double, step: Double, count: Int): Int {
    if (!(step > 0)) return 0
    val i = Math.floor((left - contentLeft) / step + 0.5)
    val hi = if (count > 0) (count - 1).toDouble() else Int.MAX_VALUE.toDouble()
    return Math.min(hi, Math.max(0.0, i)).toInt()
  }
}
