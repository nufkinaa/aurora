package com.auroratv.ui.focus

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

class RingPoolTest {
  private class Ring(val n: Int)
  private var made = 0
  private val make = { Ring(++made) }

  @Test fun aRingIsReusedAfterItsFade() {
    val p = RingPool<String, Ring>()
    val a = p.acquire("home", make)
    p.release("home", a)
    assertSame(a, p.acquire("home", make))
  }

  @Test fun screensDoNotShareAndAStrayReleaseIsIgnored() {
    val p = RingPool<String, Ring>()
    val a = p.acquire("home", make)
    p.release("home", a)
    p.release("home", a)
    assertEquals(1, p.freeCount("home"))
    assertEquals(2, p.acquire("detail", make).n)
    p.release("home", Ring(99))
    assertEquals(1, p.freeCount("home"))
  }

  @Test fun aRingALeavingScreenStillHoldsIsNeverHandedOutAgain() {
    val p = RingPool<String, Ring>()
    val a = p.acquire("home", make)
    p.discard(a)
    assertEquals(2, p.acquire("home", make).n)
    p.release("home", a) // too late: it is out of the pool
    assertEquals(0, p.freeCount("home"))
  }

  @Test fun atTheCapTheOldestFadingRingGoesBackFirst() {
    val p = RingPool<String, Ring>(cap = 3)
    val a = p.acquire("home", make)
    val b = p.acquire("home", make)
    p.acquire("detail", make) // another screen's does not count
    assertNull(p.evictable("home") { true })
    p.acquire("home", make)
    assertSame(a, p.evictable("home") { true })
    assertSame(b, p.evictable("home") { it !== a })
    assertNull(p.evictable("home") { false })
  }
}
