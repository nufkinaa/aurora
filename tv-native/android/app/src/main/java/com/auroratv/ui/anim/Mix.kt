package com.auroratv.ui.anim

/** `from` at 0, `to` at 1, held at either end. */
fun mix(t: Double, from: Double, to: Double): Double = from + (to - from) * t.coerceIn(0.0, 1.0)

/** `alpha` applied to a paint that draws at `base`: truncated, as Android does for a view's own alpha. */
fun alpha8(alpha: Double, base: Int = 255): Int = (base * alpha.toFloat()).toInt().coerceIn(0, 255)
