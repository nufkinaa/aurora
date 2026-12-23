package com.auroratv.ui.row

import com.auroratv.ui.anim.SpringSpec
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RowMathTest {
  @Test fun theTrackKeepsOneCardOnTheLeft() {
    assertEquals(0.0, RowMath.slideTarget(0, 136.0, 1, 14), 0.0)
    assertEquals(0.0, RowMath.slideTarget(1, 136.0, 1, 14), 0.0)
    assertEquals(-272.0, RowMath.slideTarget(3, 136.0, 1, 14), 0.0)
  }

  @Test fun theTrackStopsWithItsLastCardAtTheRight() {
    assertEquals(-14 * 136.0, RowMath.slideTarget(15, 136.0, 1, 14), 0.0)
    assertEquals(-14 * 136.0, RowMath.slideTarget(19, 136.0, 1, 14), 0.0)
    assertEquals(0.0, RowMath.slideTarget(3, 136.0, 1, 0), 0.0) // all of it fits
  }

  @Test fun aSlideIsOverOnceNothingMoreOfItIsSeen() {
    val slide = Slide(SpringSpec.ofBouncinessAndSpeed(0.0, 12.0), -272.0)
    var at = -136.0
    var before = at
    var frames = 0
    while (!slide.finished) {
      before = at
      at = slide.step(frames++ * 16_666_667L, at)
      assertTrue(at <= before)
    }
    assertEquals(-272.0, at, 0.0)
    assertEquals(-272.0, before, 0.1) // (it does not jump there)
    assertTrue("frames $frames", frames in 30..40) // the spring's own end: 58
  }

  @Test fun aCardThatHasPassedMelts() {
    assertEquals(1f, RowMath.passed(84.0, 84.0, 136.0), 0f)
    assertEquals(1f, RowMath.passed(900.0, 84.0, 136.0), 0f)
    assertEquals(0.5f, RowMath.passed(84.0 - 0.4 * 136.0, 84.0, 136.0), 0.01f)
    assertEquals(0f, RowMath.passed(84.0 - 136.0, 84.0, 136.0), 0f)
    assertEquals(1f, RowMath.passed(0.0, 84.0, 0.0), 0f) // no geometry yet
  }

  @Test fun aSlotKnowsItsCardByItsLeftEdge() {
    assertEquals(0, RowMath.indexOfLeft(84.0, 84.0, 136.0, 20))
    assertEquals(7, RowMath.indexOfLeft(84.0 + 7 * 136.0 + 1.5, 84.0, 136.0, 20)) // a dp or so off
    assertEquals(19, RowMath.indexOfLeft(84.0 + 30 * 136.0, 84.0, 136.0, 20))
    assertEquals(0, RowMath.indexOfLeft(0.0, 84.0, 136.0, 20))
    assertEquals(0, RowMath.indexOfLeft(500.0, 84.0, 0.0, 20)) // no geometry yet
  }

  @Test fun theShelfGoesWhereTheCardWithTheFocusIsNotWhereItsViewWas() {
    val a = RowAim()
    assertNull(a.focused(764.0)) // no geometry yet
    assertNull(a.rest())
    a.step = 136.0
    a.contentLeft = 84.0
    a.count = 8
    a.most = 6
    assertEquals(-4 * 136.0, a.focused(84.0 + 5 * 136)!!, 0.0) // the slot of card 5 has the focus…
    a.most = 2
    assertEquals(-2 * 136.0, a.rest()!!, 0.0) // …the shelf became shorter, and rests with its last card at the right…
    assertNull(a.drawn(84.0 + 5 * 136))
    assertEquals(0.0, a.drawn(84.0)!!, 0.0) // …and is laid out as the first card
    assertNull(a.drawn(84.0))
  }

  @Test fun recycledSlotsArePaintedFromLeftToRight() {
    val lefts = intArrayOf(1224, 1360, 272, 408, 408, 544)
    val o = PaintOrder()
    assertEquals(3, o.at(6, 3)) // its own order until begin
    o.begin(6) { lefts[it] }
    assertEquals(listOf(2, 3, 4, 5, 0, 1), (0 until 6).map { o.at(6, it) })
    assertEquals(4, o.at(5, 4)) // a child has gone since
    o.begin(2) { lefts[it + 1] }
    assertEquals(listOf(1, 0), (0 until 2).map { o.at(2, it) })
  }
}
