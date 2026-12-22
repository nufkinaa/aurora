package com.auroratv.ahead

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Is the line fast enough to start on little (Line.kt)? A film of 1 MB a second, 1.5 times. */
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
    assertTrue(fast.fast(film, 150, fast.brings(1000, *IntArray(11) { 90 })))
    val slow = Line()
    assertFalse(slow.fast(film, 150, slow.brings(1000, *IntArray(11) { 65 })))
  }

  @Test fun tooShortALookSaysNo() {
    val l = Line()
    assertFalse(l.fast(film, 150, l.brings(1000, 5000, 5000, 5000)))
    assertFalse(l.fast(0, 150, l.brings(1200, 5000, 5000, 5000, 5000)))
  }

  @Test fun theSlowFirstMomentsOfAConnectionDoNotCountAgainstIt() {
    val l = Line()
    // 250 ms of getting up to speed, then twice the film
    assertTrue(l.fast(film, 150, l.brings(1000, 3, 6, 12, 25, 50, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100)))
  }

  @Test fun waitingForNothingIsNotSlowness() {
    val l = Line()
    val done = l.brings(1000, *IntArray(20) { 100 })
    l.rest()
    assertTrue("a second later, with nothing asked for", l.fast(film, 150, done + 1000))
    val again = l.brings(done + 1000, 100, 100)
    assertTrue("and the next request does not pay for that second", l.fast(film, 150, again))
  }

  @Test fun aLineThatFallsSilentIsSlow() {
    val l = Line()
    val now = l.brings(1000, *IntArray(20) { 100 })
    assertTrue(l.fast(film, 150, now + 100))
    assertFalse(l.fast(film, 150, now + 1000))
  }
}
