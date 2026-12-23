package com.auroratv.ui.card

import com.auroratv.ui.card.CardImageLadder.Show
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CardImageLadderTest {
  @Test
  fun withBackup_retryThenBackupThenTile() {
    val l = CardImageLadder(true)
    assertEquals(Show.FIRST, l.show)

    val s1 = l.fail()
    assertEquals(1, s1.tries)
    assertEquals(Show.FIRST, s1.now) // keeps showing what failed for a breath
    assertEquals(Show.RETRY, s1.then)
    assertEquals(1500L, s1.delayMs)
    l.apply(s1)
    assertEquals(Show.RETRY, l.show)

    val s2 = l.fail()
    assertEquals(2, s2.tries)
    assertEquals(Show.BACKUP, s2.then)
    assertEquals(0L, s2.delayMs) // the backup poster is tried at once
    l.apply(s2)
    assertEquals(Show.BACKUP, l.show)

    val s3 = l.fail()
    assertEquals(3, s3.tries)
    assertEquals(Show.TILE, s3.now) // the tile shows immediately
    assertEquals(Show.FIRST, s3.then)
    assertEquals(30_000L, s3.delayMs)
    assertEquals(0, s3.round)
    assertEquals(Show.TILE, l.show)
  }

  @Test
  fun withoutBackup_retryThenTile() {
    val l = CardImageLadder(false)
    val s1 = l.fail()
    assertEquals(Show.RETRY, s1.then)
    assertEquals(1500L, s1.delayMs)
    l.apply(s1)
    val s2 = l.fail()
    assertEquals(2, s2.tries)
    assertEquals(Show.TILE, s2.now)
    assertEquals(Show.FIRST, s2.then)
    assertEquals(30_000L, s2.delayMs)
  }

  @Test
  fun aPictureThatDoesNotExistIsNotAskedForAgain() {
    val l = CardImageLadder(true)
    val s = l.fail(gone = true)
    assertEquals(1, s.tries) // (JS reports the first failure)
    assertEquals(Show.BACKUP, s.then)
    assertEquals(0L, s.delayMs)
    l.apply(s)
    assertEquals(Show.TILE, l.fail(gone = true).now)

    val alone = CardImageLadder(false).fail(gone = true)
    assertEquals(1, alone.tries)
    assertEquals(Show.TILE, alone.now)
    assertEquals(30_000L, alone.delayMs)
  }

  @Test
  fun slowRoundsThenRest() {
    val l = CardImageLadder(false)
    val delays = ArrayList<Long>()
    var last: CardImageLadder.Step? = null
    for (round in 0 until 4) {
      // the chain replays from the first address each round
      assertEquals(Show.FIRST, l.show)
      l.apply(l.fail()) // → retry
      assertEquals(Show.RETRY, l.show)
      last = l.fail() // → tile
      assertEquals(Show.TILE, last.now)
      if (round < 3) {
        assertEquals(round, last.round)
        delays.add(last.delayMs)
        l.apply(last) // the round timer fired
      }
    }
    assertEquals(listOf(30_000L, 120_000L, 480_000L), delays)
    assertNull(last!!.then) // it rests
    assertEquals(Show.TILE, l.show)
  }

  @Test
  fun theServerIsBack_aCardWithoutItsPictureAsksAtOnce() {
    val l = CardImageLadder(false)
    assertFalse(l.again()) // asking already
    l.apply(l.fail())
    l.fail() // the tile, and half a minute to wait
    assertTrue(l.again())
    assertEquals(Show.FIRST, l.show)
  }

  @Test
  fun theServerIsBack_aCardAtRestStartsOver() {
    val l = CardImageLadder(false)
    repeat(4) {
      l.apply(l.fail())
      val t = l.fail()
      if (t.then != null) l.apply(t)
    }
    assertTrue(l.again())
    assertEquals(Show.FIRST, l.show)
    // the rounds start over: the next tile gets round 0 (30 s)
    l.apply(l.fail())
    val t = l.fail()
    assertEquals(0, t.round)
    assertEquals(30_000L, t.delayMs)
  }
}
