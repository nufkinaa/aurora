package com.auroratv

import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.nio.file.Files
import java.nio.file.StandardCopyOption.REPLACE_EXISTING
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** A build on its way to the TV (UpdateFetch.kt), from a small server on a socket. */
class UpdateFetchTest {
  private val dir = Files.createTempDirectory("aurora-update").toFile()
  private val file = File(dir, "aurora-tv.apk")
  private val old = ByteArray(1_200_000) { 1 }
  private val new = ByteArray(1_500_000) { (it * 7).toByte() }
  private val door = ServerSocket(0, 50, InetAddress.getLoopbackAddress())
  private val heads = CopyOnWriteArrayList<String>()
  private var mark: String? = null

  /** What the server does with a request, its head read. */
  @Volatile private var answer: (Socket) -> Unit = { it.sends(new) }

  private fun Socket.head(status: String, vararg lines: String) =
    getOutputStream().write((listOf("HTTP/1.1 $status", "Connection: close") + lines).joinToString("\r\n", postfix = "\r\n\r\n").toByteArray())

  private fun Socket.sends(bytes: ByteArray, says: Int = bytes.size) {
    head("200 OK", "Content-Length: $says", "ETag: W/\"new\"")
    getOutputStream().write(bytes)
  }

  @Before fun serve() {
    file.writeBytes(old)
    thread(isDaemon = true) {
      while (!door.isClosed) {
        val line = try { door.accept() } catch (_: Exception) { break }
        thread(isDaemon = true) {
          line.use {
            val said = StringBuilder()
            val from = it.getInputStream()
            while (!said.endsWith("\r\n\r\n")) said.append(from.read().toChar())
            heads.add(said.toString())
            try { answer(it) } catch (_: Exception) {}
          }
        }
      }
    }
  }

  @After fun away() {
    door.close()
    dir.deleteRecursively()
  }

  private class Ended {
    val once = CopyOnWriteArrayList<Pair<String?, String?>>()
    private val at = CountDownLatch(1)
    val hears = { path: String?, wrong: String? -> once.add(path to wrong); at.countDown() }
    fun wait(): Pair<String?, String?> {
      assertTrue("it never ended", at.await(10, TimeUnit.SECONDS))
      return once[0]
    }
  }

  private fun fetch(room: Long = 1L shl 30, tell: (Long, Long) -> Unit = { _, _ -> }) = UpdateFetch(
    "http://127.0.0.1:${door.localPort}/download",
    null,
    file,
    { mark },
    { part, now -> Files.move(part.toPath(), file.toPath(), REPLACE_EXISTING); mark = now },
    tell,
    { room },
    3000,
  )

  private fun left() = dir.list()!!.filter { it != file.name }

  @Test fun itTakesThePlaceOfTheOldOneWhenItIsWhole() {
    var last = 0L to 0L
    val e = Ended()
    val f = fetch { got, all -> last = got to all }
    f.join(e.hears)
    f.run()
    assertEquals(file.absolutePath to null, e.wait())
    assertArrayEquals(new, file.readBytes())
    assertEquals("W/\"new\"", mark)
    assertEquals(new.size.toLong() to new.size.toLong(), last)
    assertEquals(emptyList<String>(), left())
    assertFalse("it has ended", f.join { _, _ -> })
  }

  @Test fun untilThenTheOldOneStaysWhole() {
    val half = CountDownLatch(1)
    val on = CountDownLatch(1)
    answer = {
      it.head("200 OK", "Content-Length: ${new.size}")
      it.getOutputStream().write(new, 0, 700_000)
      half.countDown()
      on.await(10, TimeUnit.SECONDS) // (and the line breaks)
    }
    val e = Ended()
    val f = fetch()
    f.join(e.hears)
    thread { f.run() }
    assertTrue(half.await(10, TimeUnit.SECONDS))
    assertArrayEquals("half a build must never be found in its place", old, file.readBytes())
    on.countDown()
    assertNull(e.wait().first)
    assertArrayEquals(old, file.readBytes())
  }

  /** The server's own answer to a request for the rest (express: 206 while the mark is the same). */
  private fun Socket.sendsTheRest(bytes: ByteArray) {
    val from = Regex("Range: bytes=(\\d+)-").find(heads.last())!!.groupValues[1].toInt()
    assertTrue(heads.last().contains("If-Range: W/\"new\""))
    head("206 Partial Content", "Content-Length: ${bytes.size - from}", "Content-Range: bytes $from-${bytes.size - 1}/${bytes.size}")
    getOutputStream().write(bytes, from, bytes.size - from)
  }

  private fun Socket.breaksOff() {
    head("200 OK", "Content-Length: ${new.size}", "ETag: W/\"new\"")
    getOutputStream().write(new, 0, 700_000)
  }

