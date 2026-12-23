package com.auroratv.ahead

import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/**
 * One stretch of a film's bytes, [from, to), held in memory: one request fills it while the player
 * already reads it.
 */
class Stretch(val from: Long, to: Long) {
  @Volatile var to = to
    private set
  private val lock = ReentrantLock()
  private val more = lock.newCondition()
  private val pieces = arrayOfNulls<ByteArray>(((to - from + PIECE - 1) / PIECE).toInt())
  private var have = 0L
  private var over = false
  private var gone = false
  private var once = false

  /** Bytes that have come. */
  val came: Long get() = lock.withLock { have }
  /** No more will come. */
  val ended: Boolean get() = lock.withLock { over || gone }

  /** Bytes that came. False: it is full, or nobody wants it any more. */
  fun put(bytes: ByteArray, count: Int): Boolean = lock.withLock {
    var at = 0
    while (at < count && !gone && have < to - from) {
      val piece = (have / PIECE).toInt()
      val into = (have % PIECE).toInt()
      val buf = pieces[piece] ?: ByteArray(minOf(PIECE.toLong(), to - from - piece * PIECE.toLong()).toInt()).also { pieces[piece] = it }
      val n = minOf((count - at).toLong(), (buf.size - into).toLong(), to - from - have).toInt()
      System.arraycopy(bytes, at, buf, into, n)
      at += n
      have += n
    }
    more.signalAll()
    !gone && have < to - from
  }

  /** The request is over, however it ended. */
  fun end() = lock.withLock {
    over = true
    more.signalAll()
  }

  /** Nothing from `end` on is wanted any more: what came of it goes, and its request stops there. */
  fun cut(end: Long) = lock.withLock {
    if (end >= to) return@withLock
    to = maxOf(from, end)
    have = minOf(have, to - from)
    for (k in ((to - from + PIECE - 1) / PIECE).toInt() until pieces.size) pieces[k] = null
    more.signalAll()
  }

  /** From now on a piece that was read is let go. */
  fun readOnce() = lock.withLock { once = true }

  /** Nobody reads this any more. */
  fun letGo() = lock.withLock {
    gone = true
    pieces.fill(null)
    more.signalAll()
  }

  /** The byte at `pos` is here (1), on its way (0), or will not come from here (-1). */
  private fun at(pos: Long): Int {
    val i = pos - from
    return when {
      gone || i < 0 || pos >= to -> -1
      i < have -> if (pieces[(i / PIECE).toInt()] != null) 1 else -1
      over -> -1
      else -> 0
    }
  }

  fun holds(pos: Long): Boolean = lock.withLock { at(pos) >= 0 }

  /** Waits for the byte at `pos`; false: it will not come from here. */
  @Throws(InterruptedException::class)
  fun comes(pos: Long): Boolean {
    lock.lockInterruptibly()
    try {
      while (true) when (at(pos)) {
        1 -> return true
        0 -> more.await(1, TimeUnit.SECONDS)
        else -> return false
      }
    } finally {
      lock.unlock()
    }
  }

  /** Copies what is here from `pos` on, waiting for its first byte. 0: it will not come from here. */
  @Throws(InterruptedException::class)
  fun read(pos: Long, into: ByteArray, at: Int, count: Int): Int {
    lock.lockInterruptibly()
    try {
      if (count <= 0 || !comes(pos)) return 0
      val i = pos - from
      val piece = (i / PIECE).toInt()
      val buf = pieces[piece] ?: return 0
      val start = (i % PIECE).toInt()
      val n = minOf(count.toLong(), have - i, (buf.size - start).toLong()).toInt()
      System.arraycopy(buf, start, into, at, n)
      if (once) for (k in 0 until ((i + n) / PIECE).toInt()) pieces[k] = null
      return n
    } finally {
      lock.unlock()
    }
  }

  companion object {
    const val PIECE = 64 * 1024

    /**
     * The end of what follows `pos` without a gap, and how much of that is still on its way; null when
     * the byte at `pos` will not come from here.
     */
    fun run(pos: Long, held: List<Stretch>): LongArray? {
      var end = pos
      var coming = 0L
      while (true) {
        val s = held.firstOrNull { it.holds(end) } ?: break
        val came = s.from + s.came
        if (s.ended && came < s.to) return longArrayOf(came, coming) // (its request broke off)
        coming += s.to - maxOf(end, came)
        end = s.to
      }
      return if (end > pos) longArrayOf(end, coming) else null
    }

    /** What of [from, to) none of `held` holds or is bringing. */
    fun missing(from: Long, to: Long, held: List<Stretch>): List<LongArray> {
      var left = if (to > from) listOf(longArrayOf(from, to)) else emptyList()
      for (h in held) {
        left = left.flatMap { w ->
          if (h.to <= w[0] || h.from >= w[1]) listOf(w)
          else listOf(longArrayOf(w[0], h.from), longArrayOf(h.to, w[1])).filter { it[1] > it[0] }
        }
      }
      return left
    }
  }
}
