package com.auroratv.ui.anim

/**
 * `Animated.timing` on the native driver: the curve sampled at 60 a second, played by the frame's
 * time. It starts from the value the last frame left, and its first frame is already one step on: the
 * platform's way (the first frame shows the start once more) shows a press a frame later.
 */
class AuroraTiming(private val frames: DoubleArray, private val to: Double) {
  private var start = -1L
  private var from = 0.0
  var finished = false
    private set

  /** One frame: the value now, given the value before it. */
  fun step(frameTimeNanos: Long, current: Double): Double {
    if (start == -1L) {
      start = frameTimeNanos - FRAME_NS
      from = current
    }
    val ms = (frameTimeNanos - start) / 1_000_000
    val i = Math.round(ms / FRAME_MS).toInt()
    if (i < 0 || finished) return current
    if (i >= frames.size - 1) {
      finished = true
      return to
    }
    return from + frames[i] * (to - from)
  }

  companion object {
    private const val FRAME_MS = 1000.0 / 60.0
    private const val FRAME_NS = 16_666_667L

    /** The curve `easing` over `ms`. */
    fun sample(ms: Double, easing: (Double) -> Double): DoubleArray {
      val n = Math.round(ms / FRAME_MS).toInt()
      return DoubleArray(n + 1) { easing(if (it == n) 1.0 else it.toDouble() / n) }
    }
  }
}
