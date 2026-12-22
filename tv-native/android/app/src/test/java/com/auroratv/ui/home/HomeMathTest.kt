package com.auroratv.ui.home

import org.junit.Assert.assertEquals
import org.junit.Test

class HomeMathTest {
  @Test fun theColumnsMarkedChildren() {
    assertEquals(HomeMath.TOP, HomeMath.markerOf("aurora-col-top"))
    assertEquals(12, HomeMath.markerOf("aurora-col-row-12"))
    for (other in listOf(null, "", "aurora-col-row-", "aurora-col-row-x", "aurora-col-row--1", "something")) {
      assertEquals(HomeMath.NONE, HomeMath.markerOf(other))
    }
  }

  @Test fun whereAFocusChangeSlidesTo() {
    val targets = doubleArrayOf(0.0, -210.0, 1.0)
    assertEquals(0.0, HomeMath.targetFor(targets, HomeMath.TOP), 0.0)
    assertEquals(-210.0, HomeMath.targetFor(targets, 1), 0.0)
    // not measured yet, off the end, not marked: no slide
    for (m in listOf(2, 3, HomeMath.NONE)) assertEquals(Double.NaN, HomeMath.targetFor(targets, m), 0.0)
  }
}
