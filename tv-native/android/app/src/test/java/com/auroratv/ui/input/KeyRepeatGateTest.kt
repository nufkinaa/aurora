package com.auroratv.ui.input

import com.auroratv.ui.input.KeyRepeatGate.Verdict
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class KeyRepeatGateTest {
  private val RIGHT = 22
  private val LEFT = 21
  private val DOWN = 20

  @Test fun aPressAndItsReleaseAlwaysPass() {
    val g = KeyRepeatGate()
    assertEquals(Verdict.PASS, g.onKey(RIGHT, true, 0, 1000))
    assertFalse(g.repeating)
    assertEquals(Verdict.PASS, g.onKey(RIGHT, false, 0, 1080))
    assertEquals(0, g.heldCode)
    // a frame with nothing held moves nothing
    assertFalse(g.onFrame(1100, 1100))
  }

  @Test fun repeatsAreConsumedAndMovesComeFromFrames() {
    val g = KeyRepeatGate()
    g.onKey(RIGHT, true, 0, 0)
    assertEquals(Verdict.CONSUME, g.onKey(RIGHT, true, 1, 400))
    assertTrue(g.repeating)
    // the first frame after the first repeat moves (the press was 400 ms ago)
    assertTrue(g.onFrame(408, 408))
    assertEquals(1, g.repeatCount)
    // the next frames do not: no new repeat yet, then not 60 ms yet
    assertFalse(g.onFrame(425, 425))
    assertEquals(Verdict.CONSUME, g.onKey(RIGHT, true, 2, 450))
    assertFalse(g.onFrame(442, 451))
    assertFalse(g.onFrame(458, 458))
    assertTrue(g.onFrame(475, 475)) // 67 ms after the last move
    assertEquals(2, g.repeatCount)
  }

  @Test fun theReleaseEndsItAtOnce() {
    val g = KeyRepeatGate()
    g.onKey(RIGHT, true, 0, 0)
    g.onKey(RIGHT, true, 1, 400)
    g.onKey(RIGHT, false, 0, 420)
    assertFalse(g.repeating)
    assertFalse(g.onFrame(475, 475))
  }

  @Test fun noRepeatForAWhileMeansNoMove() {
    val g = KeyRepeatGate()
    g.onKey(RIGHT, true, 0, 0)
    g.onKey(RIGHT, true, 1, 400)
    assertFalse(g.onFrame(600, 600)) // 200 ms since the last hardware repeat: the key-up is in flight
  }

  @Test fun anotherKeyTakesOver() {
    val g = KeyRepeatGate()
    g.onKey(RIGHT, true, 0, 0)
    g.onKey(RIGHT, true, 1, 400)
    assertEquals(Verdict.PASS, g.onKey(LEFT, true, 0, 430))
    assertFalse(g.repeating)
    // a stray repeat of the old key is not ours any more
    assertEquals(Verdict.PASS, g.onKey(RIGHT, true, 2, 450))
    // the old key's release does not end the new hold
    g.onKey(RIGHT, false, 0, 460)
    assertEquals(LEFT, g.heldCode)
  }

  @Test fun theSecondOfADoublePressIsDroppedWithItsRelease() {
    val g = KeyRepeatGate()
    assertEquals(Verdict.PASS, g.onKey(RIGHT, true, 0, 1000))
    assertEquals(Verdict.PASS, g.onKey(RIGHT, false, 0, 1040))
    assertEquals(Verdict.CONSUME, g.onKey(RIGHT, true, 0, 1080))
    assertFalse(g.repeating)
    assertEquals(Verdict.CONSUME, g.onKey(RIGHT, false, 0, 1120))
    // a real second press comes later than that, and another key at any time
    assertEquals(Verdict.PASS, g.onKey(RIGHT, true, 0, 1200))
    assertEquals(Verdict.PASS, g.onKey(RIGHT, false, 0, 1240))
    assertEquals(Verdict.PASS, g.onKey(LEFT, true, 0, 1250))
    assertEquals(Verdict.PASS, g.onKey(LEFT, false, 0, 1290))
  }

  /** Its repeats ran past the gate, and its release was eaten: in the player the film slid on by itself. */
  @Test fun aDoublePressThatIsHeldIsAHold() {
    val g = KeyRepeatGate()
    g.onKey(RIGHT, true, 0, 1000)
    g.onKey(RIGHT, false, 0, 1040)
    assertEquals(Verdict.CONSUME, g.onKey(RIGHT, true, 0, 1080))
    assertEquals(Verdict.CONSUME, g.onKey(RIGHT, true, 1, 1480))
    assertTrue(g.repeating)
    assertTrue(g.onFrame(1488, 1488))
    assertEquals(Verdict.PASS, g.onKey(RIGHT, false, 0, 1700))
    assertFalse(g.repeating)
    assertEquals(0, g.heldCode)
  }

  private fun held(g: KeyRepeatGate, times: Int, focus: () -> Any?, move: () -> Unit) = repeat(times) { g.step(focus, move) }

  /** DOWN in the player opened the episodes, and held on for half a second went down the list. */
  @Test fun aHeldPressDoesNotWalkThroughWhatItOpened() {
    val g = KeyRepeatGate()
    var focus = "the picture"
    var moves = 0
    g.onKey(DOWN, true, 0, 1000)
    g.stuck(focus)
    held(g, 2, { focus }) { moves++ } // (the panel is on its way)
    assertEquals(2, moves)
    focus = "episode 4"
    held(g, 5, { focus }) { moves++ }
    assertEquals(2, moves)
    // the next press is one like any other
    g.onKey(DOWN, false, 0, 1700)
    g.onKey(DOWN, true, 0, 1900)
    held(g, 3, { focus }) { moves++ }
    assertEquals(5, moves)
  }

  @Test fun aHeldKeyGoesOnWhenMoreCardsCome() {
    val g = KeyRepeatGate()
    var card = 7
    var last = 7
    g.onKey(RIGHT, true, 0, 1000)
    g.stuck(card)
    held(g, 2, { card }) { if (card < last) card++ }
    last = 12
    held(g, 3, { card }) { if (card < last) card++ }
    assertEquals(10, card)
  }

  @Test fun aRemoteThatRepeatsSlowlyIsNeverOutrun() {
    val g = KeyRepeatGate()
    g.onKey(RIGHT, true, 0, 0)
    g.onKey(RIGHT, true, 1, 400)
    assertTrue(g.onFrame(408, 408))
    assertFalse(g.onFrame(475, 475)) // due, but the remote has not repeated since
    g.onKey(RIGHT, true, 2, 500)
    assertTrue(g.onFrame(508, 508))
  }
}
