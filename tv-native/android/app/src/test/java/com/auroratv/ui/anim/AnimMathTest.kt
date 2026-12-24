package com.auroratv.ui.anim

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class AnimMathTest {
  private val frame = 16_666_667L

  /** Every value until `step` says it is finished, at 60 a second. */
  private fun run(from: Double, step: (Long, Double) -> Double, finished: () -> Boolean): List<Double> {
    val out = ArrayList<Double>()
    var v = from
    while (out.size < 300) {
      v = step(out.size * frame, v)
      out.add(v)
      if (finished()) break
    }
    return out
  }

  @Test fun theEaseIsTheCssOne() {
    val ease = Bezier(0.2, 0.7, 0.2, 1.0)
    assertEquals(0.0, ease.ease(0.0), 0.0)
    assertEquals(1.0, ease.ease(1.0), 0.0)
    // cubic-bezier(0.2, 0.7, 0.2, 1) at half time
    assertEquals(0.925, ease.ease(0.5), 0.005)
    assertEquals(0.3, Bezier(0.5, 0.5, 0.5, 0.5).ease(0.3), 0.0)
  }

  @Test fun aTimingRunsItsLengthFromWhereItWas() {
    val d = AuroraTiming(AuroraTiming.sample(160.0) { it }, 1.0)
    val v = run(0.5, d::step) { d.finished }
    assertEquals(10, v.size) // 160 ms is ten frames
    assertEquals(0.55, v[0], 1e-9) // the first of them moves
    assertEquals(0.75, v[4], 1e-9)
    assertEquals(1.0, v.last(), 0.0)
  }

  @Test fun theFocusSpringOvershootsALittleAndSettles() {
    val d = AuroraSpring(SpringSpec.ofTensionAndFriction(180.0, 14.0), 1.0)
    val v = run(0.0, d::step) { d.finished }
    assertTrue("peak ${v.max()}", v.max() in 1.01..1.03)
    assertTrue("frames ${v.size}", v.size in 22..26)
    assertEquals(1.0, v.last(), 0.0)
  }

  @Test fun theShelfSpringDoesNotOvershoot() {
    val d = AuroraSpring(SpringSpec.ofBouncinessAndSpeed(0.0, 12.0), -272.0)
    val v = run(0.0, d::step) { d.finished }
    assertTrue("peak ${v.min()}", v.min() >= -272.01)
    assertEquals(-272.0, v.last(), 0.0)
  }

  /** A held key gives the shelf a new target every fourth frame: it moves in each of them. */
  @Test fun aShelfUnderAHeldKeyNeverStandsStill() {
    val spec = SpringSpec.ofBouncinessAndSpeed(0.0, 12.0)
    var spring = AuroraSpring(spec, -140.0)
    var at = 0.0
    var still = 0
    for (n in 0 until 60) {
      if (n % 4 == 0) spring = AuroraSpring(spec, -140.0 * (n / 4 + 1))
      val next = spring.step(n * frame, at)
      if (next == at) still++
      at = next
    }
    assertEquals(0, still)
  }

  @Test fun aStallDoesNotThrowTheSpringToItsEnd() {
    val d = AuroraSpring(SpringSpec.ofTensionAndFriction(180.0, 14.0), 1.0)
    d.step(0L, 0.0)
    val late = d.step(2_000_000_000L, 0.0)
    assertTrue("$late", late < 0.9) // two seconds count as 64 ms
  }
}
