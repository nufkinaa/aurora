package com.auroratv.ui.home

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The light under Home's large picture while a trailer runs in it: 120 seconds of film, a step every 60 ms. */
class FilmLightTest {
  private val long = 120_000.0
  private val light = FilmLight()

  /** From `from` on: every place it is drawn at, and none before the last. A word every two seconds: the film began at `zero`. */
  private fun run(from: Long, to: Long, zero: Long? = null): Double {
    var last = light.share(from)
    for (t in from..to step 60) {
      if (zero != null && (t - from) % 1980 == 0L) light.word(1, (t - zero).toDouble(), long, true, t)
      val p = light.share(t)
      assertTrue("$last to $p at $t", p >= last)
      last = p
    }
    return light.share(to)
  }

  @Test
  fun `by itself it is where the film is`() {
    assertTrue(light.word(1, 400.0, long, true, 1000))
    assertTrue(light.lit)
    assertEquals(400 / long, light.share(1000), 1e-9)
    assertEquals(1 / 3.0, run(1000, 1000 + 39_600, 600), 1e-9)
    assertEquals(2 / 3.0, run(40_600, 1000 + 79_600, 600), 1e-9)
    // (one point of 1920 further: every 62 ms)
    assertEquals(62, light.wait(1 / 1920.0, 80_600))
  }

  @Test
  fun `never past the end`() {
    light.word(1, 0.0, long, true, 0)
    assertEquals(.9999, run(0, 130_000, 0), 0.0)
    assertEquals(-1, light.wait(1 / 1920.0, 130_000))
  }

  @Test
  fun `over, it stays where it was while it goes out, and its last words do not bring it back`() {
    val p = run(0, 30_000, 0).also { light.word(1, 0.0, long, true, 0) }
    light.out(30_000)
    assertFalse(light.lit)
    assertEquals(p, light.share(30_400), 0.0)
    assertEquals(-1, light.wait(1 / 1920.0, 30_400))
    assertFalse(light.word(1, 30_200.0, long, true, 30_200))
    assertFalse(light.lit)
    assertEquals(p, light.share(31_000), 0.0)
  }

  @Test
  fun `the app is left for a while and the film stands without a word - the light does not go on without it`() {
    light.word(1, 0.0, long, true, 0)
    run(0, 19_800, 0)
    assertEquals(22_800 / long, run(19_800, 60_000), 1e-9)
    assertEquals(-1, light.wait(1 / 1920.0, 60_000))
    // (back again: it waits for the film, which is not far behind)
    light.word(1, 19_900.0, long, true, 60_000)
    assertEquals(62, light.wait(1 / 1920.0, 60_000))
    assertEquals(30_000 / long, run(60_000, 70_100, 40_100), 1e-4)
  }

  @Test
  fun `another title begins from its own place, and from nothing`() {
    light.word(1, 0.0, long, true, 0)
    light.out(60_000)
    assertTrue(light.word(2, 300.0, 90_000.0, true, 70_000))
    assertTrue(light.lit)
    assertEquals(300 / 90_000.0, light.share(70_000), 1e-9)
  }

  @Test
  fun `the film stood still - the light too, and neither jumps when it goes on`() {
    light.word(1, 0.0, long, true, 0)
    run(0, 20_000, 0)
    assertFalse(light.word(1, 20_000.0, long, false, 20_000))
    assertEquals(20_000 / long, run(20_000, 24_000), 1e-9)
    light.word(1, 20_100.0, long, true, 24_100)
    assertEquals(20_000 / long, light.share(24_100), 1e-9)
    assertEquals(30_000 / long, run(24_100, 34_000, 4000), 1e-5)
  }

  @Test
  fun `ahead of the film it slows down, behind it hurries, and it is even again within five seconds`() {
    light.word(1, 0.0, long, true, 0)
    run(0, 20_000, 0)
    light.word(1, 19_000.0, long, true, 20_000) // (a word that came late)
    assertEquals(24_000 / long, run(20_000, 25_000, 1000), 2e-4)
    light.word(1, 26_000.0, long, true, 25_000)
    assertEquals(light.share(25_000), light.share(25_010), 1e-3)
    assertEquals(31_000 / long, run(25_000, 30_000, -1000), 3e-4)
    // (far ahead: it waits)
    light.word(1, 20_000.0, long, true, 30_000)
    val p = light.share(30_000)
    assertEquals(p, light.share(31_000), 1e-9)
    assertEquals(40_000 / long, run(31_000, 50_000, 10_000), 1e-4)
  }

  @Test
  fun `a film whose length nobody knows has no light`() {
    assertFalse(light.word(1, 400.0, 0.0, true, 0))
    assertFalse(light.lit)
    assertEquals(0.0, light.share(9000), 0.0)
  }
}
