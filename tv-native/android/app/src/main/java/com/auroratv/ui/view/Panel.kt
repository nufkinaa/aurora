package com.auroratv.ui.view

import android.content.Context
import kotlin.math.abs

/**
 * Whether the app is drawn 1:1. src/canvas.tsx lays it out 960 dp wide and scales it to any other
 * panel; a hardware layer is a picture made before that scale and would come out soft.
 */
internal fun drawnOneToOne(context: Context): Boolean {
  val m = context.resources.displayMetrics
  return abs(m.widthPixels / m.density / 960f - 1f) < 0.01f
}
