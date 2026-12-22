package com.auroratv.ui.row

/**
 * The shelf's card slots are recycled, so they are children in SLOT order; they must be painted from
 * left to right, because a lit card's shadow falls ON its left neighbour and UNDER its right one.
 */
class PaintOrder {
  private var lefts = IntArray(0)
  private var order = IntArray(0)
  /** How many children [order] was made for; -1 = never. */
  private var n = -1

  /** The children are about to be drawn: fix their order. */
  fun begin(count: Int, leftOf: (Int) -> Int) {
    if (lefts.size < count) {
      lefts = IntArray(count)
      order = IntArray(count)
    }
    for (i in 0 until count) lefts[i] = leftOf(i)
    for (i in 0 until count) {
      var j = i
      while (j > 0 && lefts[order[j - 1]] > lefts[i]) {
        order[j] = order[j - 1]
        j--
      }
      order[j] = i
    }
    n = count
  }

  /** The child painted at `position`; its own order until [begin], or when the count has changed since. */
  fun at(count: Int, position: Int): Int = if (count == n && position in 0 until n) order[position] else position
}
