package com.auroratv.ui.image

import org.junit.Assert.assertEquals
import org.junit.Test
import kotlin.math.roundToInt

/** The same made-up pictures and the same answers as the website's test/aim.test.js: change one, change both. */
class PictureSenseTest {
  private val w = 384
  private val h = 216
  private val night = rgb(16, 16, 24)

  private fun rgb(r: Int, g: Int, b: Int) = (255 shl 24) or (r shl 16) or (g shl 8) or b
  private fun at(seen: Double = .36, f: (x: Int, y: Int) -> Int) = PictureSense.aim(IntArray(w * h) { f(it % w, it / w) }, w, h, seen)
  private fun person(from: Int, to: Int, x: Int, y: Int) = x in from..to && y in 32..186
  private fun face(x: Int, y: Int) = if (((x shr 2) * 7 + (y shr 2) * 13) % 5 < 2) rgb(120, 70, 55) else rgb(216, 160, 136)
  private fun coat(x: Int, y: Int) = if (((x shr 2) * 5 + (y shr 2) * 3) % 7 < 3) rgb(30, 60, 120) else rgb(70, 110, 190)
  private fun wall(x: Int, y: Int) = (((x shr 2) * 3 + (y shr 2) * 5) % 4).let { rgb(150 + it, 122 + it, 98 + it) }

  @Test fun showsWhatThePictureIsOf() {
    assertEquals(.745, at { x, y -> if (person(264, 323, x, y)) face(x, y) else night }, .001)
    assertEquals(.224, at { x, y -> if (person(48, 107, x, y)) face(x, y) else night }, .001)
    assertEquals(.698, at(.6) { x, y -> if (person(264, 323, x, y)) face(x, y) else night }, .001)
  }

  @Test fun aPlainPictureStaysInTheMiddle() = assertEquals(.5, at { _, _ -> night }, .001)

  /** It showed the wall ("East of Eden"). */
  @Test fun aWallTheColourOfSkinIsNoFace() {
    assertEquals(.5, at { x, y -> if (person(168, 227, x, y)) coat(x, y) else wall(x, y) }, .001)
    assertEquals(.734, at { x, y -> if (person(264, 323, x, y)) coat(x, y) else wall(x, y) }, .001)
  }

  @Test fun ofTwoOneIsShown() =
    assertEquals(.766, at { x, y -> if (person(48, 107, x, y) || person(276, 335, x, y)) coat(x, y) else night }, .001)

  @Test fun theSideThatIsInFocus() =
    assertEquals(.703, at { x, _ ->
      val k = x % 48
      val v = if (x < 192) 60 + (90.0 * (if (k < 24) k else 48 - k) / 24).roundToInt() else if ((x / 24) % 2 == 1) 150 else 60
      rgb(v, v, v)
    }, .001)
}
