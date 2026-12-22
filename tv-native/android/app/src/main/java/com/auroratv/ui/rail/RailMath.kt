package com.auroratv.ui.rail

import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.sin

object RailMath {
  /** Easing.inOut(Easing.sin): one leg of a glow's drift. */
  fun sinInOut(t: Double): Double {
    fun ease(x: Double) = 1 - cos((x * Math.PI) / 2)
    return if (t < 0.5) ease(t * 2) / 2 else 1 - ease((1 - t) * 2) / 2
  }

  /** The line `[x0, y0, x1, y1]` of a CSS `linear-gradient(<angle>deg, …)` over a `w` × `h` box. */
  fun gradientLine(angle: Double, w: Float, h: Float): FloatArray {
    val r = Math.toRadians(angle)
    val half = (abs(w * sin(r)) + abs(h * cos(r))) / 2
    val dx = (sin(r) * half).toFloat()
    val dy = (cos(r) * half).toFloat()
    return floatArrayOf(w / 2 - dx, h / 2 + dy, w / 2 + dx, h / 2 - dy)
  }

  /** Yoga's pixel grid for an edge: half up. */
  fun px(dp: Double, density: Double): Int = floor(dp * density + 0.5).toInt()
}
