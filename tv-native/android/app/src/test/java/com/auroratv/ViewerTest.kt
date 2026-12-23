package com.auroratv

import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Before
import org.junit.Test

/** When an update goes in, and when Android may ask (Viewer.kt). */
class ViewerTest {
  private val aurora = Any()
  private var left = 0
  private val wentIn = LinkedBlockingQueue<Pair<String, Boolean>>()
  private var copying: () -> Unit = {}
  private val viewer = Viewer({ left++ }, { path, still ->
    copying()
    still().also { wentIn.add(path to it) }
  })

  private fun next() = wentIn.poll(5, TimeUnit.SECONDS)
  private fun nothing() = assertNull(wentIn.poll(200, TimeUnit.MILLISECONDS))
  private fun back() {
    viewer.started(aurora)
    viewer.resumed()
  }

  @Before fun here() = back()

  @Test fun itGoesInOnceAsTheyLeave() {
    viewer.comes("/a.apk")
    nothing()
    viewer.stopped(aurora)
    assertEquals("/a.apk" to true, next())
    back()
    viewer.stopped(aurora)
    nothing()
  }

  @Test fun orAtOnceWhenTheyLeftWhileItCame() {
    viewer.stopped(aurora)
    viewer.comes("/a.apk")
    assertEquals("/a.apk" to true, next())
  }

  @Test fun whoIsBackBeforeItIsCopiedIsNotSentAway() {
    copying = { viewer.started(aurora) }
    viewer.comes("/a.apk")
    viewer.stopped(aurora)
    assertEquals("/a.apk" to false, next())
    copying = {}
    while (viewer.build == null) Thread.sleep(5)
    viewer.stopped(aurora)
    assertEquals("/a.apk" to true, next())
  }

  @Test fun closedAndOpenedAgainAtOnceIsHere() {
    viewer.comes("/a.apk")
    val again = Any()
    viewer.started(again)
    viewer.resumed()
    viewer.stopped(aurora) // (Android tells of the old one when it has the time)
    nothing()
    var asked = 0
    viewer.ask { asked++ }
    assertEquals(1, asked)
    viewer.stopped(again)
    assertEquals("/a.apk" to true, next())
  }

  @Test fun aTrailerInYouTubeIsNotLeaving() {
    viewer.comes("/a.apk")
    Viewer.beside {}
    viewer.stopped(aurora)
    nothing()
    assertEquals("Aurora still opens again after an update they said yes to there", 0, left)
    back()
    viewer.stopped(aurora)
    assertEquals("/a.apk" to true, next())
  }

  @Test fun norIsAScreenThatDidNotOpen() {
    viewer.comes("/a.apk")
    assertThrows(IllegalStateException::class.java) { Viewer.beside { error("no such screen on this TV") } }
    viewer.stopped(aurora)
    assertEquals("/a.apk" to true, next())
  }

  @Test fun whatTheyWentToStaysAfterRestartNow() {
    viewer.comes("/a.apk")
    viewer.build = null // (UpdaterModule.installQuietly: it goes in now)
    viewer.stopped(aurora)
    assertEquals(1, left)
    nothing()
  }

  @Test fun androidAsksWhenTheyAreBack() {
    var asked = 0
    viewer.ask { asked++ }
    assertEquals(1, asked)
    viewer.stopped(aurora)
    viewer.ask { asked++ }
    assertEquals(1, asked)
    back()
    assertEquals(2, asked)
    back()
    assertEquals(2, asked)
  }
}
