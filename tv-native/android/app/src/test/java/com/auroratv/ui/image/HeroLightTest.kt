package com.auroratv.ui.image

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class HeroLightTest {
  private val w = 72
  private val h = 40
  private fun picture(at: (Int, Int) -> Int) = IntArray(w * h) { at(it % w, it / w) or (0xff shl 24) }
  private fun light(px: IntArray) = HeroLight.of(px, w, h, .26, .42)
  private fun alpha(p: Int) = p ushr 24
  private fun red(p: Int) = p shr 16 and 255
  private fun blue(p: Int) = p and 255
  private fun List<Int>.at(x: Int, y: Int) = this[y * HeroLight.W + x]

  @Test fun `one colour stays that colour, and it is gone where the picture stands whole`() {
    val l = light(picture { _, _ -> 0x404040 }).toList()
    assertEquals(HeroLight.W * HeroLight.H, l.size)
    for (p in l) assertEquals(0x404040, p and 0xffffff)
    assertTrue(alpha(l.at(40, 10)) > 150)
    assertEquals(0, alpha(l.at(HeroLight.W - 1, 10)))
    assertTrue(alpha(l.at(0, 10)) < alpha(l.at(40, 10))) // (less of it at the page's edge)
  }

  @Test fun `the colours are mirrored where the picture begins`() {
    // blue at the picture's left edge, red further in: blue next to it, red at the page's edge
    val l = light(picture { x, _ -> if (x < w * .3) 0x000080 else 0x800000 }).toList()
    assertTrue(blue(l.at(HeroLight.W - 12, 20)) > red(l.at(HeroLight.W - 12, 20)))
    assertTrue(red(l.at(4, 20)) > blue(l.at(4, 20)))
  }

  @Test fun `words can stand on a white picture's light, and a black one has none`() {
    val white = light(picture { _, _ -> 0xffffff })
    assertTrue(white.maxOf { alpha(it) } <= 80)
    val black = light(picture { _, _ -> 0 })
    for (p in black) assertEquals(0, p and 0xffffff)
  }

  @Test fun `a picture of a few dots is fine`() {
    assertEquals(HeroLight.W * HeroLight.H, HeroLight.of(intArrayOf(-1), 1, 1, .26, .42).size)
    assertEquals(HeroLight.W * HeroLight.H, HeroLight.of(IntArray(6) { -1 }, 3, 2, .26, .42).size)
  }
}
