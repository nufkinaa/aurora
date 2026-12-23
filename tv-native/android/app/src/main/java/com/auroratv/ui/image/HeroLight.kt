package com.auroratv.ui.image

import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * The light a title's large picture throws behind the words beside it (the website's public/js/hero.js
 * flowOf): the colours of its left side, mirrored so that they meet where it ends, with no shape left in
 * them. Worked out once per picture into a few dots, which the box stretches; nothing is blurred on it.
 */
object HeroLight {
  const val W = 96
  const val H = 48
  /** How much of the view's width it lies over. */
  const val OVER = .62

  private const val COLS = 4
  private const val ROWS = 8
  private const val TAKEN = .6 // (of the picture's width)
  private const val VIVID = 1.35

  private fun smooth(t: Double): Double {
    val k = t.coerceIn(0.0, 1.0)
    return k * k * (3 - 2 * k)
  }

  /** `left`: where the picture begins, `whole`: over how much of its own width it comes in. Answers W x H of ARGB. */
  fun of(px: IntArray, w: Int, h: Int, left: Double, whole: Double): IntArray {
    val cells = Array(ROWS * COLS) { i ->
      val y0 = i / COLS * h / ROWS
      val y1 = max(y0 + 1, (i / COLS + 1) * h / ROWS)
      val far = COLS - 1 - i % COLS
      val x0 = (far * TAKEN * w / COLS).toInt()
      val x1 = max(x0 + 1, ((far + 1) * TAKEN * w / COLS).toInt())
      mean(px, w, x0, min(w, x1), min(h - 1, y0), min(h, y1))
    }
    // a picture with a dark edge gives all its light, a bright one only as much as words can stand on
    val edge = luma(mean(px, w, 0, max(1, (w * .28).toInt()), 0, h))
    val strength = minOf(.8, 80 / (edge + 1), 175 / (cells.maxOf { luma(it) } + 1)).coerceAtLeast(.3)
    // how much of each cell reaches a dot: so much for its column, so much for its row
    val across = DoubleArray(W * COLS) { i -> reach((i / COLS + .5) / W * COLS - (i % COLS + .5), .5) }
    val down = DoubleArray(H * ROWS) { i -> reach((i / ROWS + .5) / H * ROWS - (i % ROWS + .5), .72) }
    val out = IntArray(W * H)
    val rgb = DoubleArray(3)
    for (y in 0 until H) for (x in 0 until W) {
      val u = (x + .5) / W
      val v = (y + .5) / H
      rgb.fill(0.0)
      var sum = 0.0
      for (i in cells.indices) {
        val k = across[x * COLS + i % COLS] * down[y * ROWS + i / COLS]
        sum += k
        for (c in 0..2) rgb[c] += cells[i][c] * k
      }
      val grey = luma(rgb) / sum
      val at = u * OVER
      val shown = smooth((at - left) / (1 - left) / whole)
      // (less of it at the page's edge and at its foot, and none where the picture itself stands)
      val a = strength * (1 - .3 * max(0.0, 1 - at / .4)) * (1 - .5 * max(0.0, (v - .6) / .4)) * (1 - shown)
      var argb = (a * 255).roundToInt()
      for (c in 0..2) argb = argb shl 8 or (grey + (rgb[c] / sum - grey) * VIVID).roundToInt().coerceIn(0, 255)
      out[y * W + x] = argb
    }
    return out
  }

  private fun reach(d: Double, wide: Double) = exp(-(d * d) / wide)

  private fun luma(c: DoubleArray) = .3 * c[0] + .59 * c[1] + .11 * c[2]

  private fun mean(px: IntArray, w: Int, x0: Int, x1: Int, y0: Int, y1: Int): DoubleArray {
    val sum = DoubleArray(3)
    for (y in y0 until y1) for (x in x0 until x1) {
      val p = px[y * w + x]
      for (c in 0..2) sum[c] += (p shr (16 - 8 * c) and 255).toDouble()
    }
    val n = max(1, (x1 - x0) * (y1 - y0))
    for (c in 0..2) sum[c] /= n.toDouble()
    return sum
  }
}
