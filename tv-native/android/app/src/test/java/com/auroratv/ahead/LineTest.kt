package com.auroratv.ahead

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** How fast the line is, and how much film a start needs for that (Line.kt). A film of 1 MB a second. */
class LineTest {
  private val film = 1_000_000L

  /** `kbPerTick` every 50 ms, from `at` on; the time of the last. */
  private fun Line.brings(at: Long, vararg kbPerTick: Int): Long {
    var now = at
    for (kb in kbPerTick) {
      got(kb * 1000, now)
      now += 50
    }
    return now - 50
  }

  @Test fun toldFromTheTimeItTook() {
    val fast = Line()
    assertTrue(fast.percent(film, fast.brings(1000, *IntArray(11) { 90 })) >= 150)
    val slow = Line()
    assertFalse(slow.percent(film, slow.brings(1000, *IntArray(11) { 65 })) >= 150)
  }

  @Test fun tooShortALookSaysNo() {
    val l = Line()
    assertFalse(l.percent(film, l.brings(1000, 5000, 5000, 5000)) >= 150)
    assertFalse(l.percent(0, l.brings(1200, 5000, 5000, 5000, 5000)) >= 150)
  }

  @Test fun theSlowFirstMomentsOfAConnectionDoNotCountAgainstIt() {
    val l = Line()
    // 250 ms of getting up to speed, then twice the film
    assertTrue(l.percent(film, l.brings(1000, 3, 6, 12, 25, 50, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100)) >= 150)
  }

  @Test fun waitingForNothingIsNotSlowness() {
    val l = Line()
    val done = l.brings(1000, *IntArray(20) { 100 })
    l.rest()
    assertTrue("a second later, with nothing asked for", l.percent(film, done + 1000) >= 150)
    val again = l.brings(done + 1000, 100, 100)
    assertTrue("and the next request does not pay for that second", l.percent(film, again) >= 150)
  }

  @Test fun aLineThatFallsSilentIsSlow() {
    val l = Line()
    val now = l.brings(1000, *IntArray(20) { 100 })
    assertTrue(l.percent(film, now + 100) >= 150)
    assertFalse(l.percent(film, now + 1000) >= 150)
  }

  @Test fun theFilmAStartNeeds() {
    assertEquals("not known", 2500, Line.needed(0, 150, 2500))
    assertEquals("hardly faster than the film", 2500, Line.needed(150, 150, 2500))
    assertEquals("twice as fast", 1680, Line.needed(200, 150, 2500))
    assertEquals("far faster: a second", 1000, Line.needed(1000, 150, 2500))
    assertEquals("never more than a slow line waits for", 600, Line.needed(1000, 150, 600))
  }
}
