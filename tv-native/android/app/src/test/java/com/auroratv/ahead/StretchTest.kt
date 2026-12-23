package com.auroratv.ahead

import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The bytes that wait for the player (Stretch.kt). */
class StretchTest {
  private val piece = Stretch.PIECE
  private fun film(n: Int) = ByteArray(n) { (it * 31 + it / 251).toByte() }

  /** Reads as the player does: a little at a time, until nothing more comes from here. */
  private fun drink(s: Stretch, from: Long, step: Int = 20_000): ByteArray {
    val out = java.io.ByteArrayOutputStream()
    val buf = ByteArray(step)
    var pos = from
    while (true) {
      val n = s.read(pos, buf, 0, step)
      if (n == 0) return out.toByteArray()
      out.write(buf, 0, n)
      pos += n
    }
  }

  @Test fun readWhileItIsStillComing() {
    val all = film(3 * piece + 777)
    val s = Stretch(1000, 1000L + all.size)
    val line = thread {
      var at = 0
      while (at < all.size) {
        val n = minOf(9_999, all.size - at)
        s.put(all.copyOfRange(at, at + n), n)
        at += n
        Thread.sleep(1)
      }
      s.end()
    }
    assertArrayEquals(all, drink(s, 1000))
    line.join()
    assertEquals(all.size.toLong(), s.came)
    // (nothing was let go of: the player goes back to the head after it has read the index)
    assertArrayEquals(all.copyOfRange(piece + 5, all.size), drink(s, 1000L + piece + 5))
  }

  @Test fun neverMoreThanWasAskedFor() {
    val s = Stretch(0, 100)
    assertFalse("full", s.put(film(piece), piece))
    assertEquals(100, s.came)
    assertArrayEquals(film(piece).copyOf(100), drink(s, 0))
  }

  @Test fun aRequestThatBreaksOff() {
    val s = Stretch(0, 1000)
    assertTrue(s.put(film(400), 400))
    assertTrue("it may still come", s.holds(700))
    s.end()
    assertEquals("what came is given", 400, drink(s, 0).size)
    assertFalse(s.holds(400))
    assertFalse(s.comes(400))
    assertTrue(s.holds(399))
  }

  @Test fun aReaderThatWaitsIsTold() {
    for (stop in listOf<(Stretch) -> Unit>({ it.end() }, { it.letGo() })) {
      val s = Stretch(0, 1000)
      val done = CountDownLatch(1)
      thread {
        assertFalse(s.comes(0))
        done.countDown()
      }
      Thread.sleep(50)
      stop(s)
      assertTrue(done.await(2, TimeUnit.SECONDS))
    }
  }

  @Test fun aReaderThatIsStoppedLetsGoAtOnce() {
    val s = Stretch(0, 1000)
    val done = CountDownLatch(1)
    val reader = thread {
      try {
        s.read(0, ByteArray(10), 0, 10)
      } catch (_: InterruptedException) {
        done.countDown()
      }
    }
    Thread.sleep(50)
    reader.interrupt()
    assertTrue(done.await(2, TimeUnit.SECONDS))
  }

  @Test fun whilePlayingWhatWasReadGoes() {
    val all = film(4 * piece)
    val s = Stretch(0, all.size.toLong())
    s.put(all, all.size)
    s.readOnce()
    val buf = ByteArray(piece)
    assertEquals(piece, s.read(0, buf, 0, piece))
    assertEquals(piece, s.read(piece.toLong(), buf, 0, piece))
    assertFalse(s.holds(0))
    assertTrue(s.holds(2L * piece))
    assertEquals(2 * piece, drink(s, 2L * piece).size)
    s.letGo()
    assertFalse(s.holds(3L * piece))
  }

  @Test fun aGuessThatWasWrongIsCutAfterTheHead() {
    val all = film(6 * piece)
    val s = Stretch(0, all.size.toLong())
    s.put(all, 3 * piece)
    s.cut(piece + 500L)
    assertEquals(piece + 500L, s.to)
    assertEquals("no more than that is kept", piece + 500L, s.came)
    assertFalse("and the request for the rest stops", s.put(all, 100))
    s.end()
    assertArrayEquals(all.copyOf(piece + 500), drink(s, 0))
    assertFalse(s.holds(piece + 500L))
    // what is still coming comes up to there
    val t = Stretch(0, all.size.toLong())
    t.put(all, 100)
    t.cut(piece.toLong())
    assertTrue(t.holds(piece - 1L))
    assertFalse(t.put(all.copyOfRange(100, 100 + 2 * piece), 2 * piece))
    assertArrayEquals(all.copyOf(piece), drink(t, 0))
    t.cut(2L * piece)
    assertEquals("never longer again", piece.toLong(), t.to)
    assertEquals(listOf(piece.toLong() to 9L * piece), Stretch.missing(0, 9L * piece, listOf(t)).map { it[0] to it[1] })
  }

  @Test fun onlyWhatIsMissingIsAskedFor() {
    fun ask(a: Long, b: Long, vararg held: Pair<Long, Long>) =
        Stretch.missing(a, b, held.map { Stretch(it.first, it.second) }).map { it[0] to it[1] }
    assertEquals(listOf(0L to 100L), ask(0, 100))
    assertEquals(emptyList<Pair<Long, Long>>(), ask(0, 100, 0L to 100L))
    assertEquals(listOf(40L to 100L), ask(0, 100, 0L to 40L))
    assertEquals(listOf(0L to 10L, 20L to 30L, 50L to 100L), ask(0, 100, 10L to 20L, 30L to 50L))
    assertEquals(listOf(0L to 100L), ask(0, 100, 100L to 200L))
    assertEquals(emptyList<Pair<Long, Long>>(), ask(5, 5))
  }

  @Test fun whatFollowsAPlaceWithoutAGap() {
    val a = Stretch(0, 100)
    val b = Stretch(100, 300)
    val far = Stretch(500, 600)
    a.put(ByteArray(100), 100)
    b.put(ByteArray(50), 50)
    val all = listOf(far, b, a)
    assertArrayEquals("150 of it are still on their way", longArrayOf(300, 150), Stretch.run(10, all))
    assertArrayEquals("read ahead of what has come", longArrayOf(300, 100), Stretch.run(200, all))
    b.end()
    assertArrayEquals("the request broke off", longArrayOf(150, 0), Stretch.run(10, all))
    assertNull(Stretch.run(200, all))
    assertNull(Stretch.run(400, all))
  }
}
