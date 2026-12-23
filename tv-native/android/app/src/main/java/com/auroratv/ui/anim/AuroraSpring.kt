package com.auroratv.ui.anim

/** A spring as `Animated.spring` names it, turned into stiffness and damping (mass 1) by its own rules. */
class SpringSpec(val stiffness: Double, val damping: Double) {
  companion object {
    fun ofTensionAndFriction(tension: Double, friction: Double) =
      SpringSpec((tension - 30) * 3.62 + 194, (friction - 8) * 3 + 25)

    // React Native's SpringConfig.js, fromBouncinessAndSpeed
    fun ofBouncinessAndSpeed(bounciness: Double, speed: Double): SpringSpec {
      fun lerp(t: Double, a: Double, b: Double) = t * b + (1 - t) * a
      fun noBounce(t: Double) = when {
        t <= 18 -> 0.0007 * Math.pow(t, 3.0) - 0.031 * Math.pow(t, 2.0) + 0.64 * t + 1.28
        t <= 44 -> 0.000044 * Math.pow(t, 3.0) - 0.006 * Math.pow(t, 2.0) + 0.36 * t + 2
        else -> 0.00000045 * Math.pow(t, 3.0) - 0.000332 * Math.pow(t, 2.0) + 0.1078 * t + 5.84
      }
      val b = bounciness / 1.7 / 20 * 0.8
      val tension = 0.5 + speed / 1.7 / 20 * (200 - 0.5)
      return ofTensionAndFriction(tension, lerp(2 * b - b * b, noBounce(tension), 0.01))
    }
  }
}

/**
 * `Animated.spring` on the native driver. It starts from the value the last frame left, at rest: a
 * new target while moving is a new spring. As in [AuroraTiming] the first frame is already one step on:
 * otherwise a shelf under a held key stands still for one frame in four.
 */
class AuroraSpring(private val spec: SpringSpec, private val to: Double) {
  private var from = 0.0
  private var position = 0.0
  private var velocity = 0.0
  private var time = 0.0
  private var last = -1L
  val finished get() = Math.abs(velocity) <= REST && Math.abs(to - position) <= REST

  /** One frame: the value now, given the value before it. */
  fun step(frameTimeNanos: Long, current: Double): Double {
    val ms = frameTimeNanos / 1_000_000
    if (last < 0) {
      from = current
      position = current
      last = ms - FRAME_MS
    }
    if (!finished) {
      time += Math.min((ms - last) / 1000.0, MAX_STEP_SEC)
      move()
      if (finished) {
        position = to
        velocity = 0.0
      }
    }
    last = ms
    return position
  }

  /** The damped oscillator at [time], in closed form. */
  private fun move() {
    val omega0 = Math.sqrt(spec.stiffness)
    val zeta = spec.damping / (2 * omega0)
    val x0 = to - from
    if (zeta < 1) {
      val omega1 = omega0 * Math.sqrt(1.0 - zeta * zeta)
      val envelope = Math.exp(-zeta * omega0 * time)
      val sin = Math.sin(omega1 * time)
      val cos = Math.cos(omega1 * time)
      val pull = zeta * omega0 * x0
      position = to - envelope * (pull / omega1 * sin + x0 * cos)
      velocity = zeta * omega0 * envelope * (sin * pull / omega1 + x0 * cos) - envelope * (cos * pull - omega1 * x0 * sin)
    } else {
      val envelope = Math.exp(-omega0 * time)
      position = to - envelope * (x0 + omega0 * x0 * time)
      velocity = envelope * time * x0 * omega0 * omega0
    }
  }

  private companion object {
    const val REST = 0.001
    const val FRAME_MS = 16L
    const val MAX_STEP_SEC = 0.064
  }
}
