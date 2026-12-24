package com.auroratv.ui.input

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SecondOkTest {
  private val poster = "poster"
  private val play = "Play"
  private val row = "a line of the panel"

  /** Down and up, as a thumb does it. */
  private fun SecondOk.press(on: Any?, at: Long, cameAt: Long, page: Boolean = false): Boolean {
    val not = down(on, at, cameAt, page)
    assertTrue(up(at + 80) == not)
    return !not
  }

  @Test fun theSecondOfTwoQuickOnesIsNotPlay() {
    val k = SecondOk()
    assertTrue(k.press(poster, 1000, 0))
    assertFalse(k.press(play, 1300, 1150)) // the page came up in between
    assertTrue(k.press(play, 2000, 1150)) // and now it is meant
  }

  @Test fun quickOnesInARowAreAllOne() {
    val k = SecondOk()
    assertTrue(k.press(poster, 1000, 0))
    for (t in 1250L..2250L step 250) assertFalse(k.press(play, t, 1150))
    assertTrue(k.press(play, 2800, 1150))
  }

  @Test fun aSlowPageThatHasOnlyJustComeIsNotPressed() {
    val k = SecondOk()
    assertTrue(k.press(poster, 1000, 0))
    assertTrue(k.press(poster, 1500, 0)) // still there: the poster's own press, and it does no harm
    assertFalse(k.press(play, 2100, 2000))
    assertFalse(k.press(play, 2650, 2640)) // (or came while this OK was on its way)
    assertTrue(k.press(play, 3400, 2640))
  }

  @Test fun theRepeatsAndTheReleaseGoWithIt() {
    val k = SecondOk()
    k.press(poster, 1000, 0)
    assertTrue(k.down(play, 1200, 1150))
    assertTrue(k.held())
    assertTrue(k.up(2500))
    assertFalse(k.down(play, 3000, 1150))
    assertFalse(k.held())
    assertFalse(k.up(3080))
  }

  @Test fun theSameButtonAgainIsAlwaysHeard() {
    val k = SecondOk()
    for (t in 1000L..1500L step 100) assertTrue(k.press(play, t, 990))
  }

  @Test fun afterAnArrowEveryOneIsHeard() {
    val k = SecondOk()
    k.press(poster, 1000, 0)
    k.other()
    assertTrue(k.press(play, 1200, 1190))
  }

  // Held on a poster, its menu opens under the thumb: seen for as long as OK is still down after that.
  @Test fun aMenuOpenedByALongPressCanBeAnsweredAtOnce() {
    val k = SecondOk()
    assertFalse(k.down(poster, 1000, 0))
    assertFalse(k.up(1800)) // the menu has been there since 1500
    assertTrue(k.press(row, 1950, 1520))
  }

  // A film's clean picture: OK stops it and the bar takes the light; OK again goes on.
  @Test fun stopAndAtOnceGoOnInAFilm() {
    val k = SecondOk()
    assertTrue(k.press("the picture", 1000, 0, page = true))
    assertTrue(k.press("the bar", 1200, 1100))
  }

  @Test fun theOkThatOpenedAuroraIsNotForWhatItOpensOn() {
    val k = SecondOk()
    k.came()
    assertFalse(k.press(play, 1200, 1100))
    assertTrue(k.press(play, 1700, 1100))
    // back in Aurora after a while, on what had the light all along
    k.came()
    assertFalse(k.press(play, 9200, 9100))
    assertTrue(k.press(play, 9800, 9100))
  }
}
