package com.auroratv.ui.image

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PictureSenseTest {
  private val w = 72
  private val h = 40
  private fun picture(at: (x: Int, y: Int) -> Int) = IntArray(w * h) { at(it % w, it / w) }
  private val night = 0xFF101018.toInt()
  private val face = 0xFFD8A088.toInt()

  @Test fun looksAtTheFace() {
    val right = PictureSense.aim(picture { x, y -> if (x in 50..60 && y in 8..22) face else night }, w, h, .33)
    assertTrue("$right", right > .66)
    val left = PictureSense.aim(picture { x, y -> if (x in 8..18 && y in 8..22) face else night }, w, h, .33)
    assertTrue("$left", left < .34)
  }

  @Test fun aPlainPictureStaysInTheMiddle() {
    val x = PictureSense.aim(picture { _, _ -> night }, w, h, .33)
    assertTrue("$x", x in .15.. .5)
  }

  @Test fun findsWhatIsDrawn() {
    val ink = PictureSense.ink(picture { x, y -> if (x in 18..53 && y in 10..29) -1 else 0 }, w, h)!!
    assertArrayEquals(doubleArrayOf(.25, .75, .75), ink, 1e-9)
    assertNull(PictureSense.ink(IntArray(w * h), w, h))
    assertEquals(1.0, PictureSense.ink(IntArray(w * h) { -1 }, w, h)!![2], 0.0)
  }
}
