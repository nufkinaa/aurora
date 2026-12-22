package com.auroratv.ui.image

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
}
