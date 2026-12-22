package com.auroratv.ui.row

/** The shelf's arithmetic, in dp. */
object RowMath {
  /** Where the track rests with card `index` focused, `lead` cards left of it, and never past `most` cards. */
  fun slideTarget(index: Int, step: Double, lead: Int, most: Int): Double = -Math.max(0, Math.min(index - lead, most)) * step

  /** Which card a slot shows, from its laid-out left edge; clamped to `[0, count)` when count is known (> 0). */
  fun indexOfLeft(left: Double, contentLeft: Double, step: Double, count: Int): Int {
    if (!(step > 0)) return 0
    val i = Math.floor((left - contentLeft) / step + 0.5)
    val hi = if (count > 0) (count - 1).toDouble() else Int.MAX_VALUE.toDouble()
    return Math.min(hi, Math.max(0.0, i)).toInt()
  }
}
