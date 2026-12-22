package com.auroratv.ui.rail

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

class RailMathTest {
  @Test fun cssGradientLines() {
    assertArrayEquals(floatArrayOf(0f, 50f, 200f, 50f), RailMath.gradientLine(90.0, 200f, 100f), 1e-3f)
    assertArrayEquals(floatArrayOf(100f, 0f, 100f, 100f), RailMath.gradientLine(180.0, 200f, 100f), 1e-3f)
    // the magic corners: at 45 degrees in a square the line runs corner to corner
    assertArrayEquals(floatArrayOf(0f, 100f, 100f, 0f), RailMath.gradientLine(45.0, 100f, 100f), 1e-3f)
  }

  @Test fun theDriftEasesInAndOut() {
    assertEquals(0.0, RailMath.sinInOut(0.0), 1e-12)
    assertEquals(0.5, RailMath.sinInOut(0.5), 1e-12)
    assertEquals(1.0, RailMath.sinInOut(1.0), 1e-12)
    assertEquals(1.0, RailMath.sinInOut(0.25) + RailMath.sinInOut(0.75), 1e-12)
  }

  @Test fun edgesRoundHalfUp() {
    assertEquals(-340, RailMath.px(-170.0, 2.0))
    assertEquals(4, RailMath.px(2.5, 1.5))
    assertEquals(-2, RailMath.px(-1.5, 1.5))
  }
}