  @Test fun aLineThatBreaksGoesOnFromWhereItStood() {
    var last = 0L to 0L
    answer = {
      when (heads.size) {
        1 -> it.breaksOff()
        2 -> it.head("502 Bad Gateway", "Content-Length: 0") // (the server starts again)
        else -> it.sendsTheRest(new)
      }
    }
    val e = Ended()
    val f = fetch { got, all -> last = got to all }
    f.join(e.hears)
    f.run()
    assertEquals(file.absolutePath to null, e.wait())
    assertArrayEquals(new, file.readBytes())
    assertEquals("W/\"new\"", mark)
    assertEquals(new.size.toLong() to new.size.toLong(), last)
    assertEquals(3, heads.size)
  }

  @Test fun halfOfOneBuildIsNotJoinedToAnother() {
    answer = { if (heads.size == 1) it.breaksOff() else it.sends(old) }
    val e = Ended()
    val f = fetch()
    f.join(e.hears)
    f.run()
    assertNull(e.wait().first)
    assertEquals(2, heads.size)
    assertArrayEquals(old, file.readBytes())
    assertEquals(emptyList<String>(), left())
  }

  @Test fun aLineThatStaysAwayIsOver() {
    answer = { if (heads.size == 1) it.breaksOff() else it.head("502 Bad Gateway", "Content-Length: 0") }
    val e = Ended()
    val f = fetch()
    f.join(e.hears)
    f.run()
    assertEquals(null to "server answered 502", e.wait())
    assertEquals(emptyList<String>(), left())
  }

  @Test fun cancelIsHeardAtOnceOnALineThatStandsStill() {
    val still = CountDownLatch(1)
    val stands = CountDownLatch(1)
    answer = {
      it.head("200 OK", "Content-Length: ${new.size}")
      it.getOutputStream().write(new, 0, 300_000)
      stands.countDown()
      still.await(10, TimeUnit.SECONDS)
      it.getOutputStream().write(new, 300_000, new.size - 300_000)
    }
    val first = Ended()
    val f = fetch()
    f.join(first.hears)
    val line = thread { f.run() }
    assertTrue(stands.await(10, TimeUnit.SECONDS))
    f.cancel()
    assertEquals(1, first.once.size)
    assertEquals(null to "cancelled", first.wait())

    // asked for again while the first is still on its line: that one no longer matters
    val slow = answer
    answer = { it.sends(new) }
    val again = Ended()
    val g = fetch()
    assertTrue(g.join(again.hears))
    g.run()
    assertEquals(file.absolutePath to null, again.wait())
    still.countDown()
    line.join(10_000)
    assertArrayEquals(new, file.readBytes())
    assertEquals("heard once", 1, first.once.size)
    assertEquals(emptyList<String>(), left())
    answer = slow
  }

  @Test fun twoWhoAskWaitForOne() {
    val a = Ended()
    val b = Ended()
    val f = fetch()
    assertTrue(f.join(a.hears))
    assertTrue(f.join(b.hears))
    f.run()
    assertEquals(file.absolutePath to null, a.wait())
    assertEquals(file.absolutePath to null, b.wait())
    assertEquals(1, heads.size)
  }

  @Test fun theBuildThatIsHereIsNotFetchedAgain() {
    mark = "W/\"old\""
    answer = { it.head("304 Not Modified") }
    val e = Ended()
    val f = fetch()
    f.join(e.hears)
    f.run()
    assertEquals(file.absolutePath to null, e.wait())
    assertTrue(heads[0].contains("If-None-Match: W/\"old\""))
    assertArrayEquals(old, file.readBytes())
    // and nothing is said about one that is not known to be whole
    mark = null
    answer = { it.sends(new) }
    fetch().run()
    assertFalse(heads[1].contains("If-None-Match"))
    assertArrayEquals(new, file.readBytes())
  }

  @Test fun withoutRoomForTwoTheOldOneGoesFirst() {
    var there = true
    answer = {
      it.head("200 OK", "Content-Length: ${new.size}")
      it.getOutputStream().write(new, 0, 700_000)
      Thread.sleep(200)
      there = file.exists()
      it.getOutputStream().write(new, 700_000, new.size - 700_000)
    }
    val e = Ended()
    val f = fetch(room = 1_600_000)
    f.join(e.hears)
    f.run()
    assertEquals(file.absolutePath to null, e.wait())
    assertFalse(there)
    assertArrayEquals(new, file.readBytes())
  }

  @Test fun whatIsNotABuildIsNotKept() {
    fun ends(does: (Socket) -> Unit): String? {
      answer = does
      val e = Ended()
      val f = fetch()
      f.join(e.hears)
      f.run()
      return e.wait().second
    }
    assertEquals("server answered 404", ends { it.head("404 Not Found", "Content-Length: 0") })
    assertEquals("that file is too small to be the app", ends { it.sends(ByteArray(5000)) })
    assertTrue(ends { it.sends(new, says = new.size + 10) } != null)
    assertArrayEquals(old, file.readBytes())
    assertEquals(emptyList<String>(), left())
  }
}
