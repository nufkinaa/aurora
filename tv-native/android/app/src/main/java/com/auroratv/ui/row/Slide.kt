package com.auroratv.ui.row

import com.auroratv.ui.anim.AuroraSpring
import com.auroratv.ui.anim.SpringSpec

/**
 * One slide of a shelf, or of Home's page. The spring needs 23 more frames for its last tenth of a pixel, each
 * of which draws every card once more: the slide is over there.
 */
class Slide(spec: SpringSpec, private val to: Double) {
  private val spring = AuroraSpring(spec, to)
  var finished = false
    private set

  /** One frame: where it stands now, given where it stood. */
  fun step(frameTimeNanos: Long, current: Double): Double {
    val at = spring.step(frameTimeNanos, current)
    finished = Math.abs(to - at) < UNSEEN
    return if (finished) to else at
  }

  private companion object {
    const val UNSEEN = 0.05 // dp
  }
}
